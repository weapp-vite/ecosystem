export interface Cell {
  x: number
  y: number
}

export interface NavigationGrid {
  /** 仅在格子代价实际改变时递增。 */
  readonly revision: number
  readonly cost: (x: number, y: number) => number
  readonly setCost: (x: number, y: number, cost: number) => void
  /** 包含起终点；任一端被封或无路时返回空数组。斜行不能穿过墙角。 */
  readonly findPath: (from: Cell, to: Cell, options?: { diagonal?: boolean }) => Cell[]
}

export interface PathAgent {
  /** 连续格坐标，随 advance 原地更新。 */
  readonly position: Readonly<Cell>
  /** 最近一次规划的完整路径；不可达时为空。 */
  readonly path: readonly Cell[]
  readonly status: 'idle' | 'moving' | 'arrived' | 'blocked'
  readonly moveTo: (goal: Cell) => boolean
  readonly advance: (seconds: number) => void
}

interface Step {
  index: number
  distance: number
  score: number
  parent?: Step
}

function before(a: Step, b: Step): boolean {
  return a.score < b.score || (a.score === b.score && a.distance > b.distance)
}

function push(heap: Step[], step: Step) {
  let i = heap.length
  while (i > 0) {
    const parent = Math.floor((i - 1) / 2)
    if (!before(step, heap[parent])) {
      break
    }
    heap[i] = heap[parent]
    i = parent
  }
  heap[i] = step
}

function pop(heap: Step[]): Step {
  const first = heap[0]
  const tail = heap.pop()!
  if (heap.length) {
    let i = 0
    while (2 * i + 1 < heap.length) {
      let child = 2 * i + 1
      if (child + 1 < heap.length && before(heap[child + 1], heap[child])) {
        child++
      }
      if (!before(heap[child], tail)) {
        break
      }
      heap[i] = heap[child]
      i = child
    }
    heap[i] = tail
  }
  return first
}

function checkCost(value: number) {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError('Invalid navigation cost')
  }
}

const directions = [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, 1], [-1, -1], [1, -1]]

/** 行优先，0 封路，正数为进入该格的代价。斜行代价乘以 √2。 */
export function createNavigationGrid(columns: number, rows: number, costs?: ArrayLike<number>): NavigationGrid {
  const size = columns * rows
  if (!Number.isSafeInteger(columns) || !Number.isSafeInteger(rows) || columns <= 0 || rows <= 0
    || size > 4194304 || (costs !== undefined && costs.length !== size)) {
    throw new RangeError('Invalid navigation grid dimensions or cost count')
  }
  const weights = new Float64Array(size)
  // 启发式只需下界，提价或封路时不必重新扫描地图。
  let lowerBound = 1
  let revision = 0
  if (costs === undefined) {
    weights.fill(1)
  }
  else {
    for (let i = 0; i < size; i++) {
      const value = costs[i]
      checkCost(value)
      weights[i] = value
      if (value > 0 && value < lowerBound) {
        lowerBound = value
      }
    }
  }

  function index(x: number, y: number) {
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x >= columns || y < 0 || y >= rows) {
      throw new RangeError('Cell outside navigation grid')
    }
    return y * columns + x
  }

  return {
    get revision() { return revision },
    cost: (x, y) => weights[index(x, y)],
    setCost(x, y, value) {
      const i = index(x, y)
      checkCost(value)
      if (weights[i] !== value) {
        weights[i] = value
        if (value > 0 && value < lowerBound) {
          lowerBound = value
        }
        revision++
      }
    },
    findPath(from, to, options) {
      const start = index(from.x, from.y)
      const goal = index(to.x, to.y)
      if (!weights[start] || !weights[goal]) {
        return []
      }
      const diagonal = options?.diagonal
      const open: Step[] = [{ index: start, distance: 0, score: 0 }]
      const best = new Map<number, Step>()
      best.set(start, open[0])
      while (open.length) {
        const current = pop(open)
        if (best.get(current.index) !== current) {
          continue
        }
        if (current.index === goal) {
          const path: Cell[] = []
          for (let step: Step | undefined = current; step; step = step.parent) {
            path.push({ x: step.index % columns, y: Math.floor(step.index / columns) })
          }
          return path.reverse()
        }
        const x = current.index % columns
        const y = Math.floor(current.index / columns)
        for (let d = 0; d < (diagonal ? 8 : 4); d++) {
          const [dx, dy] = directions[d]
          const nx = x + dx
          const ny = y + dy
          if (nx < 0 || nx >= columns || ny < 0 || ny >= rows) {
            continue
          }
          const next = ny * columns + nx
          if (!weights[next] || (d >= 4 && (!weights[current.index + dx] || !weights[current.index + dy * columns]))) {
            continue
          }
          const distance = current.distance + weights[next] * (d >= 4 ? Math.SQRT2 : 1)
          const previous = best.get(next)
          if (previous && previous.distance <= distance) {
            continue
          }
          const ax = Math.abs(to.x - nx)
          const ay = Math.abs(to.y - ny)
          const remaining = diagonal ? Math.max(ax, ay) + (Math.SQRT2 - 1) * Math.min(ax, ay) : ax + ay
          const step = { index: next, distance, score: distance + lowerBound * remaining, parent: current }
          best.set(next, step)
          push(open, step)
        }
      }
      return []
    },
  }
}

