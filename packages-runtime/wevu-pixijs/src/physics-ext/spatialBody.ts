import type { XYZ } from '../3d/rotationTypes'
import type { ConvexBody3D, Vector } from '../studio/dynamics/geometry'
import { add, cross, dot, set } from '../3d/rigidMath'
import { checkVector, createConvexHull3D, rotate } from '../studio/dynamics/geometry'
import { rotationAxis } from '../studio/surfaces/planar'
import { createMovingMesh3D } from './movingMesh'
import { solidHull } from './solid'

export interface SpatialMaterial {
  restitution?: number
  friction?: number
}
export interface SpatialMotion extends SpatialMaterial {
  /** 世界质心；不传时凸包保留输入点云的原质心，网格以本地原点为支点。 */
  position?: Vector
  rotation?: Vector
  velocity?: Vector
  angularVelocity?: Vector
}
export interface SolidSpec3D extends SpatialMotion {
  points: readonly Vector[]
  mass?: number
  breakImpulse?: number
  separationSpeed?: number
}
export interface MeshSpec3D extends SpatialMotion {
  positions: ArrayLike<number>
  indices: ArrayLike<number>
  /** 默认运动学网格（不受力）。给定正质量时必须同时指定本地质心主轴惯量，顶点须以质心为原点。 */
  mass?: number
  inertia?: Vector
}
export interface SpatialBody3D {
  readonly kind: 'hull' | 'mesh' | 'fragment'
  readonly position: Vector
  readonly velocity: Vector
  readonly angularVelocity: Vector
  readonly angularMomentum: Vector
  readonly axes: readonly Vector[]
  readonly mass: number
  readonly volume: number
  /** 世界空间顶点，随运动原位更新。 */
  readonly vertices: readonly Vector[]
  readonly indices: readonly number[]
}
export type Axes = [XYZ, XYZ, XYZ]
export type Solid = ReturnType<typeof solidHull>
export type Surface = ReturnType<typeof createMovingMesh3D>
export interface SpatialState extends SpatialBody3D {
  position: XYZ
  velocity: XYZ
  angularVelocity: XYZ
  angularMomentum: XYZ
  vertices: XYZ[]
  axes: Axes
  inverse: number
  inertia: XYZ[]
  inverseInertia: XYZ[]
  friction: number
  restitution: number
  threshold: number
  speed: number
  parent?: SpatialState
  expires: number
  solid?: Solid
  mesh?: Surface
  previousPose?: { center: XYZ, frame: Axes }
  shape?: ConvexBody3D
  radius: number
  local: readonly Vector[]
  normals: XYZ[]
  refNormals: readonly Vector[]
  edges: XYZ[]
  refEdges: readonly Vector[]
}
export const zero: Vector = [0, 0, 0]
export function xyz(): XYZ {
  return [0, 0, 0]
}
export function axes(): Axes {
  return [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ]
}
export function copy(v: Vector): XYZ {
  checkVector(v)
  return [v[0], v[1], v[2]]
}
export function toWorld(out: XYZ, frame: Axes, v: Vector) {
  const [x, y, z] = v
  set(out, 0, 0, 0)
  add(out, frame[0], x)
  add(out, frame[1], y)
  add(out, frame[2], z)
}
export function tensor(frame: Axes, rows: XYZ[], v: Vector, out: XYZ) {
  set(out, dot(frame[0], v), dot(frame[1], v), dot(frame[2], v))
  set(out, dot(rows[0]!, out), dot(rows[1]!, out), dot(rows[2]!, out))
  toWorld(out, frame, out)
}
export function syncVelocity(b: SpatialState) {
  if (b.inverse) {
    tensor(b.axes, b.inverseInertia, b.angularMomentum, b.angularVelocity)
  }
}
export function spin(b: SpatialState) {
  tensor(b.axes, b.inertia, b.angularVelocity, b.angularMomentum)
}
function unit(v: XYZ) {
  const d = Math.sqrt(dot(v, v))
  set(v, v[0] / d, v[1] / d, v[2] / d)
}
export function turner() {
  const axis = xyz()
  const tmp = xyz()
  const omega = xyz()
  const pair: [number, number] = [0, 0]
  const mid = axes()
  function turn(frame: Axes, next: Axes, w: XYZ, dt: number) {
    const speed = Math.sqrt(dot(w, w))
    if (!speed) {
      for (let i = 0; i < 3; i++) {
        set(next[i]!, ...frame[i]!)
      }
      return
    }
    set(axis, w[0] / speed, w[1] / speed, w[2] / speed)
    rotationAxis(speed * dt, pair)
    const [c, s] = pair
    for (let i = 0; i < 2; i++) {
      const v = frame[i]!
      const out = next[i]!
      const p = dot(axis, v) * (1 - c)
      cross(tmp, axis, v)
      set(out, c * v[0], c * v[1], c * v[2])
      add(out, tmp, s)
      add(out, axis, p)
    }
    unit(next[0])
    cross(next[2], next[0], next[1])
    unit(next[2])
    cross(next[1], next[2], next[0])
  }
  return (b: SpatialState, dt: number, sweeping = false) => {
    const w = b.angularVelocity
    if (!dot(w, w)) {
      return
    }
    if (b.inverse && !sweeping) {
      turn(b.axes, mid, w, dt / 2)
      tensor(mid, b.inverseInertia, b.angularMomentum, omega)
    }
    turn(b.axes, b.axes, b.inverse && !sweeping ? omega : w, dt)
    syncVelocity(b)
  }
}
export function syncShape(b: SpatialState) {
  const hull = b.shape
  if (hull) {
    const [low, high] = hull.bounds as [XYZ, XYZ]
    low.fill(Infinity)
    high.fill(-Infinity)
    for (let i = 0; i < b.normals.length; i++) {
      toWorld(b.normals[i]!, b.axes, b.refNormals[i]!)
    }
    for (let i = 0; i < b.edges.length; i++) {
      toWorld(b.edges[i]!, b.axes, b.refEdges[i]!)
    }
  }
  for (let i = 0; i < b.local.length; i++) {
    const v = b.vertices[i]!
    toWorld(v, b.axes, b.local[i]!)
    if (hull) {
      const p = hull.vertices[i]! as XYZ
      set(p, ...v)
      const [low, high] = hull.bounds as [XYZ, XYZ]
      for (let k = 0; k < 3; k++) {
        low[k] = Math.min(low[k]!, v[k]!)
        high[k] = Math.max(high[k]!, v[k]!)
      }
    }
    add(v, b.position, 1)
  }
}
export function translateBody(b: SpatialState, n: Vector, d: number) {
  if (!d) {
    return
  }
  add(b.position, n, d)
  for (const p of b.vertices) {
    add(p, n, d)
  }
}
export function coefficient(v: number, limit = Infinity) {
  if (!Number.isFinite(v) || v < 0 || v > limit) {
    throw new RangeError('Invalid spatial material')
  }
  return v
}
export function spatialBody(spec: SolidSpec3D | MeshSpec3D, parent?: SpatialState): SpatialState {
  const isHull = 'points' in spec
  const mass = coefficient(spec.mass ?? (isHull ? 1 : 0))
  if (mass && !Number.isFinite(1 / mass)) {
    throw new RangeError('Invalid mass')
  }
  const axes0 = axes()
  rotate(axes0, spec)
  const velocity = copy(spec.velocity ?? zero)
  const angularVelocity = copy(spec.angularVelocity ?? zero)
  const friction = coefficient(spec.friction ?? 0.2)
  const restitution = coefficient(spec.restitution ?? 0, 1)
  if (isHull && !mass && (dot(velocity, velocity) || dot(angularVelocity, angularVelocity) || spec.breakImpulse !== undefined)) {
    throw new RangeError('Fixed hull cannot move or fracture')
  }
  const solid = isHull ? solidHull(spec.points, mass) : undefined
  const mesh = isHull ? undefined : createMovingMesh3D(spec.positions, spec.indices)
  const local = solid?.vertices ?? mesh!.vertices
  const position = copy(spec.position ?? solid?.center ?? zero)
  const inertia = solid?.inertia ?? [xyz(), xyz(), xyz()]
  const inverseInertia = solid?.inverseInertia ?? [xyz(), xyz(), xyz()]
  if (!isHull && mass) {
    if (!spec.inertia) {
      throw new RangeError('Dynamic mesh requires principal inertia')
    }
    checkVector(spec.inertia)
    for (let i = 0; i < 3; i++) {
      const value = spec.inertia[i]!
      if (!(value > 0 && Number.isFinite(1 / value))) {
        throw new RangeError('Invalid principal inertia')
      }
      inertia[i]![i] = value
      inverseInertia[i]![i] = 1 / value
    }
  }
  const threshold = isHull && spec.breakImpulse !== undefined ? coefficient(spec.breakImpulse) : Infinity
  if (!threshold) {
    throw new RangeError('Expected positive fracture threshold')
  }
  const vertices = local.map(xyz)
  const normals: XYZ[] = []
  const edges: XYZ[] = []
  const b: SpatialState = {
    kind: parent ? 'fragment' : solid ? 'hull' : 'mesh',
    mass,
    volume: solid?.volume ?? 0,
    position,
    velocity,
    angularVelocity,
    axes: axes0,
    angularMomentum: xyz(),
    inverse: mass ? 1 / mass : 0,
    local,
    vertices,
    indices: solid?.indices ?? mesh!.indices,
    solid,
    mesh,
    previousPose: mesh ? { center: xyz(), frame: axes() } : undefined,
    friction,
    restitution,
    threshold,
    speed: isHull ? coefficient(spec.separationSpeed ?? 0) : 0,
    parent,
    expires: Infinity,
    inertia,
    inverseInertia,
    radius: Math.sqrt(local.reduce((max, v) => Math.max(max, dot(v, v)), 0)),
    edges,
    normals,
    refEdges: [],
    refNormals: [],
  }
  if (solid) {
    const hull = createConvexHull3D(local)
    const offsets = local.map(xyz)
    const indices = new Map(hull.vertices.map(v => [v, local.findIndex(u => u[0] === v[0] && u[1] === v[1] && u[2] === v[2])]))
    b.refEdges = hull.edges.map(e => e.direction)
    b.refNormals = hull.normals
    for (let i = 0; i < hull.normals.length; i++) {
      normals.push(xyz())
    }
    b.shape = {
      position,
      vertices: offsets,
      edges: hull.edges.map((e) => {
        const direction = xyz()
        edges.push(direction)
        return { start: offsets[indices.get(e.start)!]!, end: offsets[indices.get(e.end)!]!, length: e.length, direction }
      }),
      normals,
      radius: 0,
      bounds: [xyz(), xyz()],
    }
  }
  spin(b)
  syncShape(b)
  return b
}
