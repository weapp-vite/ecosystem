import type { XYZ } from '../../3d/rotationTypes'
import type { GltfCharacter3D } from '../character'
import type { RootMotion3D } from './rigid'
import { check, integer } from '../../3d/gltf'
import { transform } from '../../3d/gltfScene'
import { compose, mixRotation, rigid } from './rigid'

type Rig = Pick<GltfCharacter3D, 'root' | 'nodes'>

export interface BodyGoal3D {
  node: number
  /** 世界坐标。根目标直接平移骨架；省略则保持采样的根位置。 */
  target: Readonly<XYZ>
  /** 各末端在共享关节上的相对权重，默认 1。 */
  weight?: number
}

export interface BodyIKOptions3D {
  /** 节点相对局部绑定旋转的最大夹角，0 锁定，π 不限制。 */
  limits?: { readonly [node: number]: number }
  /** 最多迭代次数，1 到 128，默认 32。 */
  iterations?: number
  /** 末端世界空间距离误差，默认 0.0001。 */
  tolerance?: number
}

function copy(out: number[], from: readonly number[]) {
  for (let i = 0; i < from.length; i++) {
    out[i] = from[i]!
  }
}

// glTF 的下标不一定是拓扑序。内部用双精度刚体变换，完成后才写回列主序矩阵。
function hierarchy({ root, nodes }: Rig) {
  const world = nodes.map(() => rigid())
  const children = nodes.map((): number[] => [])
  const order: number[] = []
  const identity = rigid()
  for (const [i, { parent }] of nodes.entries()) {
    if (parent === null) {
      order.push(i)
    }
    else {
      check(integer(parent) && nodes[parent], 'bone parent')
      children[parent]!.push(i)
    }
  }
  for (let i = 0; i < order.length; i++) {
    for (const child of children[order[i]!]!) {
      order.push(child)
    }
  }
  check(integer(root) && nodes[root] && order.length === nodes.length, 'bone hierarchy')
  function parent(i: number) {
    const index = nodes[i]!.parent
    return index === null ? identity : world[index]!
  }
  function update(validate = true) {
    for (const i of order) {
      const node = nodes[i]!
      if (validate) {
        check(!node.matrix && node.scale[0] === 1 && node.scale[1] === 1 && node.scale[2] === 1, 'rigid bone')
      }
      compose(world[i]!, parent(i), node)
    }
  }
  update()
  return { nodes, world, order, parent, update }
}

function pose(rig: Rig) {
  const nodes = rig.nodes.map(n => ({ ...n, translation: n.translation.slice(), rotation: n.rotation.slice(), worldMatrix: new Float32Array(16) }))
  const tree = hierarchy({ root: rig.root, nodes })
  function publish() {
    for (const i of tree.order) {
      transform(tree.world[i]!, nodes[i]!.worldMatrix)
    }
    return nodes
  }
  publish()
  return { ...tree, publish }
}

interface Tip {
  goal: BodyGoal3D
  position: RootMotion3D
  lever: RootMotion3D
  aim: RootMotion3D
}

function dot(a: number[], b: number[]) {
  return a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!
}

// 单一末端且上游关节可自由对准时，先用余弦定理求弯曲角，避免伸直或反向时停在奇点。
function bend(tip: Tip, pivot: RootMotion3D, upstream: RootMotion3D, delta: RootMotion3D, shared: boolean) {
  const { lever, position, aim, goal } = tip
  compose(lever, pivot, position, true)
  compose(aim, pivot, upstream, true)
  const a = lever.translation
  const b = aim.translation
  const aa = dot(a, a)
  const bb = dot(b, b)
  const length = Math.sqrt(aa * bb)
  if (!length) {
    return false
  }
  const t = goal.target
  const p = upstream.translation
  const distance = Math.hypot(t[0] - p[0]!, t[1] - p[1]!, t[2] - p[2]!)
  // 共享上游关节只在首轮为完全伸展的分支预对齐，避免逐轮逼近伸直姿态。
  if (shared && distance < Math.sqrt(aa) + Math.sqrt(bb)) {
    return false
  }
  const desired = Math.acos(Math.max(-1, Math.min(1, (distance * distance - aa - bb) / (2 * length))))
  const current = Math.acos(Math.max(-1, Math.min(1, -dot(a, b) / length)))
  const half = (desired - current) / 2
  let x = a[1]! * b[2]! - a[2]! * b[1]!
  let y = a[2]! * b[0]! - a[0]! * b[2]!
  let z = a[0]! * b[1]! - a[1]! * b[0]!
  if (Math.hypot(x, y, z) < length * 1e-10) {
    x = -b[1]!
    y = b[0]!
    z = 0
    if (!x && !y) {
      x = b[2]!
    }
  }
  const scale = Math.sin(half) / Math.hypot(x, y, z)
  const q = delta.rotation
  q[0] = x * scale
  q[1] = y * scale
  q[2] = z * scale
  q[3] = Math.cos(half)
  return true
}

