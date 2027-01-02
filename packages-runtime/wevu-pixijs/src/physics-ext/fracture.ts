import type { PolygonBody2D } from '../studio/surfaces/polygon-body'
import { planarLength } from '../studio/surfaces/planar'
import { scanPolygon } from '../studio/surfaces/polygon'
import { createPolygonBody2D } from '../studio/surfaces/polygon-body'

type Point = readonly [number, number]

// 沿质心到撞击点的射线裁剪，每条边至少保留质心到该边距离的 20%。
function fractureOrigin({ vertices, x, y }: PolygonBody2D, point: Point) {
  const dx = point[0] - x
  const dy = point[1] - y
  const scale = Math.max(Math.abs(dx), Math.abs(dy))
  const ux = scale ? dx / scale : 0
  const uy = scale ? dy / scale : 0
  let distance = scale
  let area2 = 0
  for (let i = 0; i < vertices.length; i++) {
    const a = vertices[i]!
    const b = vertices[(i + 1) % vertices.length]!
    const ex = b[0] - a[0]
    const ey = b[1] - a[1]
    const side = ex * (y - a[1]) - ey * (x - a[0])
    area2 += side
    const slope = ex * uy - ey * ux
    if (slope && (slope > 0) !== (side > 0)) {
      distance = Math.min(distance, -0.8 * side / slope)
    }
  }
  return { origin: [x + ux * distance, y + uy * distance] as const, area2 }
}

/**
 * 从世界坐标撞击点向凸多边形各边切出独立三角形，不改变原动态体。
 * 边界或外部撞击向质心收缩。碎片继承刚体速度场，speed 为最远碎片质心的
 * 额外径向速度；扩张只增加分离动能，不改变总线动量和角动量。
 */
export function fracturePolygon2D(body: PolygonBody2D, point: Point, speed: number): PolygonBody2D[] {
  const { vertices, x, y, mass, inertia, angle, vx, vy, angularVelocity } = body
  if (!(mass > 0 && inertia > 0 && speed >= 0) || point.length !== 2
    || ![mass, inertia, x, y, angle, vx, vy, angularVelocity, point[0], point[1], speed].every(Number.isFinite)) {
    throw new RangeError('Invalid polygon fracture')
  }
  scanPolygon(vertices)
  const { origin, area2 } = fractureOrigin(body, point)
  const shards: PolygonBody2D[] = []
  let radius = 0
  for (let i = 0; i < vertices.length; i++) {
    const a = vertices[i]!
    const b = vertices[(i + 1) % vertices.length]!
    if (a[0] === b[0] && a[1] === b[1]) {
      continue
    }
    const cross = (a[0] - origin[0]) * (b[1] - origin[1]) - (a[1] - origin[1]) * (b[0] - origin[0])
    const shardMass = mass * (cross / area2)
    if (!(shardMass > 0)) {
      throw new RangeError('Invalid polygon fracture area')
    }
    const shard = createPolygonBody2D([origin, a, b], shardMass)
    shards.push(shard)
    if (speed) {
      radius = Math.max(radius, planarLength(shard.x - x, shard.y - y))
    }
  }
  // 从裂点线性扩张再减去质量加权的平均速度，等价于绕原质心扩张，逐片力矩为零。
  for (const shard of shards) {
    const rx = shard.x - x
    const ry = shard.y - y
    shard.angularVelocity = angularVelocity
    shard.vx = vx - angularVelocity * ry + (speed ? speed * (rx / radius) : 0)
    shard.vy = vy + angularVelocity * rx + (speed ? speed * (ry / radius) : 0)
    if (!Number.isFinite(shard.vx) || !Number.isFinite(shard.vy)) {
      throw new RangeError('Invalid polygon fracture velocity')
    }
  }
  return shards
}
