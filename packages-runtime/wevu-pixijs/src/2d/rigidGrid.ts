import type { Rigid } from './rigidTypes'

type Pair = (a: Rigid, b: Rigid) => void
type TestRay = (body: Rigid) => number

/** 固定大小环形哈希。每个普通包围盒最多占四格，长墙与超大体单列。 */
export function rigidGrid(cell: number) {
  if (!Number.isFinite(cell) || cell <= 0) {
    throw new RangeError('Expected a finite positive cell size')
  }
  const head = new Int32Array(4096)
  let next = new Int32Array(0)
  let items = new Int32Array(0)
  let seen = new Int32Array(0)
  let large = new Int32Array(0)
  let largeCount = 0
  let stamp = 0

  function rebuild(list: Rigid[], visit?: Pair) {
    if (seen.length < list.length) {
      const capacity = Math.max(list.length, 2 * seen.length)
      next = new Int32Array(4 * capacity)
      items = new Int32Array(4 * capacity)
      seen = new Int32Array(capacity)
      large = new Int32Array(capacity)
    }
    head.fill(-1)
    seen.fill(-1, 0, list.length)
    let nodes = 0
    largeCount = 0
    // 低位 [0, list.length) 已用于碰撞去重；射线不得复用同一批标记。
    stamp = list.length
    for (let i = 0; i < list.length; i++) {
      const a = list[i]!
      const left = Math.floor((a.x - a.halfX) / cell)
      const right = Math.floor((a.x + a.halfX) / cell)
      const top = Math.floor((a.y - a.halfY) / cell)
      const bottom = Math.floor((a.y + a.halfY) / cell)
      if (right - left > 1 || bottom - top > 1 || !Number.isSafeInteger(left) || !Number.isSafeInteger(top)
        || !Number.isSafeInteger(right) || !Number.isSafeInteger(bottom)) {
        large[largeCount++] = i
        continue
      }
      for (let y = top; y <= bottom; y++) {
        const row = (y & 63) << 6
        for (let x = left; x <= right; x++) {
          const key = row | (x & 63)
          const previous = head[key]!
          if (visit) {
            for (let k = previous; k >= 0; k = next[k]!) {
              const j = items[k]!
              if (seen[j] !== i) {
                seen[j] = i
                const b = list[j]!
                // 同一哈希格可能来自不同世界区段，远处别名不计入候选。
                if (Math.abs(a.x - b.x) <= a.halfX + b.halfX + cell && Math.abs(a.y - b.y) <= a.halfY + b.halfY + cell) {
                  visit(b, a)
                }
              }
            }
          }
          next[nodes] = previous
          items[nodes] = i
          head[key] = nodes++
        }
      }
    }
    if (!visit) {
      return
    }
    // 单列体不入格，先按短轴排除；单列之间只访问一次。
    for (let k = 0; k < largeCount; k++) {
      const i = large[k]!
      const a = list[i]!
      const horizontal = a.halfX > a.halfY
      let cursor = 0
      for (let j = 0; j < list.length; j++) {
        if (cursor <= k && large[cursor] === j) {
          cursor++
          continue
        }
        const b = list[j]!
        if (horizontal ? Math.abs(b.y - a.y) <= b.halfY + a.halfY : Math.abs(b.x - a.x) <= b.halfX + a.halfX) {
          visit(a, b)
        }
      }
    }
  }

  function ray(list: Rigid[], x: number, y: number, dx: number, dy: number, test: TestRay) {
    let col = Math.floor(x / cell)
    let row = Math.floor(y / cell)
    // 超长线段改走有界全扫描，防止极端坐标造成空格遍历或浮点不前进。
    const limit = Math.ceil(Math.abs(dx) / cell) + Math.ceil(Math.abs(dy) / cell) + 2
    if (!Number.isSafeInteger(col) || !Number.isSafeInteger(row) || limit > 4096) {
      for (const b of list) {
        test(b)
      }
      return
    }
    if (++stamp > 0x7FFFFFFF) {
      seen.fill(-1)
      stamp = 1
    }
    let best = 1
    for (let i = 0; i < largeCount; i++) {
      best = Math.min(best, test(list[large[i]!]!))
    }
    const sx = Math.sign(dx)
    const sy = Math.sign(dy)
    const tx = dx ? cell / Math.abs(dx) : Infinity
    const ty = dy ? cell / Math.abs(dy) : Infinity
    let nextX = dx ? ((col + (dx > 0 ? 1 : 0)) * cell - x) / dx : Infinity
    let nextY = dy ? ((row + (dy > 0 ? 1 : 0)) * cell - y) / dy : Infinity
    for (let n = 0; n < limit; n++) {
      const key = ((row & 63) << 6) | (col & 63)
      for (let k = head[key]!; k >= 0; k = next[k]!) {
        const i = items[k]!
        if (seen[i] !== stamp) {
          seen[i] = stamp
          best = Math.min(best, test(list[i]!))
        }
      }
      if (Math.min(nextX, nextY) > best + Number.EPSILON * (n + 2)) {
        break
      }
      // 穿过格角时先进入正方向格，保证边界点所属的格也被访问。
      if (nextX < nextY || (nextX === nextY && sx > 0)) {
        col += sx
        nextX += tx
      }
      else {
        row += sy
        nextY += ty
      }
    }
  }
  return {
    rebuild,
    ray,
    get largeCount() { return largeCount },
  }
}
