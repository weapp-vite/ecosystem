import type { XYZ } from '../3d/rotationTypes'
import type { ConvexBody3D, Vector } from '../studio/dynamics/geometry'
import type { SoftBodyOptions3D } from '../studio/particles'
import type { SoftPatch, Touch3D } from './response'
import type { SpatialMaterial, SpatialState } from './spatialBody'
import { add, cross, difference, dot, set } from '../3d/rigidMath'
import { createCapsule3D } from '../studio/dynamics/geometry'
import { softBody } from '../studio/particles/solids'
import { contact } from './response'
import { coefficient, xyz } from './spatialBody'

export type SpatialSoftSpec = SoftBodyOptions3D & SpatialMaterial & { radius: number }

// 同一局部单元模板在遍历时原位更新。质点之外检测完整四面体，避免小凸体从面中央穿过。
function simplex() {
  const vertices = [xyz(), xyz(), xyz(), xyz()]
  const edges = (
    [
      [0, 1],
      [0, 2],
      [0, 3],
      [1, 2],
      [1, 3],
      [2, 3],
    ] as const
  ).map(([a, b]) => ({ start: vertices[a]!, end: vertices[b]!, direction: xyz(), length: 0 }))
  const normals = vertices.map(xyz)
  const low = xyz()
  const high = xyz()
  const position = xyz()
  const body: ConvexBody3D = { position, vertices, edges, normals, radius: 0, bounds: [low, high] }
  const temp = xyz()
  let determinant = 0
  function update(points: XYZ[], indices: readonly number[]) {
    set(position, ...points[indices[0]!]!)
    low.fill(0)
    high.fill(0)
    for (let i = 1; i < 4; i++) {
      const v = vertices[i]!
      difference(v, points[indices[i]!]!, position)
      for (let k = 0; k < 3; k++) {
        low[k] = Math.min(low[k]!, v[k]!)
        high[k] = Math.max(high[k]!, v[k]!)
      }
    }
    for (const e of edges) {
      const v = e.direction
      difference(v, e.end, e.start)
      e.length = Math.sqrt(dot(v, v))
      if (!e.length) {
        return false
      }
      set(v, v[0] / e.length, v[1] / e.length, v[2] / e.length)
    }
    cross(temp, vertices[2]!, vertices[3]!)
    determinant = dot(temp, vertices[1]!)
    if (!determinant) {
      return false
    }
    for (let i = 0; i < 4; i++) {
      const n = normals[i]!
      if (!i) {
        cross(n, edges[3]!.direction, edges[4]!.direction)
      }
      else {
        cross(n, vertices[(i % 3) + 1]!, vertices[((i + 1) % 3) + 1]!)
      }
      const len = Math.sqrt(dot(n, n))
      if (!len) {
        return false
      }
      set(n, n[0] / len, n[1] / len, n[2] / len)
    }
    return true
  }
  function weights(hit: Touch3D, mesh: boolean, out: number[]) {
    difference(temp, hit.point, position)
    add(temp, hit.normal, -hit.depth * (mesh ? 1 : 0.5))
    const n = xyz()
    let sum = 0
    for (let i = 1; i <= 3; i++) {
      cross(n, vertices[(i % 3) + 1]!, vertices[((i + 1) % 3) + 1]!)
      out[i] = Math.max(0, Math.min(1, dot(temp, n) / determinant))
      sum += out[i]!
    }
    out[0] = Math.max(0, 1 - sum)
    if (sum > 1) {
      for (let i = 1; i < 4; i++) {
        out[i] = out[i]! / sum
      }
    }
  }
  return { body, update, weights }
}
export function softGroup(input: SpatialSoftSpec, gravity: Vector, dt: number) {
  const radius = input.radius
  const sphere = createCapsule3D(radius, 0)
  const cells = input.tetrahedra.map(c => [...c])
  const state = softBody({ ...input, gravity: input.gravity ?? gravity }, dt)
  const proxy = simplex()
  const bary = [0, 0, 0, 0]
  const { positions, velocities, weights } = state
  let nodes: readonly number[] = []
  function change(target: XYZ[], axis: Vector, amount: number) {
    for (let i = 0; i < nodes.length; i++) {
      const id = nodes[i]!
      if (weights[id]) {
        add(target[id]!, axis, amount * bary[i]!)
      }
    }
  }
  const patch: SoftPatch = {
    inverse: 0,
    velocity: xyz(),
    friction: coefficient(input.friction ?? 0.2),
    restitution: coefficient(input.restitution ?? 0, 1),
    apply(axis, amount) {
      change(velocities, axis, amount)
      add(patch.velocity, axis, amount * patch.inverse)
    },
    move(axis, amount) {
      change(positions, axis, amount)
    },
  }
  const single = [0]
  function visit(b: SpatialState, respond: (patch: SoftPatch, b: SpatialState, hit: Touch3D, cell: boolean) => void) {
    function solve(hit: Touch3D, cell: boolean) {
      patch.inverse = 0
      patch.velocity.fill(0)
      for (let j = 0; j < nodes.length; j++) {
        const w = bary[j]!
        const id = nodes[j]!
        if (weights[id]) {
          patch.inverse += w * w
          add(patch.velocity, velocities[id]!, w)
        }
      }
      if (!patch.inverse && !b.inverse) {
        return
      }
      respond(patch, b, hit, cell)
      if (state.limit) {
        for (const id of nodes) {
          if (weights[id]) {
            state.limit(id)
          }
        }
      }
    }
    for (let i = 0; i < positions.length; i++) {
      if (!weights[i] && !b.inverse) {
        continue
      }
      set(sphere.position, ...positions[i]!)
      const hit = contact(sphere, b)
      if (hit) {
        single[0] = i
        nodes = single
        bary[0] = 1
        solve(hit, false)
      }
    }
    for (const cell of cells) {
      if (!proxy.update(positions, cell)) {
        continue
      }
      const hit = contact(proxy.body, b)
      if (!hit) {
        continue
      }
      nodes = cell
      proxy.weights(hit, !!b.mesh, bary)
      solve(hit, true)
    }
  }
  return { state, visit }
}
