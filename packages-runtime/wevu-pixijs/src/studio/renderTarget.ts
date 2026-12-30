import type { Surface } from './cinema/surfaces'
import type { PbrTextureSource } from './light'
import { createSurface, restoreBuffers, savedReadBuffer } from './cinema/surfaces'

export interface RenderTargetOptions3D {
  /** 默认配备 DEPTH_COMPONENT16。只做平面合成时可关闭。 */
  depth?: boolean
  filter?: 'linear' | 'nearest'
}

export interface RenderTarget3D extends PbrTextureSource {
  /** 借用已完成的颜色纹理，左下角为原点。改变尺寸或恢复上下文后必须重新获取。 */
  readonly texture: WebGLTexture
  /** 同步绘制到目标；可嵌套不同目标，返回后恢复读写帧缓冲与视口。 */
  render: (draw: () => void) => void
  /** 尺寸未变不重建，成功重建后需重新绘制。 */
  resize: (width: number, height: number) => void
  /** 显式同步读取底部起算的 RGBA8 矩形，优先写入传入的紧密排列缓冲。 */
  readPixels: (x: number, y: number, width: number, height: number, out?: Uint8Array) => Uint8Array
  dispose: () => void
}

/**
 * 可被 PBR 直接采样的离屏帧缓冲。纹理与深度附件归目标所有，不依赖特定相机或绘制器。
 * 不替调用方清屏；回调负责自己的深度、裁切、混合及着色器状态。
 */
