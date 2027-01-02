import type { PolygonBody2D } from '../studio/surfaces/polygon-body'
import { planarLength } from '../studio/surfaces/planar'

/**
 * 将凸多边形沿 Z 轴无限延伸，只修正粒子的 XY 分量。weight 为粒子逆质量，0 表示固定。
 * 未接触时返回 -1，否则返回施加的法向冲量（仅修正穿透时为 0）。
 */
export function resolveParticleContact(
  body: PolygonBody2D,
  position: [number, number, number],
  velocity: [number, number, number],
  weight: number,
  radius: number,
  restitution: number,
  friction: number,
): number {
  const { vertices, x, y } = body
  const px = position[0]
  const py = position[1]
  let winding = 0
  let inside = true
  let nearest2 = Infinity
  let nx = 0
  let ny = 0
  for (let i = 0; i < vertices.length; i++) {
    const a = vertices[i]!
    const b = vertices[(i + 1) % vertices.length]!
    const ex = b[0] - a[0]
    const ey = b[1] - a[1]
    const length2 = ex * ex + ey * ey
    if (!length2) {
      continue
    }
    // 质心在所有边的内侧，只需用第一条非零边确定绕序。
    winding ||= ex * (y - a[1]) > ey * (x - a[0]) ? 1 : -1
    const ax = px - a[0]
    const ay = py - a[1]
    const side = winding * (ey * ax - ex * ay)
    if (side > 0) {
      if (side * side > radius * radius * length2) {
        return -1
      }
      inside = false
    }
    const along = ax * ex + ay * ey
    if (along >= 0 && along <= length2) {
      // 投影落在边上（含端点）时直接用外法线，圆心恰在边界也有确定的脱离方向。
      const distance2 = side * side / length2
      if (distance2 < nearest2) {
        nearest2 = distance2
        nx = winding * ey
        ny = -winding * ex
      }
    }
    else {
      const dx = along < 0 ? ax : px - b[0]
      const dy = along < 0 ? ay : py - b[1]
      const distance2 = dx * dx + dy * dy
      if (distance2 < nearest2) {
        nearest2 = distance2
        nx = dx
        ny = dy
      }
    }
  }
  if (!inside && nearest2 > radius * radius) {
    return -1
  }
  const inverseMass = body.mass ? 1 / body.mass : 0
  const total = weight + inverseMass
  if (!total) {
    return 0
  }
  const length = planarLength(nx, ny)
  nx /= length
  ny /= length
  const distance = inside ? -Math.sqrt(nearest2) : Math.sqrt(nearest2)
  // 接触点在多边形表面，平移修正不改变它相对质心的力臂。
  const rx = px - x - distance * nx
  const ry = py - y - distance * ny
  const correction = (radius - distance) / total
  if (correction) {
    if (weight) {
      position[0] += nx * correction * weight
      position[1] += ny * correction * weight
    }
    if (inverseMass) {
      body.move(-nx * correction * inverseMass, -ny * correction * inverseMass)
    }
  }
  const vx = (weight ? velocity[0] : 0) - (inverseMass ? body.vx - body.angularVelocity * ry : 0)
  const vy = (weight ? velocity[1] : 0) - (inverseMass ? body.vy + body.angularVelocity * rx : 0)
  const speed = nx * vx + ny * vy
  if (speed >= 0) {
    return 0
  }
  const inertiaInv = inverseMass ? 1 / body.inertia : 0
  const rn = rx * ny - ry * nx
  const normal = -(1 + restitution) * speed / (total + inertiaInv * rn * rn)
  let tangent = 0
  if (friction) {
    // 法向冲量改变了刚体角速度，按更新后的切向相对速度求止滑冲量。
    const rt = rx * nx + ry * ny
    const slip = nx * vy - ny * vx + normal * inertiaInv * rn * rt
    const stop = -slip / (total + inertiaInv * rt * rt)
    tangent = Math.max(-friction * normal, Math.min(friction * normal, stop))
  }
  const jx = normal * nx - tangent * ny
  const jy = normal * ny + tangent * nx
  if (weight) {
    velocity[0] += weight * jx
    velocity[1] += weight * jy
  }
  if (inverseMass) {
    body.vx -= inverseMass * jx
    body.vy -= inverseMass * jy
    body.angularVelocity -= inertiaInv * (rx * jy - ry * jx)
  }
  return normal
}
