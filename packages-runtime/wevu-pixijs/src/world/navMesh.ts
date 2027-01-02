import type { Cell } from './navigation'

/** 合并后的可行走矩形，坐标为格子外边缘。 */
export interface NavRegion {
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
}

export interface NavMesh {
  /** 仅在通行状态实际改变时递增。 */
  readonly revision: number
  readonly regions: readonly NavRegion[]
  /** 格心为整数坐标；圆盘接触墙体或地图边界也视为碰撞。 */
  readonly contains: (p: Readonly<Cell>, radius?: number) => boolean
  /** 按整条线段扫过的圆盘检测，不允许穿墙角。 */
  readonly lineClear: (a: Readonly<Cell>, b: Readonly<Cell>, radius?: number) => boolean
  /** 返回包含连续起终点的折线；被阻挡或不可达时为空。 */
  readonly findPath: (a: Readonly<Cell>, b: Readonly<Cell>, radius?: number) => Cell[]
  readonly setBlocked: (x: number, y: number, blocked: boolean) => void
}

function touches(x: number, y: number, r2: number) {
  const dx = Math.max(0, Math.abs(x) - 0.5)
  const dy = Math.max(0, Math.abs(y) - 0.5)
  return dx * dx + dy * dy <= r2
}

// 以线段起点为原点，(x, y) 为墙格中心。先判相交，再检查两端到墙和墙角到线段的最短距离。
function hits(x: number, y: number, dx: number, dy: number, r2: number) {
  if (Math.abs(x * dy - y * dx) <= (Math.abs(dx) + Math.abs(dy)) * 0.5
    && x >= Math.min(0, dx) - 0.5 && x <= Math.max(0, dx) + 0.5
    && y >= Math.min(0, dy) - 0.5 && y <= Math.max(0, dy) + 0.5) {
    return true
  }
  if (dx === 0 && dy === 0) {
    return touches(x, y, r2)
  }
  if (touches(x, y, r2) || touches(x - dx, y - dy, r2)) {
    return true
  }
  const length2 = dx * dx + dy * dy
  for (let i = -0.5; i <= 0.5; i++) {
    for (let j = -0.5; j <= 0.5; j++) {
      const projection = (x + i) * dx + (y + j) * dy
      const cross = (x + i) * dy - (y + j) * dx
      if (projection > 0 && projection < length2 && cross * cross <= r2 * length2) {
        return true
      }
    }
  }
  return false
}

