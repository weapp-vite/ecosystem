import type { Vector } from '../studio/dynamics/geometry'
import type { SpatialState } from './spatialBody'
import { add, cross, difference, dot, set } from '../3d/rigidMath'
import { checkVector } from '../studio/dynamics/geometry'
import { splitHull } from './solid'
import { coefficient, spatialBody, spin, syncShape, toWorld, xyz } from './spatialBody'

/** 世界空间中按体积分配质量；继承质心速度场和自旋，径向分速只增加动能。 */
export function fragmentSolids(b: SpatialState, impact: Vector, speed: number, capacity: number, expires: number) {
  checkVector(impact)
  coefficient(speed)
  if (!b.solid || b.parent || !b.mass) {
    throw new Error('Expected a dynamic parent hull')
  }
  if (b.indices.length / 3 > capacity) {
    return []
  }
  const local = xyz()
  const offset = xyz()
  const inherited = xyz()
  difference(offset, impact, b.position)
  set(local, dot(offset, b.axes[0]), dot(offset, b.axes[1]), dot(offset, b.axes[2]))
  const parts = splitHull(b.solid, local)
  const shards: SpatialState[] = []
  let max2 = 0
  for (const { points, fraction } of parts) {
    // 分割点和顶点可由多个单元共享。只旋转各自的质心和基向量，不写入共享输入。
    const shard = spatialBody(
      { points, mass: b.mass * fraction, angularVelocity: b.angularVelocity, friction: b.friction, restitution: b.restitution },
      b,
    )
    for (let i = 0; i < 3; i++) {
      set(shard.axes[i]!, ...b.axes[i]!)
    }
    toWorld(shard.position, b.axes, shard.position)
    spin(shard)
    max2 = Math.max(max2, dot(shard.position, shard.position))
    shard.expires = expires
    shards.push(shard)
  }
  const k = speed / Math.sqrt(max2)
  for (const shard of shards) {
    cross(inherited, b.angularVelocity, shard.position)
    set(shard.velocity, ...b.velocity)
    add(shard.velocity, inherited, 1)
    add(shard.velocity, shard.position, k)
    add(shard.position, b.position, 1)
    syncShape(shard)
    checkVector(shard.velocity)
    checkVector(shard.position)
  }
  return shards
}