/** 每秒移动 speed 格，地形代价只影响选路。封路或改价后在下一次 advance 重算，包括等待通路的角色。 */
export function createPathAgent(grid: NavigationGrid, start: Cell, speed: number): PathAgent {
  if (!Number.isFinite(speed) || speed <= 0 || !grid.cost(start.x, start.y)) {
    throw new RangeError('Invalid path agent speed or start')
  }
  const position = { x: start.x, y: start.y }
  let anchor = { ...position }
  let other: Cell | undefined
  let goal: Cell | undefined
  let path: Cell[] = []
  let cursor = 0
  let status: PathAgent['status'] = 'idle'
  let revision = grid.revision

  function plan(target: Cell) {
    // 半格处改道时只能沿原边前进或退回，不瞬移，也不能斜穿相邻格。
    const from = other && !grid.cost(anchor.x, anchor.y) ? other : anchor
    path = grid.findPath(from, target)
    revision = grid.revision
    if (!path.length) {
      status = 'blocked'
      return false
    }
    const opposite = from === anchor ? other : anchor
    const forward = opposite && path[1] && path[1].x === opposite.x && path[1].y === opposite.y
    cursor = !other || forward ? 1 : 0
    status = cursor === path.length ? 'arrived' : 'moving'
    return true
  }

  return {
    position,
    get path() { return path },
    get status() { return status },
    moveTo(target) {
      const reachable = plan(target)
      goal = { x: target.x, y: target.y }
      return reachable
    },
    advance(seconds) {
      if (!Number.isFinite(seconds) || seconds < 0) {
        throw new RangeError('Invalid path agent time')
      }
      if (goal && status !== 'arrived' && grid.revision !== revision) {
        plan(goal)
      }
      let budget = seconds * speed
      while (status === 'moving' && budget > 0) {
        const next = path[cursor]
        const dx = next.x - position.x
        const dy = next.y - position.y
        const distance = Math.abs(dx) + Math.abs(dy)
        // 连续小步累加可能离格心只差一个浮点舍入误差。
        const tolerance = Number.EPSILON * Math.max(1, next.x, next.y)
        if (budget + tolerance < distance) {
          other = other ?? next
          position.x += Math.sign(dx) * budget
          position.y += Math.sign(dy) * budget
          break
        }
        budget -= distance
        position.x = next.x
        position.y = next.y
        anchor = next
        other = undefined
        if (++cursor === path.length) {
          status = 'arrived'
        }
      }
    },
  }
}
