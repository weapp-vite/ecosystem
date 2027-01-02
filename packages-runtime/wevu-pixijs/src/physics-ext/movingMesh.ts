import type { XYZ } from '../3d/rotationTypes'
import type { ConvexBody3D, Vector } from '../studio/dynamics/geometry'
import { add, cross, difference, dot, set } from '../3d/rigidMath'
import { tolerance } from '../studio/dynamics/axes'
import { createTriangleMesh3D } from '../studio/surfaces/mesh'

function vector(): XYZ {
  return [0, 0, 0]
}

function inverse(out: XYZ, v: Vector, axes: readonly Vector[]) {
  set(out, dot(v, axes[0]!), dot(v, axes[1]!), dot(v, axes[2]!))
}

function rotate(out: XYZ, axes: readonly Vector[]) {
  const [x, y, z] = out
  set(out, 0, 0, 0)
  add(out, axes[0]!, x)
  add(out, axes[1]!, y)
  add(out, axes[2]!, z)
}

// 只复制一次拓扑，棱端点共享顶点；每次查询都从当前世界姿态反变换，不积累误差。
function createProxy(body: ConvexBody3D) {
  const points = new Map<Vector, XYZ>()
  const vertices = body.vertices.map((v) => {
    const p = vector()
    points.set(v, p)
    return p
  })
  const edges = body.edges.map(edge => ({
    start: points.get(edge.start)!,
    end: points.get(edge.end)!,
    length: edge.length,
    direction: vector(),
  }))
  const normals = body.normals.map(vector)
  const low = vector()
  const high = vector()
  const local: ConvexBody3D = { position: vector(), vertices, edges, normals, radius: body.radius, bounds: [low, high] }
  return (position: Vector, axes: readonly Vector[]) => {
    difference(local.position, body.position, position)
    inverse(local.position, local.position, axes)
    set(low, Infinity, Infinity, Infinity)
    set(high, -Infinity, -Infinity, -Infinity)
    for (let i = 0; i < vertices.length; i++) {
      const v = vertices[i]!
      inverse(v, body.vertices[i]!, axes)
      for (let j = 0; j < 3; j++) {
        low[j] = Math.min(low[j]!, v[j]! - local.radius)
        high[j] = Math.max(high[j]!, v[j]! + local.radius)
      }
    }
    for (let i = 0; i < edges.length; i++) {
      edges[i]!.length = body.edges[i]!.length
      inverse(edges[i]!.direction, body.edges[i]!.direction, axes)
    }
    for (let i = 0; i < normals.length; i++) {
      inverse(normals[i]!, body.normals[i]!, axes)
    }
    return local
  }
}