export function createRenderTarget3D(gl: WebGLRenderingContext, width: number, height: number, options: RenderTargetOptions3D = {}): RenderTarget3D {
  const withDepth = options.depth !== false
  const filter = options.filter === 'nearest' ? gl.NEAREST : gl.LINEAR
  const limit = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), withDepth ? gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) : Infinity)
  const gl2 = 'PACK_ROW_LENGTH' in gl ? gl as WebGL2RenderingContext : undefined
  const pbo = gl2 && 'PIXEL_PACK_BUFFER_BINDING' in gl2 ? gl2 : undefined
  let target: Surface | undefined
  let depth: WebGLRenderbuffer | null = null
  let disposed = false
  let writing = false
  let valid = false

  function idle() {
    if (disposed || writing) {
      throw new Error(disposed ? 'Render target is disposed' : 'Cannot reuse an active render target')
    }
  }
  function resize(w: number, h: number) {
    idle()
    if (!(Number.isInteger(w) && Number.isInteger(h) && w > 0 && h > 0 && w <= limit && h <= limit)) {
      throw new RangeError('Invalid render target size')
    }
    if (target && w === width && h === height && gl.isFramebuffer(target.framebuffer)) {
      return
    }
    const draw = gl.getParameter(gl.FRAMEBUFFER_BINDING)
    const read = savedReadBuffer(gl)
    const previous = gl.getParameter(gl.RENDERBUFFER_BINDING)
    const texture = gl.getParameter(gl.TEXTURE_BINDING_2D)
    const unpack = pbo?.getParameter(pbo.PIXEL_UNPACK_BUFFER_BINDING)
    let nextDepth: WebGLRenderbuffer | null = null
    let next: Surface
    try {
      if (unpack) {
        pbo!.bindBuffer(pbo!.PIXEL_UNPACK_BUFFER, null)
      }
      if (withDepth) {
        nextDepth = gl.createRenderbuffer()
        if (!nextDepth) {
          throw new Error('Cannot allocate render target depth buffer')
        }
        gl.bindRenderbuffer(gl.RENDERBUFFER, nextDepth)
        gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, w, h)
      }
      next = createSurface(gl, w, h, filter, nextDepth ?? undefined)
    }
    catch (error) {
      gl.deleteRenderbuffer(nextDepth)
      throw error
    }
    finally {
      if (unpack) {
        pbo!.bindBuffer(pbo!.PIXEL_UNPACK_BUFFER, unpack)
      }
      gl.bindTexture(gl.TEXTURE_2D, texture)
      gl.bindRenderbuffer(gl.RENDERBUFFER, previous)
      restoreBuffers(gl, draw, read)
    }
    target?.dispose()
    gl.deleteRenderbuffer(depth)
    target = next
    depth = nextDepth
    width = w
    height = h
    valid = false
  }
  function sampleTexture(context: WebGLRenderingContext) {
    idle()
    if (context !== gl || !valid || !target || !gl.isTexture(target.texture)) {
      throw new Error('Expected a completed render target in the same context')
    }
    return target.texture
  }
  function render(draw: () => void) {
    idle()
    if (gl.isContextLost()) {
      throw new Error('Render target context is lost')
    }
    if (!gl.isFramebuffer(target!.framebuffer)) {
      resize(width, height)
    }
    const prior = gl.getParameter(gl.FRAMEBUFFER_BINDING)
    const read = savedReadBuffer(gl)
    const view = gl.getParameter(gl.VIEWPORT) as Int32Array
    writing = true
    valid = false
    try {
      gl.bindFramebuffer(gl.FRAMEBUFFER, target!.framebuffer)
      gl.viewport(0, 0, width, height)
      const result: unknown = draw()
      if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
        throw new TypeError('Render target drawing must be synchronous')
      }
      valid = true
    }
    finally {
      writing = false
      restoreBuffers(gl, prior, read)
      gl.viewport(view[0]!, view[1]!, view[2]!, view[3]!)
    }
  }
  function readPixels(x: number, y: number, w: number, h: number, out?: Uint8Array) {
    sampleTexture(gl)
    const inBounds = Number.isInteger(x) && Number.isInteger(y) && Number.isInteger(w) && Number.isInteger(h)
      && x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= width && y + h <= height
    if (!inBounds || (out && out.length < w * h * 4)) {
      throw new RangeError('Invalid render target readback')
    }
    const pixels = out ?? new Uint8Array(w * h * 4)
    const draw = gl.getParameter(gl.FRAMEBUFFER_BINDING)
    const read = savedReadBuffer(gl)
    const alignment = gl.getParameter(gl.PACK_ALIGNMENT)
    const pack = pbo?.getParameter(pbo.PIXEL_PACK_BUFFER_BINDING)
    const stride = gl2?.getParameter(gl2.PACK_ROW_LENGTH)
    const rows = gl2?.getParameter(gl2.PACK_SKIP_ROWS)
    const columns = gl2?.getParameter(gl2.PACK_SKIP_PIXELS)
    try {
      if (gl2) {
        if (pack) {
          gl2.bindBuffer(gl2.PIXEL_PACK_BUFFER, null)
        }
        gl2.pixelStorei(gl2.PACK_ROW_LENGTH, 0)
        gl2.pixelStorei(gl2.PACK_SKIP_ROWS, 0)
        gl2.pixelStorei(gl2.PACK_SKIP_PIXELS, 0)
      }
      gl.pixelStorei(gl.PACK_ALIGNMENT, 4)
      gl.bindFramebuffer(gl.FRAMEBUFFER, target!.framebuffer)
      gl.readPixels(x, y, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
      return pixels
    }
    finally {
      restoreBuffers(gl, draw, read)
      gl.pixelStorei(gl.PACK_ALIGNMENT, alignment)
      if (gl2) {
        gl2.pixelStorei(gl2.PACK_ROW_LENGTH, stride)
        gl2.pixelStorei(gl2.PACK_SKIP_ROWS, rows)
        gl2.pixelStorei(gl2.PACK_SKIP_PIXELS, columns)
        if (pack) {
          gl2.bindBuffer(gl2.PIXEL_PACK_BUFFER, pack)
        }
      }
    }
  }
  resize(width, height)
  return {
    get width() { return width },
    get height() { return height },
    get texture() { return sampleTexture(gl) },
    sampleTexture,
    render,
    resize,
    readPixels,
    dispose() {
      if (!disposed) {
        idle()
        disposed = true
        target?.dispose()
        target = undefined
        gl.deleteRenderbuffer(depth)
        depth = null
      }
    },
  }
}
