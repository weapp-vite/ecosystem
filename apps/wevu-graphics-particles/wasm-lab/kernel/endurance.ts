import type { WasmWorld2D } from '@wevu/pixijs/physics-wasm'
import { createPhysicsFrameBudget } from '@wevu/pixijs/physics-wasm'
import { createReference, mechanicalEnergy } from './scene.ts'

export const stages = [
  { name: '冷场', count: 2000, duration: 6000, windows: 1 },
  { name: '耐久', count: 3000, duration: 60000, windows: 5 },
  { name: '回落', count: 2000, duration: 6000, windows: 1 },
]

export interface Reading {
  fps: number
  hz: number
  p95: number
  p99: number
  slow: number
  stepMs: number
  steps: number
  si: number
  droppedMs: number
  energy: number
  pairs: number
  contacts: number
}

/** 每次只建一个场景；跨分钟不重建世界、重置时钟或重新预热。 */
export function createStage(world: WasmWorld2D, stage: typeof stages[number], now: () => number) {
  const { bodies } = createReference(stage.count, world)
  const initial = mechanicalEnergy(bodies)
  const budget = createPhysicsFrameBudget(0.05, 0)
  const intervals = new Float64Array(16384)
  let previous: number | undefined
  let warmup = 2000
  let dropped = 0
  let elapsed = 0
  let frames = 0
  let steps = 0
  let si = 0
  let slow = 0
  let physics = 0
  let pairs = 0
  let contacts = 0
  return {
    bodies,
    tick(): Reading | undefined {
      const start = now()
      const delta = start - (previous ?? start)
      previous = start
      if (!Number.isFinite(delta) || delta < 0) {
        throw new Error('帧时钟异常')
      }
      if (!delta) {
        return
      }
      world.advance(budget.take(delta / 1000))
      const cost = now() - start
      if (warmup > 0) {
        warmup -= delta
        dropped = budget.droppedSeconds
        return
      }
      if (frames === intervals.length) {
        throw new Error('采样帧数超限')
      }
      intervals[frames++] = delta
      elapsed += delta
      slow += Number(delta > 1000 / 30)
      physics += cost
      steps += world.stats.steps
      si += world.sequentialSteps
      pairs += world.stats.candidatePairs
      contacts += world.stats.contacts
      if (elapsed < stage.duration) {
        return
      }
      if (!steps) {
        throw new Error('未执行物理步')
      }
      const sorted = intervals.subarray(0, frames).sort()
      const result = {
        fps: frames * 1000 / elapsed,
        hz: steps * 1000 / elapsed,
        p95: sorted[Math.ceil(frames * 0.95) - 1]!,
        p99: sorted[Math.ceil(frames * 0.99) - 1]!,
        slow: slow * 100 / frames,
        stepMs: physics / steps,
        steps,
        si,
        droppedMs: (budget.droppedSeconds - dropped) * 1000,
        energy: (mechanicalEnergy(bodies) / initial - 1) * 100,
        pairs: pairs / steps,
        contacts: contacts / steps,
      }
      dropped = budget.droppedSeconds
      elapsed = frames = steps = si = slow = physics = pairs = contacts = 0
      return result
    },
  }
}
