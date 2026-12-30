import type { Manifold, Rigid } from './rigidTypes'
import { collide, resolveContact } from './rigidGeometry'
import { rigidGrid } from './rigidGrid'
import { accepts } from './rigidMotion'
import { sleepNext } from './rigidTypes'

export interface RigidPassProfile {
  runs: number
  candidates: number
  contacts: number
  corrections: number
  impulses: number
  large: number
  gridMs: number
  narrowMs: number
  responseMs: number
}

interface Correction extends Manifold {
  index: number
  a: number
  b: number
  ax: number
  ay: number
  bx: number
  by: number
}

/** 单独的诊断回放，不在正常推进时读取时钟。每轮按实际访问顺序记录接触与位置修正。 */
export function profileIndex(cell: number, threshold: number, now: () => number, events: boolean) {
  const grid = rigidGrid(cell)
  const replay = rigidGrid(cell)
  const passes: RigidPassProfile[] = []
  const scratch: Rigid[] = []
  const trace: Correction[] = []
  const skipped: number[] = []
  let skipCursor = 0
  const hit = { x: 0, y: 0, nx: 0, ny: 0, depth: 0 }
  const indices = new Map<Rigid, number>()
  let pass = -1
  let cursor = 0
  let count = 0
  let pair = 0
  let contacts = 0
  let narrow = false
  let current: RigidPassProfile
  let solve: (a: Rigid, b: Rigid) => void

  function test(a: Rigid, b: Rigid) {
    return accepts(a, b) && Math.abs(b.x - a.x) <= a.halfX + b.halfX && Math.abs(b.y - a.y) <= a.halfY + b.halfY && collide(a, b, hit)
  }

  function record(a: Rigid, b: Rigid) {
    const index = pair++
    const idle = (!a.inverse || a.sleeping) && (!b.inverse || b.sleeping)
    if (idle && !events) {
      skipped.push(index)
      solve(a, b)
      return
    }
    if (!accepts(a, b)) {
      solve(a, b)
      return
    }
    current.candidates++
    if (!test(a, b)) {
      solve(a, b)
      return
    }
    current.contacts++
    if (a.sensor || b.sensor || idle) {
      solve(a, b)
      return
    }
    const ax = a.vx
    const ay = a.vy
    const bx = b.vx
    const by = b.vy
    solve(a, b)
    if (hit.depth > 0) {
      current.corrections++
    }
    if (ax !== a.vx || ay !== a.vy || bx !== b.vx || by !== b.vy) {
      current.impulses++
    }
    const entry = trace[count] ??= { ...hit, index, a: 0, b: 0, ax: 0, ay: 0, bx: 0, by: 0 }
    Object.assign(entry, hit)
    entry.index = index
    entry.a = indices.get(a)!
    entry.b = indices.get(b)!
    entry.ax = a.x
    entry.ay = a.y
    entry.bx = b.x
    entry.by = b.y
    count++
  }

  // 两次粗筛回放都恢复相同的位置变更，否则后续候选顺序会改变。
  function replayPair(a: Rigid, b: Rigid) {
    const index = pair++
    // 同一轮中物体可能被撞醒，不能按回放开始时的休眠值重算是否跳过。
    if (index === skipped[skipCursor]) {
      skipCursor++
      return
    }
    if (narrow && test(a, b)) {
      contacts++
    }
    if (cursor < count && trace[cursor]!.index === index) {
      const entry = trace[cursor++]!
      a.x = entry.ax
      a.y = entry.ay
      b.x = entry.bx
      b.y = entry.by
    }
  }

  let positions = new Float64Array(0)
  function restore() {
    for (let i = 0; i < scratch.length; i++) {
      scratch[i]!.x = positions[2 * i]!
      scratch[i]!.y = positions[2 * i + 1]!
    }
    skipCursor = cursor = pair = 0
  }

  function rebuild(list: Rigid[], visit?: (a: Rigid, b: Rigid) => void) {
    if (!visit || pass < 0) {
      grid.rebuild(list, visit)
      return
    }
    current = passes[pass] ??= { runs: 0, candidates: 0, contacts: 0, corrections: 0, impulses: 0, large: 0, gridMs: 0, narrowMs: 0, responseMs: 0 }
    pass++
    current.runs++
    if (positions.length < list.length * 2) {
      positions = new Float64Array(list.length * 2)
    }
    scratch.length = list.length
    for (let i = 0; i < list.length; i++) {
      const b = list[i]!
      indices.set(b, i)
      if (scratch[i]) {
        Object.assign(scratch[i]!, b)
      }
      else {
        scratch[i] = { ...b }
      }
      positions[2 * i] = b.x
      positions[2 * i + 1] = b.y
    }
    skipped.length = pair = count = contacts = 0
    solve = visit
    const before = current.contacts
    grid.rebuild(list, record)
    current.large += grid.largeCount
    const total = pair
    indices.clear()
    narrow = false
    skipCursor = cursor = pair = 0
    const start = now()
    replay.rebuild(scratch, replayPair)
    const gridTime = now() - start
    restore()
    narrow = true
    const narrowStart = now()
    replay.rebuild(scratch, replayPair)
    current.narrowMs += now() - narrowStart - gridTime
    current.gridMs += gridTime
    if (contacts !== current.contacts - before || pair !== total || cursor !== count) {
      throw new Error('Rigid profile replay diverged')
    }
    restore()
    const responseStart = now()
    for (let i = 0; i < count; i++) {
      const entry = trace[i]!
      resolveContact(scratch[entry.a]!, scratch[entry.b]!, entry, threshold)
    }
    current.responseMs += now() - responseStart
  }
  return {
    index: { rebuild, ray: grid.ray },
    passes,
    begin() { pass = 0 },
    end() {
      pass = -1
      indices.clear()
      for (const body of scratch) {
        body[sleepNext] = undefined
      }
    },
  }
}
