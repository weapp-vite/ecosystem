import type { Json } from '../json'
import type { Matrix, Pose } from '../rig'
import type { Key } from '../timeline'
import type { Joint } from './ik'
import { num } from '../json'
import { numberTrack } from '../timeline'
import { rotate } from './ik'
import { determinant, rad, recover, wrap } from './world'

type Channels = Omit<Pose, 'shearX'>

function weights(source: Json): Channels {
  const x = num(source.mixX ?? source.translateMix, 1)
  const scaleX = num(source.mixScaleX ?? source.scaleMix, 1)
  return {
    rotation: num(source.mixRotate ?? source.rotateMix, 1),
    x,
    y: num(source.mixY, x),
    scaleX,
    scaleY: num(source.mixScaleY, scaleX),
    shearY: num(source.mixShearY ?? source.shearMix, 1),
  }
}

function blendLocal(pose: Pose, target: Pose, offset: Channels, mix: Channels, relative: boolean) {
  const angle = target.rotation + offset.rotation
  const shear = target.shearY + offset.shearY
  pose.rotation += (relative ? angle : wrap((angle - pose.rotation) * rad) / rad) * mix.rotation
  pose.shearY += (relative ? shear : wrap((shear - pose.shearY) * rad) / rad) * mix.shearY
  pose.x += (target.x + offset.x - (relative ? 0 : pose.x)) * mix.x
  pose.y += (target.y + offset.y - (relative ? 0 : pose.y)) * mix.y
  const sx = target.scaleX + offset.scaleX
  const sy = target.scaleY + offset.scaleY
  pose.scaleX += (relative ? pose.scaleX * (sx - 1) : sx - pose.scaleX) * mix.scaleX
  pose.scaleY += (relative ? pose.scaleY * (sy - 1) : sy - pose.scaleY) * mix.scaleY
}

function blendWorld(m: Matrix, target: Matrix, offset: Channels, mix: Channels, relative: boolean) {
  const sign = determinant(target) < 0 ? -rad : rad
  const rotation = Math.atan2(target.b, target.a)
  if (mix.rotation) {
    const delta = rotation + offset.rotation * sign - (relative ? 0 : Math.atan2(m.b, m.a))
    rotate(m, wrap(delta) * mix.rotation)
  }
  const x = target.x + target.a * offset.x + target.c * offset.y
  const y = target.y + target.b * offset.x + target.d * offset.y
  m.x += (x - (relative ? 0 : m.x)) * mix.x
  m.y += (y - (relative ? 0 : m.y)) * mix.y
  if (mix.scaleX) {
    const length = relative ? 1 : Math.hypot(m.a, m.b)
    if (length) {
      const factor = 1 + ((Math.hypot(target.a, target.b) + offset.scaleX) / length - 1) * mix.scaleX
      m.a *= factor
      m.b *= factor
    }
  }
  if (mix.scaleY) {
    const length = relative ? 1 : Math.hypot(m.c, m.d)
    if (length) {
      const factor = 1 + ((Math.hypot(target.c, target.d) + offset.scaleY) / length - 1) * mix.scaleY
      m.c *= factor
      m.d *= factor
    }
  }
  if (mix.shearY) {
    const axis = Math.atan2(m.d, m.c)
    const original = relative ? Math.PI / 2 : axis - Math.atan2(m.b, m.a)
    const delta = Math.atan2(target.d, target.c) - rotation - original
    const angle = axis + (wrap(delta) + offset.shearY * sign) * mix.shearY
    const length = Math.hypot(m.c, m.d)
    m.c = Math.cos(angle) * length
    m.d = Math.sin(angle) * length
  }
}

/** 将旧版四组混合权重和新版逐轴轨道编译为同一约束。旋转和 Y 偏移需翻转到画布坐标。 */
export function transformConstraint(source: Json, track: Key[], modern: boolean, target: Joint, joints: Joint[], scratch: Matrix) {
  const mix = weights(source)
  const values = track.map(key => weights(key.frame))
  const properties = ['rotation', 'x', 'y', 'scaleX', 'scaleY', 'shearY'] as const
  const samples = track.length
    ? properties.map((key, index) => numberTrack(track, values.map(value => value[key]), mix[key], modern, index))
    : []
  const offset = {
    rotation: -num(source.rotation, 0),
    x: num(source.x, 0),
    y: -num(source.y, 0),
    scaleX: num(source.scaleX, 0),
    scaleY: num(source.scaleY, 0),
    shearY: -num(source.shearY, 0),
  }
  const local = source.local === true
  const relative = source.relative === true
  return (time: number, last: boolean) => {
    for (let i = 0; i < samples.length; i++) {
      mix[properties[i]!] = samples[i]!(time, last)
    }
    for (const joint of joints) {
      if (local) {
        blendLocal(joint.pose, target.pose, offset, mix, relative)
      }
      else {
        blendWorld(joint.bone.world, target.bone.world, offset, mix, relative)
        recover(joint.bone, joint.pose, scratch)
      }
    }
  }
}
