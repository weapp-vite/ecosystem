import type { XYZ } from '../../3d/rotationTypes'
import type { ClothOptions3D } from '../particles/solids'
import type { CharacterNode3D } from './rig'
import { check, integer } from '../../3d/gltf'
import { add, difference, dot, set } from '../../3d/rigidMath'
import { createFixedStep } from '../../gameFixedStep'
import { cloth } from '../particles/solids'
import { buffers, checkIndex } from '../particles/step'

export interface GarmentOptions3D extends Omit<ClothOptions3D, 'pinned' | 'bounds' | 'restitution'> {
  /** 按创建时的世界位置换算骨骼局部锚点，随骨骼平移、旋转。 */
  anchors: readonly { particle: number, node: number }[]
  /** 两个节点间的身体胶囊，省略 to 时为球；半径以世界单位计。 */
  colliders: readonly { from: number, to?: number, radius: number }[]
  /** 每次 advance 后把非零接触反冲量交给角色控制器，数组下次调用时复用。 */
  onReaction?: (node: number, impulse: Readonly<XYZ>) => void
}

function matrix(nodes: readonly CharacterNode3D[], index: number) {
  check(integer(index) && nodes[index], 'garment bone')
  return nodes[index]!.worldMatrix
}

function endpoint(nodes: readonly CharacterNode3D[], index: number) {
  const m = matrix(nodes, index)
  const current: XYZ = [m[12]!, m[13]!, m[14]!]
  const previous: XYZ = [...current]
  return {
    index,
    current,
    previous,
    sample() {
      set(previous, ...current)
      set(current, m[12]!, m[13]!, m[14]!)
    },
  }
}

// 返回轴上投影的重心坐标，out 为从轴到粒心的向量。
function radial(out: XYZ, p: XYZ, a: XYZ, b: XYZ, axis: XYZ) {
  difference(axis, b, a)
  difference(out, p, a)
  const length2 = dot(axis, axis)
  const t = length2 ? Math.max(0, Math.min(1, dot(out, axis) / length2)) : 0
  add(out, axis, -t)
  return t
}

/**
 * 以 60 Hz 求解服装网格。锚点优先于接触；自由粒子与身体做相对运动扫掠，
 * 对高速旋转的胶囊按两端采样近似，不处理三角面或布料自碰撞。角色动画由外部驱动。
 */