// 沿分离法线推出凸体后，三角形和凸体的交集就是真实的支撑特征。
// 在凸体相对坐标中逐面裁剪，避免把偏心接触或棱棱相交通通落在三角形中心。
export function createWitness() {
  let polygon = [vector(), vector(), vector()]
  let buffer: XYZ[] = []
  let count = 0
  const side = vector()
  const u = vector()
  const v = vector()

  function clip(axis: Vector, sign: number, limit: number) {
    let previous = polygon[count - 1]!
    let d = dot(previous, axis) * sign - limit
    let size = 0
    let nearest = previous
    let gap = d
    for (let i = 0; i < count; i++) {
      const current = polygon[i]!
      const e = dot(current, axis) * sign - limit
      if (e < gap) {
        nearest = current
        gap = e
      }
      if ((d < -tolerance && e > tolerance) || (d > tolerance && e < -tolerance)) {
        const cut = (buffer[size++] ??= vector())
        difference(cut, current, previous)
        const t = d / (d - e)
        set(cut, previous[0] + cut[0] * t, previous[1] + cut[1] * t, previous[2] + cut[2] * t)
      }
      if (e <= tolerance) {
        set((buffer[size++] ??= vector()), ...current)
      }
      previous = current
      d = e
    }
    // 擦边时分离轴允许微小间隙；若连续裁剪后仍有舍入间隙，保留离该平面最近的接触特征。
    if (!size) {
      set((buffer[size++] ??= vector()), ...nearest)
    }
    const tmp = polygon
    polygon = buffer
    buffer = tmp
    count = size
  }

  function slab(body: ConvexBody3D, axis: Vector) {
    let low = Infinity
    let high = -Infinity
    for (const v of body.vertices) {
      const s = dot(v, axis)
      low = Math.min(low, s)
      high = Math.max(high, s)
    }
    clip(axis, -1, -low)
    clip(axis, 1, high)
  }

  return (body: ConvexBody3D, normal: Vector, depth: number, a: Vector, b: Vector, c: Vector, moment?: { area: number, sum: XYZ }) => {
    const point = vector()
    if (body.radius && !body.edges[0]!.length) {
      // 相切时深度可能被截为零，按三角形的支撑面求带符号距离，使点仍在面上。
      set(point, ...body.position)
      let shift = depth - body.radius
      if (!depth) {
        difference(side, a, point)
        shift = dot(side, normal)
        difference(side, b, point)
        shift = Math.max(shift, dot(side, normal))
        difference(side, c, point)
        shift = Math.max(shift, dot(side, normal))
      }
      add(point, normal, shift)
      return point
    }
    count = 3
    difference(polygon[0]!, a, body.position)
    difference(polygon[1]!, b, body.position)
    difference(polygon[2]!, c, body.position)
    for (let i = 0; i < count; i++) {
      add(polygon[i]!, normal, body.radius - depth)
    }
    for (const n of body.normals) {
      slab(body, n)
    }
    if (body.radius) {
      // 胶囊已沿反法线扣除球半径，补齐轴向与另一个垂向约束即可裁到轴线段。
      const axis = body.edges[0]!.direction
      cross(side, axis, body.normals[0]!)
      slab(body, axis)
      slab(body, side)
    }
    if (moment && count > 2) {
      // 对合并到同一时刻的面片累计裁剪多边形的一阶矩。面积按双倍计，归一化时抵消。
      const origin = polygon[0]!
      for (let i = 2; i < count; i++) {
        const p = polygon[i - 1]!
        const q = polygon[i]!
        difference(u, p, origin)
        difference(v, q, origin)
        cross(side, u, v)
        const area = Math.abs(dot(side, normal))
        moment.area += area
        add(moment.sum, origin, area / 3)
        add(moment.sum, p, area / 3)
        add(moment.sum, q, area / 3)
      }
    }
    const weight = 1 / count
    for (let i = 0; i < count; i++) {
      add(point, polygon[i]!, weight)
    }
    add(point, normal, depth - body.radius)
    add(point, body.position, 1)
    return point
  }
}

/** 复用局部双面三角网格索引。axes 是局部到世界的正交基列，返回世界接触点和将凸体推出网格的法线。 */
export function createMovingMesh3D(positions: ArrayLike<number>, indices: ArrayLike<number>) {
  const mesh = createTriangleMesh3D(positions, indices)
  const vertices: Vector[] = []
  for (let i = 0; i < positions.length; i += 3) {
    vertices.push([positions[i]!, positions[i + 1]!, positions[i + 2]!])
  }
  const triangles = Array.from(indices)
  const proxies = new WeakMap<ConvexBody3D, (position: Vector, axes: readonly Vector[]) => ConvexBody3D>()
  const witness = createWitness()
  const travel = vector()
  function transform(body: ConvexBody3D, position: Vector, axes: readonly Vector[]) {
    let proxy = proxies.get(body)
    if (!proxy) {
      proxy = createProxy(body)
      proxies.set(body, proxy)
    }
    return proxy(position, axes)
  }
  return {
    vertices: vertices as readonly Vector[],
    indices: triangles as readonly number[],
    raycast: mesh.raycast,
    sweep(body: ConvexBody3D, delta: Vector, position: Vector, axes: readonly Vector[]) {
      const local = transform(body, position, axes)
      inverse(travel, delta, axes)
      const hit = mesh.sweep(local, travel, true)
      if (hit) {
        rotate(hit.normal, axes)
      }
      return hit
    },
    collide(body: ConvexBody3D, position: Vector, axes: readonly Vector[]) {
      const local = transform(body, position, axes)
      const hit = mesh.collide(local)
      if (!hit) {
        return null
      }
      const { normal, depth, triangle } = hit
      const i = triangle * 3
      const point = witness(local, normal, depth, vertices[triangles[i]!]!, vertices[triangles[i + 1]!]!, vertices[triangles[i + 2]!]!)
      rotate(point, axes)
      add(point, position, 1)
      rotate(normal, axes)
      return { normal, depth, point, triangle }
    },
  }
}