// 在关节局部系合并所有下游目标的力矩，再沿合力矩轴最小化加权平方误差。
function turn(tips: Tip[], pivot: RootMotion3D, delta: RootMotion3D, seed: boolean) {
  let x = 0
  let y = 0
  let z = 0
  let cosine = 0
  for (const { position, goal, lever, aim } of tips) {
    compose(lever, pivot, position, true)
    copy(aim.translation, goal.target)
    compose(aim, pivot, aim, true)
    const a = lever.translation
    const b = aim.translation
    const w = goal.weight ?? 1
    x += w * (a[1]! * b[2]! - a[2]! * b[1]!)
    y += w * (a[2]! * b[0]! - a[0]! * b[2]!)
    z += w * (a[0]! * b[1]! - a[1]! * b[0]!)
    cosine += w * dot(a, b)
  }
  const q = delta.rotation
  let sine = Math.hypot(x, y, z)
  let half: number
  if (sine < 1e-12) {
    // 完全伸直且目标在线段内时梯度为零。首轮给肘/膝一个确定的弯曲平面。
    const { lever, aim } = tips[0]!
    const a = lever.translation
    if (cosine >= 0 && (!seed || tips.length !== 1 || dot(a, a) <= dot(aim.translation, aim.translation))) {
      return false
    }
    x = -a[1]!
    y = a[0]!
    z = 0
    if (!x && !y) {
      x = a[2]!
    }
    sine = Math.hypot(x, y)
    if (!sine) {
      return false
    }
    half = cosine < 0 ? (seed ? Math.PI / 4 : Math.PI / 2) : Math.PI / 6
  }
  else {
    q[0] = x / sine
    q[1] = y / sine
    q[2] = z / sine
    for (const { lever, aim, goal } of tips) {
      cosine -= (goal.weight ?? 1) * dot(q, lever.translation) * dot(q, aim.translation)
    }
    half = Math.atan2(sine, cosine) / 2
  }
  const scale = Math.sin(half) / sine
  q[0] = x * scale
  q[1] = y * scale
  q[2] = z * scale
  q[3] = Math.cos(half)
  return true
}

