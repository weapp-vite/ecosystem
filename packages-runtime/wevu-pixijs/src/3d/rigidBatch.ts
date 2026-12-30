import type { CanvasTarget } from '../canvas'
import type { RotatingBody3D } from './rotationTypes'
import type { Camera3D } from './types'
import type { createWasmDenseWorld3D } from './wasmWorld'
import { resizeCanvas } from '../canvas'
import { activeContexts, watchCanvasContext } from './contextRecovery'
import { BOX_FACES } from './geometry'
import { writeViewProjection } from './matrices'
import { compileShader } from './program'

const vertex = `
attribute vec4 aVertex;
attribute vec3 aFace;
attribute vec4 aX;
attribute vec4 aY;
attribute vec4 aZ;
attribute vec4 aLight;
uniform mat4 uVP;
varying mediump vec3 vColor;
void main(){
  float ball = aLight.w;
  vec3 p = aVertex.xyz * mix(1.0, aVertex.w, ball);
  vec3 n = mix(aFace, p, ball);
  vec3 world = vec3(aX.w, aY.w, aZ.w) + aX.xyz * p.x + aY.xyz * p.y + aZ.xyz * p.z;
  gl_Position = uVP * vec4(world, 1.0);
  float light = 0.32 + 0.68 * max(dot(n, aLight.xyz), 0.0);
  vColor = mix(vec3(0.15,0.82,0.94), vec3(1.0,0.55,0.22), ball) * light;
}`
const fragment = `precision mediump float;
varying mediump vec3 vColor;
void main(){gl_FragColor=vec4(vColor,1.0);}`

// 每面四个三角形。盒子保持平面，球把角点投到单位球面，二者共用拓扑。
function geometry() {
  const data = new Float32Array(72 * 7)
  let p = 0
  for (let f = 0; f < 6; f++) {
    const face = BOX_FACES[f]!
    const n = [0, 0, 0]
    n[[2, 0, 1][f >> 1]!] = f % 2 ? -1 : 1
    for (let i = 0; i < 4; i++) {
      for (let k = 0; k < 3; k++) {
        const id = face[(i + k) % 4]!
        for (let j = 0; j < 3; j++) {
          data[p++] = k === 2 ? n[j]! : id & (1 << j) ? 1 : -1
        }
        data[p++] = k === 2 ? 1 : 1 / Math.sqrt(3)
        data.set(n, p)
        p += 3
      }
    }
  }
  return data
}

export function rigidResources(gl: WebGLRenderingContext, bytes: number, source = vertex, names = ['aVertex', 'aFace', 'aX', 'aY', 'aZ', 'aLight']) {
  const ext = gl.getExtension('ANGLE_instanced_arrays')
  if (!ext) {
    throw new Error('Rigid batch requires ANGLE_instanced_arrays')
  }
  const program = gl.createProgram()
  const shape = gl.createBuffer()
  const stream = gl.createBuffer()
  function release() {
    for (let i = 0; i < names.length; i++) {
      ext!.vertexAttribDivisorANGLE(i, 0)
      gl.disableVertexAttribArray(i)
    }
    gl.useProgram(null)
    gl.deleteBuffer(shape)
    gl.deleteBuffer(stream)
    gl.deleteProgram(program)
  }
  try {
    if (!program || !shape || !stream) {
      throw new Error('Cannot allocate rigid batch')
    }
    for (const type of [gl.VERTEX_SHADER, gl.FRAGMENT_SHADER]) {
      const shader = compileShader(gl, type, type === gl.VERTEX_SHADER ? source : fragment)
      gl.attachShader(program, shader)
      gl.deleteShader(shader)
    }
    names.forEach((name, i) => gl.bindAttribLocation(program, i, name))
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(String(gl.getProgramInfoLog(program)))
    }
    const vp = gl.getUniformLocation(program, 'uVP')
    if (!vp) {
      throw new Error('Missing rigid batch camera')
    }
    gl.useProgram(program)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.disable(gl.BLEND)
    gl.disable(gl.SCISSOR_TEST)
    gl.enable(gl.CULL_FACE)
    gl.frontFace(gl.CCW)
    gl.cullFace(gl.BACK)
    const depth = !!gl.getContextAttributes()?.depth
    if (depth) {
      gl.enable(gl.DEPTH_TEST)
      gl.depthMask(true)
      gl.depthFunc(gl.LESS)
      gl.clearDepth(1)
    }
    gl.clearColor(0.035, 0.053, 0.11, 1)
    gl.bindBuffer(gl.ARRAY_BUFFER, shape)
    gl.bufferData(gl.ARRAY_BUFFER, geometry(), gl.STATIC_DRAW)
    for (let i = 0; i < (bytes ? 6 : 2); i++) {
      if (i === 2) {
        gl.bindBuffer(gl.ARRAY_BUFFER, stream)
        gl.bufferData(gl.ARRAY_BUFFER, bytes, gl.DYNAMIC_DRAW)
      }
      gl.enableVertexAttribArray(i)
      gl.vertexAttribPointer(i, i === 1 ? 3 : 4, gl.FLOAT, false, i < 2 ? 28 : 64, i < 2 ? i * 16 : (i - 2) * 16)
      ext.vertexAttribDivisorANGLE(i, i < 2 ? 0 : 1)
    }
    const code = gl.getError()
    if (code) {
      throw new Error(`Rigid batch setup failed: ${code}`)
    }
    return { ext, depth, vp, program, stream, release }
  }
  catch (reason) {
    release()
    throw reason
  }
}

