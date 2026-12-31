import type { ImageScaleMode } from '../canvas'
import type { Image2D } from './index'
import type { BatchSprite2D, SpriteRegion } from './spriteBatch'
import { createTextureStore } from '../3d/textures'

const varying = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
varying highp vec3 vUVAlpha;
#else
varying mediump vec3 vUVAlpha;
#endif
`

export function attach(gl: WebGLRenderingContext, program: WebGLProgram, type: number, source: string) {
  const shader = gl.createShader(type)
  if (!shader) {
    throw new Error('Could not create WebGL quad shader')
  }
  try {
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      throw new Error(`Could not compile WebGL quad shader: ${gl.getShaderInfoLog(shader)}`)
    }
    gl.attachShader(program, shader)
  }
  finally {
    // 已附加的着色器随程序释放，编译失败的立即回收。
    gl.deleteShader(shader)
  }
}

export interface QuadLayout {
  shader: string
  attributes: string[]
  setup: (vertices: WebGLBuffer, corners: WebGLBuffer, program: WebGLProgram) => void
  draw: (count: number) => void
  dispose: () => void
}

/** 属性 0 是静态四角，其余槽按实例步进；释放时恢复除数，便于同一画布切换后端。 */
export function createInstanceStreams(gl: WebGLRenderingContext, ext: ANGLE_instanced_arrays) {
  let last = 0
  let extra: WebGLBuffer | null = null
  function attribute(index: number, size: number, stride: number, offset: number) {
    gl.enableVertexAttribArray(index)
    gl.vertexAttribPointer(index, size, gl.FLOAT, false, stride, offset)
    ext.vertexAttribDivisorANGLE(index, index === 0 ? 0 : 1)
    last = index
  }
  return {
    attribute,
    setup(corners: WebGLBuffer) {
      extra = gl.createBuffer()
      if (!extra) {
        throw new Error('Could not allocate sprite frame buffer')
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, corners)
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([1, 0, 1, 1, 0, 0, 0, 1]), gl.STATIC_DRAW)
      attribute(0, 2, 0, 0)
      return extra
    },
    dispose() {
      for (let i = 1; i <= last; i++) {
        ext.vertexAttribDivisorANGLE(i, 0)
        gl.disableVertexAttribArray(i)
      }
      if (extra) {
        gl.deleteBuffer(extra)
      }
    },
  }
}

export interface InstanceLayout extends QuadLayout {
  slots: readonly SpriteRegion[]
  write: (index: number, sprite: BatchSprite2D, region: SpriteRegion) => void
}

function attachShaders(gl: WebGLRenderingContext, program: WebGLProgram, layout?: QuadLayout) {
  const vertex = layout?.shader ?? `
attribute vec2 aPosition;
attribute vec3 aUVAlpha;
void main() {
  gl_Position = vec4(aPosition * uScale + vec2(-1., 1.), 0., 1.);
  vUVAlpha = aUVAlpha;
}`
  attach(gl, program, gl.VERTEX_SHADER, `uniform vec2 uScale;\n${varying}\n${vertex}`)
  // 纹理仓库上传直通色；合成前同时计入纹理和精灵的透明度。
  attach(gl, program, gl.FRAGMENT_SHADER, `
