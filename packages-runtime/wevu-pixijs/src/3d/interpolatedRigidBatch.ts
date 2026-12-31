import type { CanvasTarget } from '../canvas'
import type { RigidFeedback3D } from './rigidFeedback'
import type { Camera3D } from './types'
import { resizeCanvas } from '../canvas'
import { activeContexts, watchCanvasContext } from './contextRecovery'
import { writeViewProjection } from './matrices'
import { rigidResources } from './rigidBatch'
import { rigidFeedback } from './rigidFeedback'

function vertex(feedback: boolean) {
  return `
${feedback ? 'attribute float aForce; uniform float uStrength; uniform vec4 uInspect;' : ''}
attribute vec4 aVertex,aSize,aQA,aQB;
attribute vec3 aFace,aPA,aPB;
uniform mat4 uVP;
uniform float uMix;
uniform vec4 uFocus,uSecond;
varying mediump vec3 vColor;
vec3 turn(vec4 q,vec3 v){return v+2.*cross(q.xyz,cross(q.xyz,v)+q.w*v);}
void main(){
  vec3 center=mix(aPA,aPB,uMix);
  ${feedback
    ? `if((uInspect.y>0. && center.x>uInspect.x) || (uInspect.z>0. && (uVP*vec4(center,1.)).w<uInspect.z)){
    gl_Position=vec4(2.,2.,2.,1.);
    return;
  }`
    : ''}
  vec4 q=normalize(mix(aQA,dot(aQA,aQB)<0.?-aQB:aQB,uMix));
  vec3 p=aVertex.xyz*mix(1.,aVertex.w,aSize.w);
  vec3 world=center+turn(q,p*aSize.xyz);
  gl_Position=uVP*vec4(world,1.);
  vec3 n=turn(q,mix(aFace,p,aSize.w));
  float light=.32+.68*max(dot(n,vec3(-.42,.8,.42)),0.);
  vColor=mix(vec3(.15,.82,.94),vec3(1.,.55,.22),aSize.w)*light;
  ${feedback
    ? `if(uInspect.w>0.){
    vec3 heat=aForce<.5 ? vec3(.17,.28,.38) : (aForce<1.5 ? vec3(1.,.48,.12) : vec3(1.,.12,.48));
    vColor=heat*(.55+.45*light);
  }else if(aForce>.5){
    vec3 hot=aForce>2.5 ? vec3(1.) : (aForce>1.5 ? vec3(.95,.48,1.) : vec3(1.,.81,.23));
    vColor=mix(vColor,hot*(.68+.32*light),uStrength);
  }`
    : ''}
  if(uSecond.w>0. && distance(aPA,uSecond.xyz)<.001) vColor=vec3(.95,.35,1.);
  if(uFocus.w>0. && distance(aPA,uFocus.xyz)<.001) vColor=vec3(1.,.95,.25);
}`
}

function allocate(gl: WebGLRenderingContext, bytes: number, shapes: Float32Array, feedback: boolean) {
  const names = ['aVertex', 'aFace', 'aPA', 'aQA', 'aPB', 'aQB', 'aSize']
  if (feedback) {
    names.push('aForce')
  }
  const base = rigidResources(gl, 0, vertex(feedback), names)
  let effects: ReturnType<typeof rigidFeedback> | undefined
  const slots: WebGLBuffer[] = []
  function release() {
    for (const buffer of slots) {
      gl.deleteBuffer(buffer)
    }
    effects?.release()
    base.release()
  }
  function attribute(slot: number, n: number, stride: number, offset: number) {
    gl.enableVertexAttribArray(slot)
    gl.vertexAttribPointer(slot, n, gl.FLOAT, false, stride, offset)
    base.ext.vertexAttribDivisorANGLE(slot, 1)
  }
  try {
    const blend = gl.getUniformLocation(base.program, 'uMix')
    const focus = gl.getUniformLocation(base.program, 'uFocus')
    const second = gl.getUniformLocation(base.program, 'uSecond')
    if (!blend || !focus || !second || !base.depth) {
      throw new Error('Rigid interpolation requires a depth buffer and blend uniform')
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, base.stream)
    gl.bufferData(gl.ARRAY_BUFFER, shapes, gl.STATIC_DRAW)
    attribute(6, 4, 16, 0)
    for (let i = 0; i < 2; i++) {
      const buffer = gl.createBuffer()
      if (!buffer) {
        throw new Error('Cannot allocate pose buffer')
      }
      slots.push(buffer)
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
      gl.bufferData(gl.ARRAY_BUFFER, bytes, gl.DYNAMIC_DRAW)
      attribute(2 + 2 * i, 3, 28, 0)
      attribute(3 + 2 * i, 4, 28, 12)
    }
    if (feedback) {
      effects = rigidFeedback(gl, base.ext, base.program, shapes.length / 4)
    }
    if (gl.getError() !== gl.NO_ERROR) {
      throw new Error('Invalid rigid interpolation resources')
    }
    return { ...base, slots, blend, focus, second, effects, release }
  }
  catch (error) {
    release()
    throw error
  }
}

