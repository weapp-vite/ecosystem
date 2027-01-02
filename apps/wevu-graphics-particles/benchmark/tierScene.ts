import type { Sequential } from './impulseTrial'
import { fixedWorld } from './denseDiagnostic.ts'
import { driveFlow } from './denseForce.ts'
import { population } from './tierStats.ts'

const walls = 6
const stride = 32

export interface Signal {
  id: number
  kind: 'focus' | 'push' | 'remote'
}
export interface StepSummary {
  tick: number
  cost: number
  contacts: number
  fallback: number
  focus: number
  selected: number
  input: number
  levels: number[]
}
interface Kernel extends Sequential {
  state: () => number
  stats: () => number
  init: (size: number) => number
  poses: (skip: number) => number
  stepDriven: (dt: number, iterations: number, x: number, y: number, z: number) => number
}
interface TierKernel extends Kernel {
  resumeTierPose: () => number
  setTierFocus: (z: number) => number
  wakeTier: (id: number) => number
  tierStats: () => number
  tierLevels: () => number
}
interface Instance { exports: unknown }

export type TierScene = ReturnType<typeof simulate>

function simulate(k: Kernel, tiers: TierKernel | undefined, state: Float64Array, pose: Float32Array, shapes: Float32Array) {
  const memory = k.memory.buffer
  const timing = tiers && new Uint32Array(memory, tiers.tierStats(), 11)
  const levels = tiers && new Uint8Array(memory, tiers.tierLevels() + walls, population)
  const stats = new Uint32Array(memory, k.stats(), 2)
  const si = new Uint32Array(memory, k.sequentialStats(), 9)
  let tick = 0
  let selected = -1
  let input = 0
  let focus = 50
  function farthest() {
    let best = -1
    let target = 0
    for (let id = 0; id < population; id++) {
      const distance = Math.abs(state[(id + walls) * stride + 2]! - focus) + (levels?.[id] === 3 ? 100 : 0)
      if (distance > best) {
        best = distance
        target = id
      }
    }
    return target
  }
  function act(action: Signal) {
    const id = action.kind === 'remote' ? farthest() : action.id
    if (!Number.isInteger(id) || id < 0 || id >= population) {
      throw new RangeError('无效的动态刚体编号')
    }
    const slot = id + walls
    const p = slot * stride
    if (tiers?.wakeTier(slot)) {
      throw new Error('唤醒刚体失败')
    }
    if (action.kind === 'focus') {
      focus = state[p + 2]!
      if (tiers?.setTierFocus(focus)) {
        throw new Error('焦点超出场地')
      }
    }
    else {
      state[p + 3] = state[p + 3]! + (state[p]! > 5 ? -3 : 3)
      state[p + 4] = state[p + 4]! + (state[p + 1]! > 5 ? -1 : 1)
    }
    selected = id
    input++
  }
  const step = (x: number, y: number, z: number) => {
    if (k.stepDriven(1 / 60, 4, x, y, z)) {
      throw new Error('固定步进失败')
    }
  }
  return {
    shapes,
    pose,
    levels,
    state,
    advance(actions: Signal[]): StepSummary {
      const before = Date.now()
      for (const action of actions) {
        act(action)
      }
      driveFlow(60 + tick, step, true)
      const cost = Date.now() - before
      if (memory !== k.memory.buffer || cost < 0 || si[0]! + si[1]! + si[2]! + si[8]! !== 1) {
        throw new Error('计时、内存或求解状态异常')
      }
      // 每步轮检 100 体，越界与 NaN 不能作为有效帧。
      for (let id = tick % 100; id < population; id += 100) {
        const p = id * 7
        const x = pose[p]!
        const y = pose[p + 1]!
        const z = pose[p + 2]!
        if (!(x >= 0 && x <= 10 && y >= 0 && y <= 10 && z >= 0 && z <= 100)
          || !Number.isFinite(pose[p + 3]! + pose[p + 4]! + pose[p + 5]! + pose[p + 6]!)) {
          throw new Error(`刚体 ${id + 1} 越界或姿态无效`)
        }
      }
      return {
        tick: ++tick,
        cost,
        contacts: stats[0]!,
        fallback: 1 - si[0]!,
        focus,
        selected,
        input,
        levels: timing ? Array.from(timing) : [population, 0, 0, 0, population, 0, 0, population, 0, 0, 0],
      }
    },
  }
}

/** 两种模式都从同一个种子的精确 60 步出发，不把建场和预热混入实时统计。 */
export function* prepareTiers(base: Instance, optional?: Instance) {
  const scene = fixedWorld(base, population)
  while (scene.step < 60) {
    yield scene.march(60, 100)
  }
  const tiers = optional?.exports as TierKernel | undefined
  const engine = tiers ?? base.exports as Kernel
  const size = population + walls
  const memory = engine.memory.buffer
  const state = new Float64Array(memory, engine.state(), size * stride)
  if (tiers) {
    const input = scene.stateWords
    const words = new Uint32Array(memory, state.byteOffset, input.length)
    words.set(input)
    if (tiers.init(size)) {
      throw new Error('分级内核建场失败')
    }
    words.set(input)
    if (tiers.resumeTierPose()) {
      throw new Error('恢复预热姿态失败')
    }
  }
  const start = engine.poses(walls)
  if (!start) {
    throw new Error('无法订阅万体位姿')
  }
  const pose = new Float32Array(memory, start, 7 * population)
  const shapes = new Float32Array(4 * population)
  for (let id = 0; id < population; id++) {
    const p = (id + walls) * stride
    for (let k = 0; k < 3; k++) {
      shapes[id * 4 + k] = state[p + 12 + k]!
    }
    shapes[id * 4 + 3] = Number(state[p + 15]! > 0)
  }
  engine.setSequential(1)
  return simulate(engine, tiers, state, pose, shapes)
}
