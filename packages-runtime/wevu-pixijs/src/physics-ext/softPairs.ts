import type { XYZ } from '../3d/rotationTypes'
import type { ParticleState } from '../studio/particles/step'
import { add, cross, difference, dot, set } from '../3d/rigidMath'
import { xyz } from './spatialBody'

interface Group {
  state: ParticleState
  radius: number
  friction: number
  restitution: number
  self: boolean
  edges: Set<number>
  faces: Face[]
  start: number
}
interface Face {
  ids: number[]
  opposite: number
}
interface Point {
  group: Group
  id: number
  index: number
  p: XYZ
  hit: number
}
type Visit = (self: boolean, impulse: number) => void

function key(i: number, j: number, count: number) {
  return Math.min(i, j) * count + Math.max(i, j)
}

// 单元可独立绕序。抵消内部共享面，保留对顶点来判别变形后的内外侧。
function topology(state: ParticleState, cells: readonly (readonly number[])[], self: boolean) {
  const edges = new Set<number>()
  const boundary = new Map<string, Face>()
  for (const cell of cells) {
    for (let i = 0; i < 4; i++) {
      const opposite = cell[i]!
      if (self) {
        for (let j = 0; j < i; j++) {
          edges.add(key(opposite, cell[j]!, state.positions.length))
        }
      }
      const ids = cell.filter((_, j) => j !== i).sort((a, b) => a - b)
      const name = ids.join(',')
      if (!boundary.delete(name)) {
        boundary.set(name, { ids, opposite })
      }
    }
  }
  return { edges, faces: [...boundary.values()] }
}

// 对每个查询盒选候选数最少的一轴，避免宽面占用大量细网格，也不依赖网格的朝向。
function broadPhase(points: Point[]) {
  const axes = [points.slice(), points.slice(), points.slice()]
  function sort() {
    axes.forEach((axis, k) => axis.sort((a, b) => a.p[k]! - b.p[k]! || a.index - b.index))
  }
  function bound(axis: Point[], k: number, value: number, upper: boolean) {
    let lo = 0
    let hi = axis.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      const x = axis[mid]!.p[k]!
      if (x < value || (upper && x === value)) {
        lo = mid + 1
      }
      else {
        hi = mid
      }
    }
    return lo
  }
  const low = xyz()
  const high = xyz()
  function query(a: XYZ, b: XYZ, c: XYZ, d: XYZ, margin: number, visit: (v: Point) => void) {
    let best = points
    let start = 0
    let end = points.length
    for (let k = 0; k < 3; k++) {
      const axis = axes[k]!
      low[k] = Math.min(a[k]!, b[k]!, c[k]!, d[k]!) - margin
      high[k] = Math.max(a[k]!, b[k]!, c[k]!, d[k]!) + margin
      const lo = bound(axis, k, low[k]!, false)
      const hi = bound(axis, k, high[k]!, true)
      if (hi - lo < end - start) {
        start = lo
        end = hi
        best = axis
      }
    }
    for (let i = start; i < end; i++) {
      const v = best[i]!
      const [x, y, z] = v.p
      if (x >= low[0] && x <= high[0] && y >= low[1] && y <= high[1] && z >= low[2] && z <= high[2]) {
        visit(v)
      }
    }
  }
  return { sort, query }
}

interface Contact {
  point: number
  start: number
  ids: number[]
  bary: XYZ
  normal: XYZ
  distance: number
}

