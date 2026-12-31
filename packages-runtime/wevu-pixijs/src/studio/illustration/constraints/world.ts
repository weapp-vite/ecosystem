import type { Json } from '../json'
import type { Bone, JointMatrix, Matrix, Pose } from '../rig'

/** Spine 的继承模式，或 DragonBones 独立的继承开关。 */
export type Inheritance = 'normal' | 'onlyTranslation' | 'noRotationOrReflection' | 'noScale' | 'noScaleOrReflection' | {
  translation: boolean
  rotation: boolean
  scale: boolean
  reflection: boolean
}

export const rad = Math.PI / 180
const identity: Matrix = { a: 1, b: 0, c: 0, d: 1, x: 0, y: 0 }

/** 导入时归一化继承规则，普通骨骼无需逐帧解析开关。 */
export function inheritance(source: Json, spine: boolean): Inheritance {
  if (spine) {
    switch (String(source.inherit ?? source.transform ?? 'normal').toLowerCase()) {
      case 'normal': return 'normal'
      case 'onlytranslation': return 'onlyTranslation'
      case 'norotationorreflection': return 'noRotationOrReflection'
      case 'noscale': return 'noScale'
      case 'noscaleorreflection': return 'noScaleOrReflection'
      default: throw new RangeError('Unknown Spine bone inheritance')
    }
  }
  const translation = source.inheritTranslation !== false
  const rotation = source.inheritRotation !== false
  const scale = source.inheritScale !== false
  const reflection = source.inheritReflection !== false
  return translation && rotation && scale && reflection ? 'normal' : { translation, rotation, scale, reflection }
}

/** 将画布坐标下的姿态转为二维仿射矩阵，不涉及父级继承。 */
export function localMatrix(pose: Pose): Matrix {
  const rx = (pose.rotation + pose.shearX) * rad
  const ry = (pose.rotation + pose.shearY) * rad
  return {
    x: pose.x,
    y: pose.y,
    a: Math.cos(rx) * pose.scaleX,
    b: Math.sin(rx) * pose.scaleX,
    c: -Math.sin(ry) * pose.scaleY,
    d: Math.cos(ry) * pose.scaleY,
  }
}

/** 按父级 × 局部的顺序合成绑定和附件变换，输出缓冲由调用方持有。 */
export function concatenate(out: Matrix, p: Matrix, { x, y, a, b, c, d }: Matrix) {
  out.x = p.x + p.a * x + p.c * y
  out.y = p.y + p.b * x + p.d * y
  out.a = p.a * a + p.c * b
  out.b = p.b * a + p.d * b
  out.c = p.a * c + p.c * d
  out.d = p.b * c + p.d * d
  return out
}

export function determinant(m: Matrix) {
  return m.a * m.d - m.b * m.c
}

export function wrap(angle: number) {
  angle %= Math.PI * 2
  return angle > Math.PI ? angle - 2 * Math.PI : angle < -Math.PI ? angle + 2 * Math.PI : angle
}

/** 普通关节使用已合成矩阵；曲面按实际采样点选择三角形。结果仅借用到下一次查询。 */
export function matrixAt(joint: JointMatrix, x: number, y: number): Matrix {
  return joint.surface ? joint.surface.at(x, y, joint.local) : joint.world
}

function parentAt(bone: Bone, pose: Pose) {
  return bone.parent && matrixAt(bone.parent, pose.x, pose.y)
}

