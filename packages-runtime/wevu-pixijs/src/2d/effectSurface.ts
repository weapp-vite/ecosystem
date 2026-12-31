import type { Bounds } from './effectRegion'
import type { Image2D } from './index'

export interface Pixels2D extends Image2D {
  /** 自顶向下的直通 RGBA8，每行恰好 width × 4 字节。 */
  pixels: Uint8Array
}

export interface Surface {
  width: number
  height: number
  source?: Image2D | Pixels2D
  texture?: WebGLTexture | undefined
  framebuffer?: WebGLFramebuffer | undefined
  ready: boolean
}

export function checkGL(gl: WebGLRenderingContext, operation: string) {
  const error = gl.getError()
  if (error !== gl.NO_ERROR) {
    throw new Error(`WebGL ${operation} failed (0x${error.toString(16)})`)
  }
}

export class TextureBudgetError extends RangeError {}

export function createSurfaces(gl: WebGLRenderingContext, nearest: boolean, allowReadback: boolean, budget?: { maxTextureBytes: number }, evict?: (needed: number) => void) {
  const limit = gl.getParameter(gl.MAX_TEXTURE_SIZE)
  const filter = nearest ? gl.NEAREST : gl.LINEAR
  const attached = typeof gl.createFramebuffer === 'function' && typeof gl.framebufferTexture2D === 'function' && typeof gl.checkFramebufferStatus === 'function'
  const fallback = allowReadback && gl.getContextAttributes()?.alpha && typeof gl.readPixels === 'function' ? 'readback' : 'unavailable'
  let backend: 'framebuffer' | 'readback' | 'unavailable' = attached ? 'framebuffer' : fallback
  const pool: (Surface & { used: number })[] = []
  let use = 0
  let lastUse = 0
  let bytes = 0
  let peak = 0
  let preserve = false
  let saved: Surface | undefined
  let backup: Surface | undefined
  let pixels: Uint8Array | undefined
  let clipped = false
  let fragments = 0

  function unclip() {
    if (clipped) {
      gl.disable(gl.SCISSOR_TEST)
      clipped = false
    }
  }
  function clip(target?: Surface, bounds?: Bounds, sourceWidth = 1, sourceHeight = 1) {
    const w = target?.width ?? gl.drawingBufferWidth
    const h = target?.height ?? gl.drawingBufferHeight
    if (!bounds) {
      unclip()
      fragments += w * h
      return
    }
    if (!clipped) {
      gl.enable(gl.SCISSOR_TEST)
      clipped = true
    }
    fragments += bounds.scissor(gl, !!target, w, h, sourceWidth, sourceHeight)
  }

  function validate(width: number, height: number, target: boolean) {
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > limit || height > limit) {
      throw new RangeError('Invalid effects texture dimensions')
    }
    if (target && backend === 'unavailable') {
      throw new Error('RenderTexture requires framebuffer attachments or explicit readback fallback')
    }
    if (target && backend === 'readback' && (width > gl.drawingBufferWidth || height > gl.drawingBufferHeight)) {
      throw new RangeError('Readback target exceeds canvas dimensions')
    }
  }
  function release(s: Surface) {
    if (s.framebuffer) {
      gl.deleteFramebuffer(s.framebuffer)
    }
    if (s.texture) {
      gl.deleteTexture(s.texture)
      bytes -= s.width * s.height * 4
    }
    s.framebuffer = s.texture = undefined
    s.ready = false
  }
  function upload(s: Surface) {
    const { source, width, height } = s
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, s.texture!)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, !!source)
    try {
      if (source && !('pixels' in source)) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source as TexImageSource)
      }
      else {
        if (source && source.pixels.byteLength !== width * height * 4) {
          throw new RangeError('Expected tightly packed RGBA pixels')
        }
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, source?.pixels ?? null)
      }
      checkGL(gl, 'texture upload')
      s.ready = !!source
    }
    finally {
      if (source) {
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
      }
    }
  }
  function allocate(s: Surface) {
    validate(s.width, s.height, !s.source)
    const cost = s.width * s.height * 4
    if (budget && bytes + cost > budget.maxTextureBytes) {
      const maxBytes = budget.maxTextureBytes
      // 只回收上次绘制的闲置项。当前滤镜链仍可能读取任意一个在途附件。
      for (const item of pool) {
        if (item.used <= lastUse && item.texture) {
          release(item)
          if (bytes + cost <= maxBytes) {
            break
          }
        }
      }
      if (bytes + cost > maxBytes) {
        evict?.(bytes + cost - maxBytes)
      }
      if (bytes + cost > maxBytes) {
        throw new TextureBudgetError(`RGBA texture budget exceeded: ${bytes + cost} > ${maxBytes}`)
      }
    }
    const texture = gl.createTexture()
    if (!texture) {
      throw new Error('Cannot create effects texture')
    }
    bytes += cost
    peak = Math.max(peak, bytes)
    s.texture = texture
    try {
      upload(s)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter)
      if (!s.source && backend === 'framebuffer') {
        const fbo = gl.createFramebuffer()
        if (!fbo) {
          throw new Error('Cannot allocate effects framebuffer')
        }
        s.framebuffer = fbo
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
        try {
          gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0)
          if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
            checkGL(gl, 'framebuffer attachment')
            if (fallback !== 'readback' || s.width > gl.drawingBufferWidth || s.height > gl.drawingBufferHeight) {
              throw new Error('Incomplete effects framebuffer')
            }
            gl.deleteFramebuffer(fbo)
            s.framebuffer = undefined
            backend = fallback
          }
        }
        finally {
          gl.bindFramebuffer(gl.FRAMEBUFFER, null)
        }
      }
      checkGL(gl, 'surface allocation')
    }
    catch (error) {
      release(s)
      throw error
    }
  }
  function reset() {
    unclip()
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight)
    gl.activeTexture(gl.TEXTURE0)
  }
  // 只有缺少附件 API 且调用者显式允许时才读回。默认缓冲的首行和纹理的 v=0 对齐。
  function capture(s: Surface) {
    const length = s.width * s.height * 4
    if (!pixels || pixels.length < length) {
      pixels = new Uint8Array(length)
    }
    gl.readPixels(0, 0, s.width, s.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, s.texture!)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, s.width, s.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
    checkGL(gl, 'readback')
    s.ready = true
  }
  function fit(s: Surface, width: number, height: number) {
    if (s.texture && (width !== s.width || height !== s.height)) {
      release(s)
    }
    if (!s.texture) {
      s.width = width
      s.height = height
      allocate(s)
    }
    return s
  }
  return {
    get backend() { return backend },
    allocate,
    upload,
    release,
    clip,
    get pixels() { return fragments },
    get bytes() { return bytes },
    get peak() { return peak },
    begin(target?: Surface) {
      lastUse = use
      fragments = 0
      preserve = !!target
    },
    end() {
      const restore = saved
      saved = undefined
      preserve = false
      reset()
      return restore
    },
    temporary(width: number, height: number, a: Surface, b?: Surface) {
      // 一条辉光链最多同时占用三张纹理。保留两套尺寸，淘汰时不能覆盖在读的输入。
      let oldest: (typeof pool)[number] | undefined
      for (const item of pool) {
        if (item === a || item === b) {
          continue
        }
        if (item.texture && item.width === width && item.height === height) {
          item.used = ++use
          return item
        }
        if (!oldest || item.used < oldest.used) {
          oldest = item
        }
      }
      if (pool.length < 6) {
        oldest = { width, height, ready: false, used: 0 }
        pool.push(oldest)
      }
      oldest!.used = ++use
      return fit(oldest!, width, height)
    },
    bind(target?: Surface) {
      if (target) {
        validate(target.width, target.height, true)
        if (!target.texture) {
          allocate(target)
        }
        // 中间目标分配时也可能首次发现附件不可用，故在真正覆盖主画布之前才备份。
        if (backend === 'readback' && preserve && !saved) {
          const width = gl.drawingBufferWidth
          const height = gl.drawingBufferHeight
          backup ??= { width, height, ready: false }
          fit(backup, width, height)
          reset()
          capture(backup)
          saved = backup
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, backend === 'framebuffer' ? target.framebuffer! : null)
        gl.viewport(0, 0, target.width, target.height)
        target.ready = false
      }
      else {
        reset()
      }
    },
    finish(target?: Surface) {
      if (target) {
        if (backend === 'readback') {
          capture(target)
        }
        target.ready = true
      }
    },
    dispose() {
      pixels = undefined
      pool.forEach(release)
      if (backup) {
        release(backup)
      }
    },
  }
}