// 位置和速度使用同一接触雅可比。投影后重算当前间距，避免相邻接触重复推出。
function respond(points: Point[], hit: Contact, delta: XYZ, speed: XYZ, visit: Visit) {
  const { start, ids, bary, normal } = hit
  const a = points[hit.point]!
  const b = points[start]!.group
  const state = a.group.state
  let inverse = state.weights[a.id]!
  set(delta, ...a.p)
  set(speed, ...state.velocities[a.id]!)
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i]!
    const w = bary[i]!
    inverse += w * w * b.state.weights[id]!
    add(delta, b.state.positions[id]!, -w)
    add(speed, b.state.velocities[id]!, -w)
  }
  const depth = a.group.radius + b.radius - dot(delta, normal)
  const closing = dot(speed, normal)
  if (!inverse || depth < 0 || (!depth && closing >= 0)) {
    return
  }
  let impulse = 0
  delta.fill(0)
  if (closing < 0) {
    impulse = -closing * (1 + Math.min(a.group.restitution, b.restitution)) / inverse
    add(delta, normal, impulse)
    if (a.group.friction && b.friction) {
      add(speed, normal, -closing)
      const slip = Math.sqrt(dot(speed, speed))
      if (slip) {
        const drag = Math.min(1 / inverse, impulse * Math.sqrt(a.group.friction * b.friction) / slip)
        add(delta, speed, -drag)
      }
    }
  }
  for (let i = -1; i < ids.length; i++) {
    const target = i < 0 ? state : b.state
    const id = i < 0 ? a.id : ids[i]!
    const w = target.weights[id]! * (i < 0 ? 1 : -bary[i]!)
    if (w) {
      add(target.positions[id]!, normal, w * depth / inverse)
      add(target.velocities[id]!, delta, w)
      target.limit?.(id)
    }
  }
  visit(a.group === b, impulse)
}

function contacts(points: Point[]) {
  const phase = broadPhase(points)
  const pool: Contact[] = []
  const paired = new Set<number>()
  const ab = xyz()
  const ac = xyz()
  const ad = xyz()
  const ap = xyz()
  const n = xyz()
  const temp = xyz()
  const bary = xyz()
  let count = 0
  let maxRadius = 0
  for (const v of points) {
    maxRadius = Math.max(maxRadius, v.group.radius)
  }
  function next() {
    if (count === pool.length) {
      pool.push({ point: 0, start: 0, ids: [], bary: xyz(), normal: xyz(), distance: 0 })
    }
    return pool[count++]!
  }
  function adjacent(v: Point, i: number) {
    return v.id === i || v.group.edges.has(key(v.id, i, v.group.state.positions.length))
  }
  function vertices(a: Point, b: Point, inter: boolean) {
    if (a.index >= b.index || (a.group === b.group ? !a.group.self || adjacent(a, b.id) : !inter)) {
      return
    }
    difference(ap, a.p, b.p)
    const r = a.group.radius + b.group.radius
    const d2 = dot(ap, ap)
    if (d2 > r * r) {
      return
    }
    paired.add(key(a.index, b.index, points.length))
    const hit = next()
    hit.point = a.index
    hit.start = b.group.start
    hit.ids[0] = b.id
    hit.ids.length = 1
    hit.bary[0] = 1
    hit.distance = Math.sqrt(d2)
    if (hit.distance) {
      set(hit.normal, ap[0] / hit.distance, ap[1] / hit.distance, ap[2] / hit.distance)
    }
    else {
      difference(hit.normal, b.group.state.velocities[b.id]!, a.group.state.velocities[a.id]!)
      const len = Math.sqrt(dot(hit.normal, hit.normal))
      if (len) {
        set(hit.normal, hit.normal[0] / len, hit.normal[1] / len, hit.normal[2] / len)
      }
      else {
        set(hit.normal, 1, 0, 0)
      }
    }
  }
  // 计算投影的重心坐标；越过棱时改用最近线段上的插值。
  function project(q: XYZ, area2: number) {
    cross(temp, q, ac)
    const u = dot(temp, n) / area2
    cross(temp, ab, q)
    const v = dot(temp, n) / area2
    set(bary, 1 - u - v, u, v)
  }
  function surface(group: Group, face: Face, first: number, inter: boolean) {
    const { ids, opposite } = face
    const positions = group.state.positions
    const a = positions[ids[0]!]!
    const b = positions[ids[1]!]!
    const c = positions[ids[2]!]!
    const d = positions[opposite]!
    difference(ab, b, a)
    difference(ac, c, a)
    difference(ad, d, a)
    cross(n, ab, ac)
    const volume = dot(n, ad)
    if (!volume) {
      return
    }
    const area2 = dot(n, n)
    phase.query(a, b, c, d, maxRadius + group.radius, (v) => {
      if ((v.group === group ? !group.self : !inter) || paired.has(key(v.index, group.start + opposite, points.length))) {
        return
      }
      for (const id of ids) {
        if ((v.group === group && adjacent(v, id)) || paired.has(key(v.index, group.start + id, points.length))) {
          return
        }
      }
      difference(ap, v.p, a)
      const height = dot(ap, n) / volume
      // 面背后仅接受位于本单元内的点，不能跨过侧面把外部粒子吸入。
      if (height > 0) {
        add(ap, ad, -height)
        project(ap, area2)
        if (bary[0] < height || bary[1] < 0 || bary[2] < 0) {
          return
        }
        difference(ap, v.p, a)
      }
      project(ap, area2)
      const edge = bary[0] < 0 || bary[1] < 0 || bary[2] < 0
      if (edge) {
        let best = Infinity
        for (let i = 0; i < 3; i++) {
          const j = (i + 1) % 3
          const origin = positions[ids[i]!]!
          difference(temp, positions[ids[j]!]!, origin)
          difference(ap, v.p, origin)
          const t = Math.max(0, Math.min(1, dot(ap, temp) / dot(temp, temp)))
          add(ap, temp, -t)
          const d2 = dot(ap, ap)
          if (d2 < best) {
            best = d2
            bary.fill(0)
            bary[i] = 1 - t
            bary[j] = t
          }
        }
      }
      difference(ap, v.p, a)
      add(ap, ab, -bary[1])
      add(ap, ac, -bary[2])
      const distance = Math.sqrt(dot(ap, ap))
      if ((height <= 0 && distance > group.radius + v.group.radius) || (v.hit >= first && Math.abs(pool[v.hit]!.distance) <= distance)) {
        return
      }
      // 共棱、共顶点处每个质点对同一目标组只保留最近的一个表面接触。
      const hit = v.hit < first ? next() : pool[v.hit]!
      if (v.hit < first) {
        v.hit = count - 1
      }
      hit.point = v.index
      hit.start = group.start
      set(hit.bary, ...bary)
      for (let i = 0; i < 3; i++) {
        hit.ids[i] = ids[i]!
      }
      hit.distance = height > 0 ? -distance : distance
      if (edge && distance) {
        set(hit.normal, ap[0] / hit.distance, ap[1] / hit.distance, ap[2] / hit.distance)
      }
      else {
        const scale = -Math.sign(volume) / Math.sqrt(area2)
        set(hit.normal, n[0] * scale, n[1] * scale, n[2] * scale)
      }
    })
  }
  return (groups: Map<ParticleState, Group>, inter: boolean, visit: Visit) => {
    count = 0
    paired.clear()
    phase.sort()
    for (const v of points) {
      v.hit = -1
      if (v.group.self || inter) {
        phase.query(v.p, v.p, v.p, v.p, v.group.radius + maxRadius, other => vertices(v, other, inter))
      }
    }
    for (const group of groups.values()) {
      if (group.self || inter) {
        const first = count
        for (const face of group.faces) {
          surface(group, face, first, inter)
        }
      }
    }
    for (let i = 0; i < count; i++) {
      respond(points, pool[i]!, ap, temp, visit)
    }
  }
}