/** 位置沿用完整父矩阵；两个方向向量使用这里算出的继承基。 */
export function basis(bone: Bone, pose: Pose, out: Matrix, parent = parentAt(bone, pose)): Matrix {
  const mode = bone.inherit
  if (!parent || mode === 'onlyTranslation') {
    return identity
  }
  if (mode === 'normal') {
    return parent
  }
  const { a, b, c, d } = parent
  const det = determinant(parent)
  const length = Math.hypot(a, b)
  const cos = length ? a / length : 1
  const sin = length ? b / length : 0
  if (mode === 'noRotationOrReflection') {
    // 沿父骨轴保留拉伸，再抵消父骨旋转。退化时保留仍有效的 Y 轴。
    const height = length ? Math.abs(det) / length : Math.hypot(c, d)
    out.a = length * cos * cos + height * sin * sin
    out.b = out.c = (length - height) * cos * sin
    out.d = length * sin * sin + height * cos * cos
  }
  else if (typeof mode === 'string') {
    // Spine 先投影子骨旋转方向再单位化；父级非均匀缩放仍能改变这个方向。
    const x = Math.cos(pose.rotation * rad)
    const y = Math.sin(pose.rotation * rad)
    const u = a * x + c * y
    const v = b * x + d * y
    const n = Math.hypot(u, v)
    const sign = mode === 'noScale' && det < 0 ? -1 : 1
    const dx = n ? u / n : cos
    const dy = n ? v / n : sin
    out.a = dx * x + sign * dy * y
    out.b = dy * x - sign * dx * y
    out.c = -sign * out.b
    out.d = sign * out.a
  }
  else {
    if (!mode.scale) {
      if (!mode.rotation) {
        return identity
      }
      // 镜像会反转局部旋转方向；inheritReflection 只决定是否同时翻转 Y 轴。
      const sign = mode.reflection && det < 0 ? -1 : 1
      out.a = cos
      out.b = sin
      if (!mode.reflection && det < 0) {
        const delta = -2 * pose.rotation * rad
        out.a = cos * Math.cos(delta) - sin * Math.sin(delta)
        out.b = sin * Math.cos(delta) + cos * Math.sin(delta)
      }
      out.c = -sign * out.b
      out.d = sign * out.a
    }
    else {
      const flip = !mode.reflection && det < 0 ? -1 : 1
      const direction = bone.parent!.pose.scaleX < 0 ? -1 : 1
      const x = mode.rotation ? 1 : cos * direction
      const y = mode.rotation ? 0 : sin * direction
      out.a = a * x - flip * c * y
      out.b = b * x - flip * d * y
      out.c = a * y + flip * c * x
      out.d = b * y + flip * d * x
    }
  }
  return out
}

export function compose(bone: Bone, pose: Pose) {
  if (bone.surface) {
    return bone.surface.update()
  }
  const { world, inherit } = bone
  const origin = parentAt(bone, pose)
  const parent = typeof inherit === 'object' && !inherit.translation ? identity : origin ?? identity
  world.x = parent.x + parent.a * pose.x + parent.c * pose.y
  world.y = parent.y + parent.b * pose.x + parent.d * pose.y
  const { a, b, c, d } = basis(bone, pose, world, origin)
  const rx = (pose.rotation + pose.shearX) * rad
  const mirroredSkew = typeof inherit === 'object' && !inherit.scale && a * d < b * c
  const ry = (pose.rotation + (mirroredSkew ? -pose.shearY : pose.shearY)) * rad
  const ax = Math.cos(rx) * pose.scaleX
  const ay = Math.sin(rx) * pose.scaleX
  const bx = -Math.sin(ry) * pose.scaleY
  const by = Math.cos(ry) * pose.scaleY
  world.a = a * ax + c * ay
  world.b = b * ax + d * ay
  world.c = a * bx + c * by
  world.d = b * bx + d * by
}

/** 按父骨先于子骨的顺序调用；从当前动画姿态重新构造世界矩阵。 */
export function updateWorld(bone: Bone): void {
  compose(bone, bone.pose)
}

/** 世界空间约束的结果还要供后续局部约束和祖先重算使用，保留原始缩放符号。 */
export function recover(bone: Bone, pose: Pose, scratch: Matrix) {
  const { world, inherit } = bone
  const p = typeof inherit === 'object' && !inherit.translation ? identity : parentAt(bone, pose) ?? identity
  const det = determinant(p)
  const x = world.x - p.x
  const y = world.y - p.y
  if (det) {
    pose.x = (p.d * x - p.c * y) / det
    pose.y = (p.a * y - p.b * x) / det
  }
  const m = basis(bone, pose, scratch)
  const inv = determinant(m)
  if (!inv) {
    return
  }
  const a = (m.d * world.a - m.c * world.b) / inv
  const b = (m.a * world.b - m.b * world.a) / inv
  const c = (m.d * world.c - m.c * world.d) / inv
  const d = (m.a * world.d - m.b * world.c) / inv
  const sx = pose.scaleX < 0 ? -1 : 1
  const sy = pose.scaleY < 0 ? -1 : 1
  pose.scaleX = sx * Math.hypot(a, b)
  pose.scaleY = sy * Math.hypot(c, d)
  if (pose.scaleX) {
    const angle = Math.atan2(b * sx, a * sx)
    if (inherit === 'noScale' || inherit === 'noScaleOrReflection') {
      pose.shearX = wrap(angle - pose.rotation * rad) / rad
    }
    else {
      pose.rotation = angle / rad - pose.shearX
    }
  }
  if (pose.scaleY) {
    pose.shearY = wrap(Math.atan2(-c * sy, d * sy) - pose.rotation * rad) / rad
    if (typeof inherit === 'object' && !inherit.scale && inv < 0) {
      pose.shearY *= -1
    }
  }
}