type RigidSource = readonly (RotatingBody3D | ReturnType<ReturnType<typeof createWasmDenseWorld3D>['add']>)[]

/** 在没有 WebGL 的物理线程中写入与批绘相同的实例布局。 */
export function packRigidInstances3D(bodies: RigidSource, stream: Float32Array, order?: readonly number[]) {
  if (stream.length !== bodies.length * 16) {
    throw new RangeError('Invalid instance stream')
  }
  for (let i = 0; i < bodies.length; i++) {
    const body = bodies[order ? order[i]! : i]!
    const base = i * 16
    for (let k = 0; k < 3; k++) {
      const v = body.axes[k]!
      const r = body.halfSize[k]!
      const p = base + k * 4
      stream[p] = v[0] * r
      stream[p + 1] = v[1] * r
      stream[p + 2] = v[2] * r
      stream[p + 3] = body.position[k]!
      stream[base + 12 + k] = -0.42 * v[0] + 0.8 * v[1] + 0.42 * v[2]
    }
    stream[base + 15] = body.radius ? 1 : 0
  }
}

/** 传入刚体数组，或传入固定数量并在 pack 时提供外部实例流（需要深度缓冲）。 */
export function createRigidBatch3D(canvas: CanvasTarget, bodies: RigidSource | number) {
  const count = typeof bodies === 'number' ? bodies : bodies.length
  if (!Number.isSafeInteger(count) || count <= 0) {
    throw new RangeError('Empty rigid batch')
  }
  const context = canvas.getContext('webgl') as WebGLRenderingContext | null
  if (!context || activeContexts.has(context)) {
    throw new Error('Rigid batch requires an available WebGL context')
  }
  const gl = context
  let stream: Float32Array | undefined
  const bytes = count * 64
  const matrix = new Float32Array(16)
  const axis = new Float64Array(3)
  const cache = new Float64Array(8)
  let gpu: ReturnType<typeof rigidResources> | undefined = rigidResources(gl, bytes)
  let local: Float32Array | undefined
  let order: number[] | undefined
  let depths: Float64Array | undefined
  const compare = (a: number, b: number) => depths![b]! - depths![a]! || a - b
  let disposed = false
  let lost = false
  let packed = false
  let resident = false
  activeContexts.add(gl)
  let detach: (() => void) | undefined
  try {
    detach = watchCanvasContext(canvas, () => {
      lost = true
      packed = false
      gpu = undefined
    }, () => { lost = false })
  }
  catch (reason) {
    activeContexts.delete(gl)
    gpu.release()
    throw reason
  }
  function check() {
    if (disposed || lost || gl.isContextLost?.()) {
      throw new Error('Rigid batch unavailable')
    }
  }
  return {
    count,
    bytes,
    get depth() { return gpu?.depth ?? false },
    resize(width: number, height: number, dpr = 1) {
      check()
      resizeCanvas(canvas, width, height, dpr)
      packed = false
    },
    pack(camera?: Camera3D, instances?: Float32Array) {
      check()
      resident = false
      packed = false
      if ((typeof bodies !== 'number' && bodies.length !== count) || !canvas.width || !canvas.height) {
        throw new RangeError('Invalid rigid batch dimensions or count')
      }
      gpu ??= rigidResources(gl, bytes)
      writeViewProjection(matrix, canvas.width / canvas.height, camera, axis, cache)
      if (instances && gpu.depth) {
        if (instances.byteLength !== bytes) {
          throw new RangeError('Invalid instance stream')
        }
        stream = instances
        packed = true
        return
      }
      if (typeof bodies === 'number') {
        throw new TypeError('Expected depth and instance data')
      }
      stream = local ??= new Float32Array(count * 16)
      if (!gpu.depth) {
        order ??= Array.from({ length: count }, (_, i) => i)
        depths ??= new Float64Array(count)
        for (let i = 0; i < count; i++) {
          const p = bodies[i]!.position
          depths[i] = axis[0]! * p[0] + axis[1]! * p[1] + axis[2]! * p[2]
        }
        order.sort(compare)
      }
      packRigidInstances3D(bodies, stream, gpu.depth ? undefined : order)
      packed = true
    },
    draw() {
      check()
      if (!gpu || !packed || !stream) {
        throw new Error('Pack rigid instances before drawing')
      }
      gl.viewport(0, 0, canvas.width, canvas.height)
      gl.clear(gl.COLOR_BUFFER_BIT | (gpu.depth ? gl.DEPTH_BUFFER_BIT : 0))
      gl.uniformMatrix4fv(gpu.vp, false, matrix)
      if (!resident) {
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, stream)
        resident = typeof bodies === 'number'
      }
      gpu.ext.drawArraysInstancedANGLE(gl.TRIANGLES, 0, 72, count)
    },
    getError: () => gl.getError(),
    dispose() {
      if (!disposed) {
        disposed = true
        activeContexts.delete(gl)
        try {
          detach?.()
        }
        finally {
          gpu?.release()
          gpu = undefined
        }
      }
    },
  }
}