export function createGarment3D({ nodes }: { nodes: readonly CharacterNode3D[] }, options: GarmentOptions3D) {
  const { anchors, colliders, onReaction } = options
  const pinned = new Set<number>()
  const bindings = anchors.map(({ particle, node }) => {
    checkIndex(particle, options.positions.length)
    check(!pinned.has(particle), 'duplicate anchor')
    pinned.add(particle)
    const m = matrix(nodes, node)
    const p = options.positions[particle]!
    const x = p[0] - m[12]!
    const y = p[1] - m[13]!
    const z = p[2] - m[14]!
    const local: XYZ = [0, 0, 0]
    for (let i = 0; i < 3; i++) {
      const j = i * 4
      const a = m[j]!
      const b = m[j + 1]!
      const c = m[j + 2]!
      const length2 = a * a + b * b + c * c
      check(length2 > 0, 'anchor scale')
      local[i] = (x * a + y * b + z * c) / length2
    }
    return { particle, m, local }
  })
  const bodies = colliders.map(({ from, to = from, radius }) => {
    check(Number.isFinite(radius) && radius > 0, 'body radius')
    return { a: endpoint(nodes, from), b: endpoint(nodes, to), radius }
  })
  const state = cloth({ ...options, pinned: [...pinned] }, 1 / 60)
  const { positions, velocities, weights } = state
  const previous = buffers(bodies.length ? positions.length : 0)
  const reactions = buffers(nodes.length)
  const axis: XYZ = [0, 0, 0]
  const normal: XYZ = [0, 0, 0]
  const offset: XYZ = [0, 0, 0]
  const delta: XYZ = [0, 0, 0]
  function follow() {
    for (const { particle, m, local } of bindings) {
      const p = positions[particle]!
      const v = velocities[particle]!
      for (let i = 0; i < 3; i++) {
        const next = m[12 + i]! + m[i]! * local[0] + m[4 + i]! * local[1] + m[8 + i]! * local[2]
        v[i] = (next - p[i]!) * 60
        p[i] = next
      }
    }
    for (const { a, b } of bodies) {
      a.sample()
      b.sample()
    }
  }
  function contact(i: number, { a, b, radius }: typeof bodies[number], sweep: boolean) {
    const p = positions[i]!
    const v = velocities[i]!
    const t = radial(offset, p, a.current, b.current, axis)
    const r2 = radius * radius
    const distance2 = dot(offset, offset)
    let crossing = false
    if (sweep) {
      radial(normal, previous[i]!, a.previous, b.previous, axis)
      difference(delta, offset, normal)
      const start = dot(normal, normal) - r2
      const speed2 = dot(delta, delta)
      const inward = -dot(normal, delta)
      const discriminant = inward * inward - speed2 * start
      if (start >= 0 && inward > 0 && discriminant > 0) {
        const entry = start / (inward + Math.sqrt(discriminant))
        if (entry <= 1) {
          add(normal, delta, entry)
          crossing = true
        }
      }
    }
    if (!crossing) {
      if (distance2 >= r2) {
        return false
      }
      set(normal, ...offset)
      if (!distance2) {
        // 粒子恰好落在轴上，取确定且与当前骨轴正交的法线。
        difference(axis, b.current, a.current)
        if (axis[0] || axis[1]) {
          set(normal, -axis[1], axis[0], 0)
        }
        else {
          set(normal, 1, 0, 0)
        }
      }
    }
    const length = Math.sqrt(dot(normal, normal))
    set(normal, normal[0] / length, normal[1] / length, normal[2] / length)
    add(p, normal, radius - dot(offset, normal))
    // 消除沿法线的相对入射速度，并按接触点的力臂将相反冲量分配到两个骨端。
    difference(delta, a.current, a.previous)
    let speed = (1 - t) * dot(delta, normal)
    difference(delta, b.current, b.previous)
    speed += t * dot(delta, normal)
    const impulse = speed * 60 - dot(v, normal)
    if (impulse > 0) {
      add(v, normal, impulse)
      add(reactions[a.index]!, normal, -(1 - t) * impulse)
      add(reactions[b.index]!, normal, -t * impulse)
    }
    return true
  }
  const clock = createFixedStep(() => {
    follow()
    for (let i = 0; i < previous.length; i++) {
      if (weights[i]) {
        set(previous[i]!, ...positions[i]!)
      }
    }
    state.step()
    for (let i = 0; i < previous.length; i++) {
      if (!weights[i]) {
        continue
      }
      for (let pass = 0; pass < 4; pass++) {
        let hit = false
        for (const body of bodies) {
          if (contact(i, body, pass === 0)) {
            hit = true
          }
        }
        if (!hit) {
          break
        }
      }
    }
  })
  return Object.assign(state.view, {
    /** 本次推进内每个骨骼收到的世界空间接触反冲量，粒子质量为 1。 */
    reactions: reactions as readonly Readonly<XYZ>[],
    advance(seconds: number) {
      for (const r of reactions) {
        r.fill(0)
      }
      const fraction = clock.advance(seconds)
      if (onReaction) {
        for (let i = 0; i < reactions.length; i++) {
          const r = reactions[i]!
          if (dot(r, r)) {
            onReaction(i, r)
          }
        }
      }
      return fraction
    },
    reset() {
      clock.reset()
      state.reset()
      follow()
      for (const { particle } of bindings) {
        velocities[particle]!.fill(0)
      }
      for (const r of reactions) {
        r.fill(0)
      }
    },
  })
}
