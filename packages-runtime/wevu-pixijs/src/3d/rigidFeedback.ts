import { compileShader } from './program'

/** 每体一个施力位掩码（黄 1、紫 2）。叠加层每顶点为裁剪坐标 XY、色号和透明度。 */
export interface RigidFeedback3D {
  mask?: Uint8Array
  /** 调试时按每体的接触次数着色，优先于施力掩码。 */
  contacts?: Uint8Array
  /** 按当前视角投影的独立调试图元，可与现有交互叠加层同时显示。 */
  annotations?: Pick<RigidFeedback3D, 'vertices' | 'used' | 'vertexVersion'>
  /** 按插值质心保留 X 不超过此值的刚体。 */
  maxX?: number
  /** 跟随时隐藏挡在目标前方的刚体，单位为相机空间深度。 */
  nearDepth?: number
  /** 画面左上为原点的归一化采样中心和窗口位置，size 为相对边长。 */
  lens?: { x: number, y: number, left: number, top: number, size: number, zoom: number }
  strength: number
  /** 指定版本时，相同缓冲区、区间和版本的顶点只上传一次。动态轨迹可省略。 */
  vertexVersion?: number
  vertices: Float32Array
  used: number
}

const vertex = `
attribute vec4 aInk;
varying mediump vec4 vInk;
void main(){
  gl_Position=vec4(aInk.xy,0.,1.);
  vec3 tint=aInk.z<.5 ? vec3(1.,.8,.22) : (aInk.z<1.5 ? vec3(.88,.44,1.) : vec3(1.,.99,.91));
  if(aInk.z>2.5) tint=aInk.z<3.5 ? vec3(.78,.49,1.) : vec3(.16,1.,.77);
  if(aInk.z>4.5) tint=vec3(.04,.07,.13);
  vInk=vec4(tint*aInk.w,aInk.w);
}`
const fragment = `precision mediump float;
varying mediump vec4 vInk;
void main(){gl_FragColor=vInk;}`

// WebGL1 至少八个属性。槽 7 在实例标记与二维叠加层之间复用，槽 0–6 保留批绘状态。
export function rigidFeedback(gl: WebGLRenderingContext, ext: ANGLE_instanced_arrays, main: WebGLProgram, count: number) {
  const ink = gl.createProgram()
  const overlay = gl.createBuffer()
  const marks = gl.createBuffer()
  const strength = gl.getUniformLocation(main, 'uStrength')
  const inspect = gl.getUniformLocation(main, 'uInspect')
  let previous: Uint8Array | undefined
  let view: Float32Array | undefined
  let version: number | undefined
  function bindMarks() {
    gl.bindBuffer(gl.ARRAY_BUFFER, marks)
    gl.vertexAttribPointer(7, 1, gl.UNSIGNED_BYTE, false, 1, 0)
    ext.vertexAttribDivisorANGLE(7, 1)
  }
  function release() {
    gl.deleteProgram(ink)
    gl.deleteBuffer(overlay)
    gl.deleteBuffer(marks)
  }
  try {
    if (!ink || !strength || !inspect || !overlay || !marks) {
      throw new Error('Cannot allocate rigid feedback')
    }
    for (const type of [gl.VERTEX_SHADER, gl.FRAGMENT_SHADER]) {
      const shader = compileShader(gl, type, type === gl.VERTEX_SHADER ? vertex : fragment)
      gl.attachShader(ink, shader)
      gl.deleteShader(shader)
    }
    gl.bindAttribLocation(ink, 7, 'aInk')
    gl.linkProgram(ink)
    if (!gl.getProgramParameter(ink, gl.LINK_STATUS)) {
      throw new Error(String(gl.getProgramInfoLog(ink)))
    }
    gl.enableVertexAttribArray(7)
    bindMarks()
    gl.bufferData(gl.ARRAY_BUFFER, count, gl.DYNAMIC_DRAW)
  }
  catch (error) {
    release()
    throw error
  }
  return {
    release,
    tint(frame?: RigidFeedback3D) {
      const mask = frame?.contacts ?? frame?.mask
      gl.uniform4f(inspect, frame?.maxX ?? 0, frame?.maxX === undefined ? 0 : 1, frame?.nearDepth ?? 0, frame?.contacts ? 1 : 0)
      if (mask && mask !== previous) {
        if (mask.length !== count) {
          throw new RangeError('Invalid rigid feedback mask')
        }
        gl.bindBuffer(gl.ARRAY_BUFFER, marks)
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, mask)
      }
      if (mask || previous) {
        gl.uniform1f(strength, frame?.mask ? frame.strength : 0)
      }
      previous = mask
    },
    magnify(lens: NonNullable<RigidFeedback3D['lens']>, width: number, height: number) {
      const { x, y, left, top, size, zoom } = lens
      if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1 && left >= 0 && top >= 0 && size > 0
        && left + size <= 1 && top + size <= 1 && zoom >= 1 && zoom <= 4)) {
        throw new RangeError('Invalid rigid lens')
      }
      const bottom = 1 - top - size
      // 仅清窗口内的颜色和深度，第二次绘制使用同一帧的 VBO、着色器和插值相位。
      gl.enable(gl.SCISSOR_TEST)
      try {
        gl.scissor(Math.round(width * left), Math.round(height * bottom), Math.round(width * size), Math.round(height * size))
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
        gl.viewport(Math.round(width * (left + size / 2 - x * zoom)), Math.round(height * (bottom + size / 2 - (1 - y) * zoom)), width * zoom, height * zoom)
        ext.drawArraysInstancedANGLE(gl.TRIANGLES, 0, 72, count)
      }
      finally {
        gl.viewport(0, 0, width, height)
        gl.disable(gl.SCISSOR_TEST)
      }
    },
    paint(frame?: RigidFeedback3D['annotations']) {
      if (!frame?.used) {
        return
      }
      if (!Number.isInteger(frame.used) || frame.used < 0 || frame.used > frame.vertices.length || frame.used % 12 !== 0) {
        throw new RangeError('Invalid feedback triangles')
      }
      gl.useProgram(ink)
      gl.disable(gl.DEPTH_TEST)
      gl.disable(gl.CULL_FACE)
      gl.enable(gl.BLEND)
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      try {
        gl.bindBuffer(gl.ARRAY_BUFFER, overlay)
        if (view?.length !== frame.used || view.buffer !== frame.vertices.buffer || view.byteOffset !== frame.vertices.byteOffset) {
          view = frame.vertices.subarray(0, frame.used)
          version = undefined
        }
        if (version === undefined || version !== frame.vertexVersion) {
          gl.bufferData(gl.ARRAY_BUFFER, view, gl.DYNAMIC_DRAW)
          version = frame.vertexVersion
        }
        gl.vertexAttribPointer(7, 4, gl.FLOAT, false, 0, 0)
        ext.vertexAttribDivisorANGLE(7, 0)
        gl.drawArrays(gl.TRIANGLES, 0, frame.used / 4)
      }
      finally {
        gl.disable(gl.BLEND)
        gl.enable(gl.CULL_FACE)
        gl.enable(gl.DEPTH_TEST)
        gl.useProgram(main)
        bindMarks()
      }
    },
  }
}