precision mediump float;
uniform sampler2D uTexture;
${varying}
void main() {
  vec4 texel = texture2D(uTexture, vUVAlpha.xy);
  float alpha = texel.a * vUVAlpha.z;
  gl_FragColor = vec4(texel.rgb * alpha, alpha);
}`)
}

export function quadIndices(capacity: number) {
  const indices = new Uint16Array(capacity * 6)
  for (let i = 0, v = 0; i < indices.length; i += 6, v += 4) {
    indices[i] = v
    indices[i + 1] = v + 1
    indices[i + 2] = v + 2
    indices[i + 3] = v
    indices[i + 4] = v + 2
    indices[i + 5] = v + 3
  }
  return indices
}

/** 独占 WebGL1 上下文，初始化后保留程序、图集和两个缓冲区的绑定。 */
export function createQuadBuffer<L extends QuadLayout = InstanceLayout>(gl: WebGLRenderingContext, image: Image2D, capacity: number, scaleMode: ImageScaleMode, layout?: L) {
  const attributes = gl.getContextAttributes()
  if (attributes?.alpha && !attributes.premultipliedAlpha) {
    throw new Error('Sprite batch requires a premultiplied WebGL canvas')
  }
  const textures = createTextureStore(gl, scaleMode === 'nearest' ? gl.NEAREST : gl.LINEAR)
  const texture = textures.acquire(image)
  let program: WebGLProgram | null = null
  let vertex: WebGLBuffer | null = null
  let index: WebGLBuffer | null = null

  let disposed = false
  function dispose() {
    if (disposed) {
      return
    }
    disposed = true
    try {
      layout?.dispose()
    }
    finally {
      gl.disableVertexAttribArray(0)
      gl.disableVertexAttribArray(1)
      gl.useProgram(null)
      if (program) {
        gl.deleteProgram(program)
      }
      if (vertex) {
        gl.deleteBuffer(vertex)
      }
      if (index) {
        gl.deleteBuffer(index)
      }
      textures.release(texture)
    }
  }

  try {
    program = gl.createProgram()
    if (!program) {
      throw new Error('Could not create WebGL quad program')
    }
    attachShaders(gl, program, layout)
    const attributes = layout?.attributes ?? ['aPosition', 'aUVAlpha']
    for (let i = 0; i < attributes.length; i++) {
      gl.bindAttribLocation(program, i, attributes[i]!)
    }
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(`Could not link WebGL quad program: ${gl.getProgramInfoLog(program)}`)
    }
    const scale = gl.getUniformLocation(program, 'uScale')
    if (scale === null) {
      throw new Error('Could not locate WebGL quad scale')
    }
    gl.useProgram(program)
    vertex = gl.createBuffer()
    index = gl.createBuffer()
    if (!vertex || !index) {
      throw new Error('Could not create WebGL quad buffers')
    }
    if (layout) {
      layout.setup(vertex, index, program)
    }
    else {
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, index)
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, quadIndices(capacity), gl.STATIC_DRAW)
      gl.bindBuffer(gl.ARRAY_BUFFER, vertex)
      const stride = 5 * Float32Array.BYTES_PER_ELEMENT
      gl.bufferData(gl.ARRAY_BUFFER, capacity * 4 * stride, gl.DYNAMIC_DRAW)
      gl.enableVertexAttribArray(0)
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, stride, 0)
      gl.enableVertexAttribArray(1)
      gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 2 * Float32Array.BYTES_PER_ELEMENT)
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.disable(gl.SCISSOR_TEST)
    gl.disable(gl.STENCIL_TEST)
    gl.colorMask(true, true, true, true)
    gl.blendEquation(gl.FUNC_ADD)
    gl.disable(gl.DEPTH_TEST)
    gl.disable(gl.CULL_FACE)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    gl.clearColor(0, 0, 0, 0)
    const error = gl.getError()
    if (error !== gl.NO_ERROR) {
      throw new Error(`Could not initialize WebGL quad buffers (0x${error.toString(16)})`)
    }

    let lastWidth = 0
    let lastHeight = 0
    const vertices = layout ? undefined : new Float32Array(capacity * 20)
    let prefix: Float32Array | undefined
    return {
      layout,
      vertices,
      draw(count: number, width: number, height: number) {
        gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight)
        gl.clear(gl.COLOR_BUFFER_BIT)
        if (!count) {
          return
        }
        if (width !== lastWidth || height !== lastHeight) {
          gl.uniform2f(scale, 2 / width, -2 / height)
          lastWidth = width
          lastHeight = height
        }
        if (layout) {
          layout.draw(count)
          return
        }
        const length = count * 20
        if (prefix?.length !== length) {
          prefix = length === vertices!.length ? vertices : vertices!.subarray(0, length)
        }
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, prefix!)
        gl.drawElements(gl.TRIANGLES, count * 6, gl.UNSIGNED_SHORT, 0)
      },
      dispose,
      isValid(): boolean {
        return !disposed && gl.isProgram(program)
      },
      updateTexture() {
        textures.update(image)
      },
    }
  }
  catch (error) {
    dispose()
    throw error
  }
}

export type QuadBuffer<L extends QuadLayout> = ReturnType<typeof createQuadBuffer<L>>

/** 每次恢复重新探测扩展。不可用时沿用同一图页的索引绘制路径。 */
export function createAcceleratedBuffer<L extends QuadLayout>(
  gl: WebGLRenderingContext,
  image: Image2D,
  capacity: number,
  mode: ImageScaleMode,
  layout: (gl: WebGLRenderingContext, ext: ANGLE_instanced_arrays, capacity: number) => L,
): QuadBuffer<L> {
  let ext: ANGLE_instanced_arrays | null
  try {
    ext = gl.getExtension('ANGLE_instanced_arrays')
  }
  catch {
    ext = null
  }
  if (ext && typeof ext.vertexAttribDivisorANGLE === 'function' && typeof ext.drawArraysInstancedANGLE === 'function') {
    try {
      return createQuadBuffer(gl, image, capacity, mode, layout(gl, ext, capacity))
    }
    catch (error) {
      if (gl.isContextLost?.()) {
        throw error
      }
      gl.getError()
    }
  }
  return createQuadBuffer<L>(gl, image, capacity, mode)
}
