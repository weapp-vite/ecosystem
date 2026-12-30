import type { Json } from './json'
import type { Pose } from './rig'
import { num, object } from './json'

export function dragonPose(item: Json): Pose {
  const transform = object(item.transform ?? {})
  const rotation = num(transform.rotate ?? transform.skY, 0)
  return {
    x: num(transform.x, 0),
    y: num(transform.y, 0),
    rotation,
    shearX: 0,
    shearY: transform.skX === undefined ? num(transform.skew, 0) : num(transform.skX) - rotation,
    scaleX: num(transform.scX, 1),
    scaleY: num(transform.scY, 1),
  }
}