/** 在绑定姿态创建。solve 每次读取当前采样旋转，保留绑定骨长，独立复用输出节点。支持单位缩放的 TRS 骨架。 */
export function createFullBodyIK3D(rig: Rig, { limits = {}, iterations = 32, tolerance = 0.0001 }: BodyIKOptions3D = {}) {
  const { root } = rig
  const { nodes, world, order, parent, update, publish } = pose(rig)
  check(integer(iterations) && iterations > 0 && iterations <= 128 && Number.isFinite(tolerance) && tolerance >= 0, 'IK settings')
  const rest = nodes.map(n => n.rotation.slice())
  const max = nodes.map(() => Math.PI)
  for (const [key, angle] of Object.entries(limits)) {
    const i = Number(key)
    check(integer(i) && nodes[i] && angle >= 0 && angle <= Math.PI, 'joint limit')
    max[i] = angle
  }
  const influences = nodes.map((): Tip[] => [])
  const tips: Tip[] = []
  const scratch = rigid()
  const delta = rigid()
  function constrain(i: number) {
    if (max[i] === Math.PI) {
      return
    }
    const base = rest[i]!
    const q = nodes[i]!.rotation
    const angle = 2 * Math.acos(Math.min(1, Math.abs(dot(q, base) + q[3]! * base[3]!)))
    if (angle > max[i]!) {
      copy(scratch.rotation, q)
      copy(q, base)
      mixRotation(q, scratch.rotation, base, max[i]! / angle, false)
    }
  }
  function solve(goals: readonly BodyGoal3D[]) {
    for (const i of order) {
      influences[i]!.length = 0
      copy(nodes[i]!.rotation, rig.nodes[i]!.rotation)
      constrain(i)
    }
    // 运动根可以在场景父节点下面；外层的采样位移也要保留。
    let ancestor: number | null = root
    while (ancestor !== null) {
      copy(nodes[ancestor]!.translation, rig.nodes[ancestor]!.translation)
      ancestor = nodes[ancestor]!.parent
    }
    update()
    let count = 0
    let moved = false
    for (const goal of goals) {
      const { node, target, weight = 1 } = goal
      check(integer(node) && nodes[node] && target.length === 3 && target.every(Number.isFinite) && Number.isFinite(weight) && weight > 0, 'IK goal')
      if (node === root) {
        check(!moved, 'duplicate root')
        copy(scratch.translation, target)
        compose(scratch, parent(root), scratch, true)
        copy(nodes[root]!.translation, scratch.translation)
        moved = true
        continue
      }
      const tip = tips[count] ??= { goal, position: rigid(), lever: rigid(), aim: rigid() }
      tip.goal = goal
      count++
      let i = nodes[node]!.parent
      while (i !== root) {
        check(i !== null, 'IK subtree')
        influences[i]!.push(tip)
        i = nodes[i]!.parent
      }
      influences[root]!.push(tip)
    }
    if (moved) {
      update(false)
    }
    for (let pass = 0; pass < iterations; pass++) {
      let error = 0
      for (let i = 0; i < count; i++) {
        const { goal, position } = tips[i]!
        const p = world[goal.node]!.translation
        const t = goal.target
        copy(position.translation, p)
        error = Math.max(error, Math.hypot(p[0]! - t[0], p[1]! - t[1], p[2]! - t[2]))
      }
      if (error <= tolerance) {
        break
      }
      // 从末端向根扫一轮。已转过的子树只需更新末端，祖先的世界变换仍有效。
      let changed = false
      for (let j = order.length - 1; j >= 0; j--) {
        const i = order[j]!
        const affected = influences[i]!
        if (!affected.length || !max[i]) {
          continue
        }
        const node = nodes[i]!
        const up = node.parent
        const shared = up !== null && influences[up]!.length > 1
        const bent = affected.length === 1 && up !== null && i !== root && max[up] === Math.PI && (!shared || !pass)
          && bend(affected[0]!, world[i]!, world[up]!, delta, shared)
        if (!bent && !turn(affected, world[i]!, delta, !pass && i !== root)) {
          continue
        }
        if (delta.rotation[3] === 1) {
          continue
        }
        compose(node, node, delta)
        constrain(i)
        changed = true
        compose(world[i]!, parent(i), node)
        for (const tip of affected) {
          compose(tip.position, world[i]!, tip.lever)
        }
      }
      if (!changed) {
        break
      }
      update(false)
    }
    return publish()
  }
  return { root, nodes, solve }
}

/**
 * 在两个角色的绑定姿态创建。映射项为 [源节点, 目标节点]，须包含根对。
 * 按根绑定朝向对齐世界旋转增量；目标骨长与未映射局部姿态不变。
 * 根位移默认按已映射骨长总和之比缩放，可显式指定比例（0 为原地）。
 */
export function createRetarget3D(source: Rig, target: Rig, pairs: readonly (readonly [number, number])[], rootScale?: number) {
  const input = hierarchy(source)
  const output = pose(target)
  const { nodes, world, parent, order, publish } = output
  const { root } = target
  const from = input.world[source.root]!
  const to = world[root]!
  const origin = rigid()
  const alignment = rigid()
  const temp = rigid()
  compose(temp, from, origin, true)
  compose(alignment, to, temp)
  const map = new Map<number, { index: number, offset: RootMotion3D }>()
  let a = 0
  let b = 0
  for (const [index, i] of pairs) {
    check(integer(index) && input.nodes[index] && integer(i) && nodes[i] && !map.has(i), 'retarget pair')
    const offset = rigid()
    compose(temp, alignment, input.world[index]!)
    compose(offset, temp, world[i]!, true)
    map.set(i, { index, offset })
    if (i !== root) {
      a += Math.hypot(...input.nodes[index]!.translation)
      b += Math.hypot(...nodes[i]!.translation)
    }
  }
  const scale = rootScale ?? (a && b ? b / a : 1)
  check(map.get(root)?.index === source.root && Number.isFinite(scale) && scale >= 0, 'retarget root')
  const start = to.translation.slice()
  function apply() {
    input.update()
    for (const i of order) {
      const pair = map.get(i)
      const node = nodes[i]!
      if (pair) {
        compose(temp, alignment, input.world[pair.index]!)
        compose(temp, temp, pair.offset)
        if (i === root) {
          for (let j = 0; j < 3; j++) {
            temp.translation[j] = start[j]! + scale * (temp.translation[j]! - start[j]!)
          }
        }
        compose(temp, parent(i), temp, true)
        copy(node.rotation, temp.rotation)
        if (i === root) {
          copy(node.translation, temp.translation)
        }
      }
      compose(world[i]!, parent(i), node)
    }
    return publish()
  }
  return { root, nodes, apply }
}