/**
 * 静态流为半尺寸 XYZ 和球体标记，快照为位置 XYZ 与单位四元数 XYZW。保留最近两帧只读引用以便恢复上下文。
 * 仅在 feedback 为 true 时创建施力标记和叠加层资源；draw 的第四个参数传入当前反馈帧。
 */
export function createInterpolatedRigidBatch3D(canvas: CanvasTarget, count: number, feedback = false) {
  if (!Number.isSafeInteger(count) || count < 1) {
    throw new RangeError('Invalid rigid count')
  }
  const context = canvas.getContext('webgl') as WebGLRenderingContext | null
  if (!context || activeContexts.has(context)) {
    throw new Error('Rigid batch requires an available WebGL context')
  }
  const gl = context
  const bytes = count * 28
  const vp = new Float32Array(16)
  const history: Float32Array[] = []
  let current = 0
  let focused = false
  let gpu: ReturnType<typeof allocate> | undefined
  let shapes: Float32Array | undefined
  let lost = false
  let disposed = false
  const detach = watchCanvasContext(canvas, () => {
    lost = true
    gpu = undefined
  }, () => { lost = false })
  activeContexts.add(gl)
  function check() {
    if (disposed || lost || gl.isContextLost?.()) {
      throw new Error('Rigid interpolation unavailable')
    }
  }
  function upload(slot: number) {
    gl.bindBuffer(gl.ARRAY_BUFFER, gpu!.slots[slot]!)
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, history[slot]!)
  }
  return {
    count,
    bytes,
    get depth() { return !!gl.getContextAttributes()?.depth },
    resize(width: number, height: number, dpr = 1) {
      check()
      resizeCanvas(canvas, width, height, dpr)
    },
    /** 仅更新视图投影；两次物理快照之间也可移动相机，不重复上传实例。 */
    setCamera(camera: Camera3D) {
      check()
      writeViewProjection(vp, canvas.width / canvas.height, camera)
    },
    setShapes(data: Float32Array) {
      check()
      if (shapes || data.length !== count * 4) {
        throw new RangeError('Invalid or duplicate rigid shapes')
      }
      gpu = allocate(gl, bytes, data, feedback)
      shapes = data
    },
    pack(camera: Camera3D | undefined, pose: Float32Array) {
      check()
      if (!shapes || pose.byteLength !== bytes || !canvas.height || !canvas.width) {
        throw new RangeError('Invalid rigid pose')
      }
      writeViewProjection(vp, canvas.width / canvas.height, camera)
      current = 1 - current
      history[current] = pose
      if (!history[1 - current]) {
        history[1 - current] = pose
        if (gpu) {
          upload(1 - current)
        }
      }
      if (gpu) {
        upload(current)
      }
    },
    draw(alpha = 1, highlight = -1, secondary = -1, frame?: RigidFeedback3D) {
      check()
      if (!shapes || !history.length || !(alpha >= 0 && alpha <= 1)) {
        throw new RangeError('Expected rigid snapshots and interpolation in [0, 1]')
      }
      if (!gpu) {
        gpu = allocate(gl, bytes, shapes, feedback)
        upload(0)
        upload(1)
      }
      gl.viewport(0, 0, canvas.width, canvas.height)
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
      gl.uniformMatrix4fv(gpu.vp, false, vp)
      gl.uniform1f(gpu.blend, current ? alpha : 1 - alpha)
      if (highlight >= 0 || secondary >= 0 || focused) {
        focused = highlight >= 0 || secondary >= 0
        for (let slot = 0; slot < 2; slot++) {
          const id = slot ? secondary : highlight
          if (!Number.isInteger(id) || id >= count || id < -1) {
            throw new RangeError('Invalid highlight index')
          }
          const p = history[0]!
          const i = Math.max(0, id) * 7
          gl.uniform4f(slot ? gpu.second : gpu.focus, p[i]!, p[i + 1]!, p[i + 2]!, id >= 0 ? 1 : 0)
        }
      }
      gpu.effects?.tint(frame)
      gpu.ext.drawArraysInstancedANGLE(gl.TRIANGLES, 0, 72, count)
      if (frame?.lens) {
        gpu.effects?.magnify(frame.lens, canvas.width, canvas.height)
      }
      gpu.effects?.paint(frame)
      if (frame?.annotations) {
        gpu.effects?.paint(frame.annotations)
      }
    },
    getError: () => gl.getError(),
    dispose() {
      if (!disposed) {
        disposed = true
        activeContexts.delete(gl)
        history.length = 0
        shapes = undefined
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