/** 软体自碰撞和组间接触；拓扑增删时才重建索引，求解轮次间复用候选缓冲。 */
export function createSoftPairs() {
  const groups = new Map<ParticleState, Group>()
  let solvePairs: ((groups: Map<ParticleState, Group>, inter: boolean, visit: Visit) => void) | undefined
  return {
    attach(state: ParticleState, cells: readonly (readonly number[])[], radius: number, friction: number, restitution: number, self: boolean) {
      groups.set(state, { state, radius, friction, restitution, self, start: 0, ...topology(state, cells, self) })
      solvePairs = undefined
    },
    detach(state: ParticleState) {
      groups.delete(state)
      solvePairs = undefined
    },
    clear() {
      groups.clear()
      solvePairs = undefined
    },
    solve(inter: boolean, visit: Visit) {
      inter &&= groups.size > 1
      if (!inter) {
        let enabled = false
        for (const group of groups.values()) {
          if (group.self) {
            enabled = true
            break
          }
        }
        if (!enabled) {
          return
        }
      }
      if (!solvePairs) {
        const points: Point[] = []
        for (const group of groups.values()) {
          group.start = points.length
          group.state.positions.forEach((p, id) => points.push({ p, group, id, index: points.length, hit: -1 }))
        }
        solvePairs = contacts(points)
      }
      solvePairs(groups, inter, visit)
    },
  }
}
