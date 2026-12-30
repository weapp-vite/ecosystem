import type { Manifold, Rigid } from './rigidTypes'
import { collide } from './rigidGeometry'
import { rigidGrid } from './rigidGrid'

export interface RigidCacheStats {
  builds: number
  reuses: number
  skipped: number
  manifolds: number
  repairs: number
  fallbacks: number
}

type Visit = (a: Rigid, b: Rigid) => Manifold | undefined

/** 只复用同一固定步内的保守候选；不跨越积分、旋转、外部回调或约束更新。 */
export function cachedGrid(cell: number, padding: number) {
  if (!Number.isFinite(cell) || cell <= 0 || !Number.isFinite(cell + 2 * padding) || padding < 0) {
    throw new RangeError('Invalid rigid cache dimensions')
  }
  const skin = 2 * padding
  const grid = rigidGrid(cell)
  const stats: RigidCacheStats = { builds: 0, reuses: 0, skipped: 0, manifolds: 0, repairs: 0, fallbacks: 0 }
  let base = new Float64Array(0)
  let dirty = new Float64Array(0)
  let moved = new Float64Array(0)
  let pairs = new Int32Array(0)
  let escaped = new Uint8Array(0)
  let queue = new Int32Array(0)
  let count = 0
  let overflow = false
  let queued = 0
  let epoch = 0
  let slot = -1
  let samePose = false
  const hits: Manifold[] = []
  let slots = new Int32Array(0)
  let used = 0

  // 额外保留浮点舍入余量，避免刚好相切的负坐标被分到相隔两格的中心桶。
  const width = (cell + skin) * (1 + 4 * Number.EPSILON)
  const heads = new Int32Array(4096)
  let next = new Int32Array(0)
  let prev = new Int32Array(0)
  let keys = new Int32Array(0)
  let large = new Int32Array(0)
  let largeCount = 0
  let rayDirty = false

  function reserve(n: number) {
    if (dirty.length >= n) {
      return
    }
    const capacity = Math.max(n, dirty.length * 2)
    next = new Int32Array(capacity)
    prev = new Int32Array(capacity)
    keys = new Int32Array(capacity)
    large = new Int32Array(capacity)
    base = new Float64Array(2 * capacity)
    moved = new Float64Array(capacity)
    dirty = new Float64Array(capacity)
    escaped = new Uint8Array(capacity)
    queue = new Int32Array(capacity)
    // 密集重叠时退回逐轮网格，避免二次方的驻留内存。
    pairs = new Int32Array(32 * capacity)
    slots = new Int32Array(16 * capacity)
  }

  function collect(a: Rigid, b: Rigid, i: number, j: number) {
    if (
      overflow
      || (!a.inverse && !b.inverse)
      || Math.abs(a.x - b.x) > a.halfX + b.halfX + skin
      || Math.abs(a.y - b.y) > a.halfY + b.halfY + skin
    ) {
      return
    }
    if (count === slots.length) {
      overflow = true
      return
    }
    pairs[2 * count] = i
    pairs[2 * count + 1] = j
    count++
  }

  function contact(a: Rigid, b: Rigid, out: Manifold) {
    if (slot < 0) {
      return collide(a, b, out)
    }
    const key = slots[slot]!
    if (samePose && key) {
      stats.manifolds++
      Object.assign(out, hits[key - 1]!)
      return true
    }
    slots[slot] = 0
    if (!collide(a, b, out)) {
      return false
    }
    // 正穿透必然进入位置修正，不能复用修正前的接触面。
    if (out.depth === 0 && used < slots.length) {
      if (hits[used]) {
        Object.assign(hits[used]!, out)
      }
      else {
        hits.push({ ...out })
      }
      slots[slot] = ++used
    }
    return true
  }

  function link(i: number, key: number) {
    const first = heads[key]!
    keys[i] = key
    prev[i] = -1
    next[i] = first
    if (first >= 0) {
      prev[first] = i
    }
    heads[key] = i
  }

  function relocate(b: Rigid, i: number) {
    const key = ((Math.floor(b.y / width) & 63) << 6) | (Math.floor(b.x / width) & 63)
    const old = keys[i]!
    if (old < 0 || old === key) {
      return
    }
    const before = prev[i]!
    const after = next[i]!
    if (before < 0) {
      heads[old] = after
    }
    else {
      next[before] = after
    }
    if (after >= 0) {
      prev[after] = before
    }
    link(i, key)
  }

  function build(list: Rigid[]) {
    // 中心只入一格，扩张后跨度超过格宽的物体另列；每对只写入一次。
    heads.fill(-1)
    largeCount = 0
    for (let i = 0; i < list.length; i++) {
      const a = list[i]!
      base[2 * i] = a.x
      base[2 * i + 1] = a.y
      if (a.halfX * 2 > cell || a.halfY * 2 > cell) {
        large[largeCount++] = i
        keys[i] = -1
        continue
      }
      const x = Math.floor(a.x / width) & 63
      const y = Math.floor(a.y / width) & 63
      for (let row = -1; row <= 1; row++) {
        const r = ((y + row) & 63) << 6
        for (let col = -1; col <= 1; col++) {
          for (let j = heads[r | ((x + col) & 63)]!; j >= 0; j = next[j]!) {
            collect(list[j]!, a, j, i)
            if (overflow) {
              return
            }
          }
        }
      }
      link(i, (y << 6) | x)
    }
    for (let k = 0; k < largeCount; k++) {
      const i = large[k]!
      const a = list[i]!
      for (let j = 0; j < list.length; j++) {
        const b = list[j]!
        if (j >= i && keys[j]! < 0) {
          continue
        }
        collect(a, b, i, j)
        if (overflow) {
          return
        }
      }
    }
  }

  function check(b: Rigid, i: number) {
    if (!escaped[i] && (Math.abs(b.x - base[i * 2]!) > padding || Math.abs(b.y - base[i * 2 + 1]!) > padding)) {
      escaped[i] = 1
      queue[queued++] = i
    }
  }

  function supplement(list: Rigid[], visit: Visit, i: number, j: number) {
    if (i === j || escaped[j] === 2) {
      return
    }
    const a = list[i]!
    const b = list[j]!
    if (Math.abs(a.x - b.x) > a.halfX + b.halfX || Math.abs(a.y - b.y) > a.halfY + b.halfY) {
      return
    }
    // 已在保守候选表内的物体对由主循环处理。
    if (
      Math.abs(base[i * 2]! - base[j * 2]!) <= a.halfX + b.halfX + skin
      && Math.abs(base[i * 2 + 1]! - base[j * 2 + 1]!) <= a.halfY + b.halfY + skin
    ) {
      return
    }
    const result = visit(a, b)
    if (result) {
      dirty[i] = dirty[j] = epoch + 1
      if (result.depth) {
        moved[i] = moved[j] = epoch + 1
        check(b, j)
      }
    }
  }

  function repair(list: Rigid[], visit: Visit) {
    // 只移动越界节点。补检期间冻结链表，按队列次序避免同一对被重复求解。
    const initial = queued
    for (let k = 0; k < initial; k++) {
      const i = queue[k]!
      relocate(list[i]!, i)
    }
    for (let k = 0; k < queued; k++) {
      const i = queue[k]!
      const a = list[i]!
      if (k >= initial) {
        relocate(a, i)
      }
      stats.repairs++
      if (keys[i]! < 0) {
        for (let j = 0; j < list.length; j++) {
          supplement(list, visit, i, j)
        }
      }
      else {
        const x = keys[i]! & 63
        const y = keys[i]! >>> 6
        for (let row = -1; row <= 1; row++) {
          const r = ((y + row) & 63) << 6
          for (let col = -1; col <= 1; col++) {
            for (let j = heads[r | ((x + col) & 63)]!; j >= 0; j = next[j]!) {
              supplement(list, visit, i, j)
            }
          }
        }
        for (let l = 0; l < largeCount; l++) {
          supplement(list, visit, i, large[l]!)
        }
      }
      escaped[i] = 2
    }
    for (let k = 0; k < queued; k++) {
      escaped[queue[k]!] = 1
    }
  }

  function rebuild(list: Rigid[], visit?: Visit, pass = 0, joints = 0) {
    if (!visit) {
      grid.rebuild(list)
      rayDirty = false
      return
    }
    rayDirty = true
    if (!pass && !joints) {
      overflow = false
      reserve(list.length)
      count = used = epoch = queued = 0
      dirty.fill(0, 0, list.length)
      moved.fill(0, 0, list.length)
      escaped.fill(0, 0, list.length)
      build(list)
      slots.fill(0, 0, count)
      stats.builds++
    }
    else if (!joints && !overflow) {
      stats.reuses++
    }
    // 约束也会移动端点，使用原网格处理，避免复用过期接触。
    if (joints || overflow) {
      stats.fallbacks++
      grid.rebuild(list, visit)
      return
    }
    // 活跃范围沿动态接触边传播；共享静态墙不会把独立的物体组一起唤醒。
    // 时间戳包含轮次和对序号。只要任一端在上次访问后发生变化，就要继续求解。
    for (let k = 0; k < count; k++) {
      const i = pairs[2 * k]!
      const j = pairs[2 * k + 1]!
      const last = epoch - count + k + 1
      if (epoch && dirty[i]! < last && dirty[j]! < last) {
        stats.skipped++
        continue
      }
      const a = list[i]!
      const b = list[j]!
      slot = k
      samePose = epoch > 0 && moved[i]! < last && moved[j]! < last
      const hit = visit(a, b)
      if (hit) {
        const time = epoch + k + 1
        if (a.inverse) {
          dirty[i] = time
          if (hit.depth) {
            moved[i] = time
            check(a, i)
          }
        }
        if (b.inverse) {
          dirty[j] = time
          if (hit.depth) {
            moved[j] = time
            check(b, j)
          }
        }
      }
    }
    slot = -1
    epoch += count
    if (queued) {
      repair(list, visit)
    }
  }

  function ray(...args: Parameters<typeof grid.ray>) {
    if (rayDirty) {
      grid.rebuild(args[0])
      rayDirty = false
    }
    grid.ray(...args)
  }
  function reset() {
    stats.builds = stats.reuses = stats.skipped = stats.manifolds = stats.repairs = stats.fallbacks = 0
  }
  return { rebuild, contact, ray, stats, reset }
}
