import type { VfxFrame, VfxShape } from './project'
import { link, varying } from '../2d/effectProgram'
import { quadIndices } from '../2d/quadBuffer'

const vertex = `
attribute vec4 aPosition;
attribute vec4 aData;
uniform vec2 uScale;
${varying('vec2 vUV')}
${varying('vec4 vTint')}
void main() {
  vUV = aPosition.zw;
  vTint = aData;
  gl_Position = vec4(aPosition.xy * uScale + vec2(-1., 1.), 0., 1.);
}`
const fragment = `
${varying('vec2 vUV')}
${varying('vec4 vTint')}
uniform float uShape;
void main() {
  vec2 p = abs(vUV);
  float r = length(p);
  float a;
  if (uShape < 0.5) {
    float glow = max(0., 1. - r);
    a = glow * glow * (1. + 0.6 * glow);
  } else if (uShape < 1.5) {
    a = 1. - smoothstep(0.05, 0.20, abs(r - 0.75));
  } else if (uShape < 2.5) {
    a = 1. - smoothstep(0.08, 1., p.x + p.y * 4.);
  } else {
    a = 1. - smoothstep(0.25, 1., min(p.x, p.y) * 4. + max(p.x, p.y));
  }
  float alpha = clamp(a * vTint.a, 0., 1.);
  gl_FragColor = vec4(vTint.rgb * alpha, alpha);
}`
const shapes: Record<VfxShape, number> = { glow: 0, ring: 1, spark: 2, star: 3 }

/** 使用当前帧缓冲和视口，按层绘制预乘透明度的四边形；不清屏，可叠在游戏画面上。 */
export function createVfxRenderer(gl: WebGLRenderingContext) {
  const native = gl as WebGL2RenderingContext
  const ext = typeof native.vertexAttribDivisor === 'function' ? null : gl.getExtension('ANGLE_instanced_arrays')
  const divisor = typeof native.vertexAttribDivisor === 'function'
    ? native.vertexAttribDivisor.bind(native)
    : ext?.vertexAttribDivisorANGLE?.bind(ext)
  const program = link(gl, vertex, fragment)
  const scale = gl.getUniformLocation(program, 'uScale')
  const shape = gl.getUniformLocation(program, 'uShape')
  const vbo = gl.createBuffer()
  const ibo = gl.createBuffer()
  let disposed = false
  let vertices = new Float32Array(0)
  let prefix = vertices
  function dispose() {
    if (!disposed) {
      disposed = true
      gl.deleteBuffer(vbo)
      gl.deleteBuffer(ibo)
      gl.deleteProgram(program)
      prefix = vertices = new Float32Array(0)
    }
  }
  if (!vbo || !ibo || scale === null || shape === null) {
    dispose()
    throw new Error('Unable to initialize VFX buffers or uniforms')
  }
  function pack({ data, count }: VfxFrame) {
    let p = 0
    for (let i = 0; i < count * 8; i += 8) {
      const radius = data[i + 2]! * 0.5
      const c = Math.cos(data[i + 3]!) * radius
      const s = Math.sin(data[i + 3]!) * radius
      for (let j = 0; j < 4; j++) {
        const u = j === 1 || j === 2 ? 1 : -1
        const v = j < 2 ? -1 : 1
        vertices[p++] = data[i]! + c * u - s * v
        vertices[p++] = data[i + 1]! + s * u + c * v
        vertices[p++] = u
        vertices[p++] = v
        vertices[p++] = data[i + 4]!
        vertices[p++] = data[i + 5]!
        vertices[p++] = data[i + 6]!
        vertices[p++] = data[i + 7]!
      }
    }
    if (prefix.length !== p || prefix.buffer !== vertices.buffer) {
      prefix = vertices.subarray(0, p)
    }
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, prefix)
  }
  return {
    render(frame: VfxFrame) {
      if (disposed) {
        throw new Error('VFX renderer is disposed')
      }
      const { count, width, height } = frame
      if (!Number.isInteger(count) || count < 0 || count > 8192 || count * 8 > frame.data.length
        || !(width > 0 && height > 0 && Number.isFinite(width + height))) {
        throw new RangeError('Invalid VFX frame')
      }
      if (!count) {
        return 0
      }
      gl.useProgram(program)
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo)
      if (vertices.length < count * 32) {
        const limit = Math.max(64, 2 ** Math.ceil(Math.log2(count)))
        vertices = new Float32Array(limit * 32)
        gl.bufferData(gl.ARRAY_BUFFER, vertices.byteLength, gl.DYNAMIC_DRAW)
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, quadIndices(limit), gl.STATIC_DRAW)
      }
      pack(frame)
      gl.uniform2f(scale, 2 / width, -2 / height)
      gl.disable(gl.DEPTH_TEST)
      gl.disable(gl.CULL_FACE)
      gl.enable(gl.BLEND)
      gl.blendEquation(gl.FUNC_ADD)
      // vertexAttribPointer 不会清除前一次实例绘制的步进状态。
      divisor?.(0, 0)
      divisor?.(1, 0)
      gl.enableVertexAttribArray(0)
      gl.enableVertexAttribArray(1)
      let calls = 0
      try {
        gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 32, 0)
        gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 16)
        for (const layer of frame.batches) {
          if (layer.count) {
            gl.blendFunc(gl.ONE, layer.blend === 'add' ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA)
            gl.uniform1f(shape, shapes[layer.shape])
            gl.drawElements(gl.TRIANGLES, layer.count * 6, gl.UNSIGNED_SHORT, layer.start * 12)
            calls++
          }
        }
      }
      finally {
        gl.disableVertexAttribArray(1)
        gl.disableVertexAttribArray(0)
      }
      return calls
    },
    dispose,
  }
}