/** 行优先，0 为墙，正数均可通行；按共享边连接矩形，不按地形代价加权。 */
export function createNavMesh(columns: number, rows: number, costs?: ArrayLike<number>): NavMesh {
  const size = columns * rows
  if (!Number.isSafeInteger(columns) || !Number.isSafeInteger(rows) || columns <= 0 || rows <= 0
    || size > 4194304 || (costs !== undefined && costs.length !== size)) {
    throw new RangeError('Invalid navigation mesh dimensions or cost count')
  }
  // 容纳投影和行裁剪的浮点误差，避免擦过墙角时正反向判断不一致。
  const tolerance = 4 * Number.EPSILON * Math.max(columns, rows)
  // -1 始终表示墙，其余格子在重建时写入区域编号。
  const cells = new Int32Array(size)
  if (costs !== undefined) {
    for (let i = 0; i < size; i++) {
      const value = costs[i]
      if (!Number.isFinite(value) || value < 0) {
        throw new RangeError('Invalid navigation cost')
      }
      if (value === 0) {
        cells[i] = -1
      }
    }
  }
  let revision = 0
  let dirty = true
  let regions: (NavRegion & { bottom: number })[] = []
  let links: number[][] = []

  function rebuild() {
    if (!dirty) {
      return
    }
    regions = []
    links = []
    for (let y = 0; y < rows; y++) {
      const row = y * columns
      let x = 0
      while (x < columns) {
        if (cells[row + x] < 0) {
          x++
          continue
        }
        const start = x
        while (x < columns && cells[row + x] >= 0) {
          x++
        }
        const left = start - 0.5
        const right = x - 0.5
        let id = y ? cells[row + start - columns] : -1
        if (id >= 0 && regions[id].left === left && regions[id].right === right) {
          regions[id].bottom = y + 0.5
        }
        else {
          id = regions.length
          regions.push({ left, top: y - 0.5, right, bottom: y + 0.5 })
          // 同行的区间已极大化，只需连接上一行有正宽度重叠的区域。
          if (y > 0) {
            for (let i = start; i < x; i++) {
              const above = cells[row + i - columns]
              if (above >= 0) {
                ;(links[id] ??= []).push(above)
                ;(links[above] ??= []).push(id)
                i = regions[above].right - 0.5
              }
            }
          }
        }
        cells.fill(id, row + start, row + x)
      }
    }
    dirty = false
  }

  function lineClear(a: Readonly<Cell>, b: Readonly<Cell>, radius = 0) {
    const clearance = radius + tolerance
    const margin = clearance - 0.5
    if (!(radius >= 0 && Math.min(a.x, b.x) > margin && Math.max(a.x, b.x) < columns - 1 - margin
      && Math.min(a.y, b.y) > margin && Math.max(a.y, b.y) < rows - 1 - margin)) {
      return false
    }
    const dx = b.x - a.x
    const dy = b.y - a.y
    const reach = 0.5 + clearance
    const extent = Math.sign(dy) * reach
    const r2 = clearance * clearance
    const bottom = Math.floor(Math.max(a.y, b.y) + reach)
    // 按行裁剪扫掠带，长对角线无需遍历整个包围盒。
    for (let y = Math.ceil(Math.min(a.y, b.y) - reach); y <= bottom; y++) {
      const t0 = dy ? Math.max(0, (y - a.y - extent) / dy) : 0
      const t1 = dy ? Math.min(1, (y - a.y + extent) / dy) : 1
      const x0 = a.x + t0 * dx
      const x1 = a.x + t1 * dx
      const right = Math.floor(Math.max(x0, x1) + reach)
      for (let x = Math.ceil(Math.min(x0, x1) - reach); x <= right; x++) {
        if (cells[y * columns + x] < 0 && hits(x - a.x, y - a.y, dx, dy, r2)) {
          return false
        }
      }
    }
    return true
  }

  function findPath(a: Readonly<Cell>, b: Readonly<Cell>, radius = 0): Cell[] {
    if (lineClear(a, b, radius)) {
      const first = { x: a.x, y: a.y }
      return a.x === b.x && a.y === b.y ? [first] : [first, { x: b.x, y: b.y }]
    }
    if (!lineClear(a, a, radius) || !lineClear(b, b, radius)) {
      return []
    }
    rebuild()
    const start = cells[Math.round(a.y) * columns + Math.round(a.x)]
    const goal = cells[Math.round(b.y) * columns + Math.round(b.x)]
    // 从终点广搜；Map 的插入顺序也是队列顺序。
    const next = new Map([[goal, goal]])
    for (const id of next.keys()) {
      if (next.has(start)) {
        break
      }
      for (const neighbor of links[id] ?? []) {
        if (!next.has(neighbor)) {
          next.set(neighbor, id)
        }
      }
    }
    if (!next.has(start)) {
      return []
    }
    const path: Cell[] = [{ x: a.x, y: a.y }]
    function append(x: number, y: number) {
      const last = path[path.length - 1]
      if (last.x === x && last.y === y) {
        return true
      }
      const point = { x, y }
      while (path.length > 1 && lineClear(path[path.length - 2], point, radius)) {
        path.pop()
      }
      if (last === path[path.length - 1] && !lineClear(last, point, radius)) {
        return false
      }
      path.push(point)
      return true
    }
    if (!append(Math.round(a.x), Math.round(a.y))) {
      return []
    }
    for (let id = start; id !== goal;) {
      const from = regions[id]
      id = next.get(id)!
      const to = regions[id]
      const x = (Math.max(from.left, to.left) + Math.min(from.right, to.right)) / 2
      const y = Math.max(from.top, to.top)
      // 门两侧各退半格，保证狭道转弯时圆盘也不切过内角。
      const offset = from.top < to.top ? 0.5 : -0.5
      if (!append(x, y - offset) || !append(x, y + offset)) {
        return []
      }
    }
    return append(Math.round(b.x), Math.round(b.y)) && append(b.x, b.y) ? path : []
  }

  return {
    get revision() { return revision },
    get regions() {
      rebuild()
      return regions
    },
    contains: (p, radius) => lineClear(p, p, radius),
    lineClear,
    findPath,
    setBlocked(x, y, blocked) {
      if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x >= columns || y < 0 || y >= rows) {
        throw new RangeError('Cell outside navigation mesh')
      }
      const i = y * columns + x
      if ((cells[i] < 0) !== blocked) {
        cells[i] = blocked ? -1 : 0
        dirty = true
        revision++
      }
    },
  }
}
