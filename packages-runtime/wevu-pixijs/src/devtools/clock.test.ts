import { describe, expect, it, vi } from 'vitest'
import { importRuntimeTrace } from '../studio/runtime/profile'
import { createDebugClock } from './clock'

describe('createDebugClock', () => {
  it('stops catch-up at contact, draws the contact state and drops the remainder', () => {
    const drawn: number[] = []
    const clock = createDebugClock({
      step: 0.01,
      update: () => clock.pause(),
      draw: () => drawn.push(clock.tick),
    })
    clock.frame(100)
    clock.play()
    clock.frame(47)
    expect(clock.running).toBe(false)
    clock.frame(1000)
    clock.play()
    clock.frame(5)
    expect(drawn).toEqual([1, 1])
    expect(clock.stats().intervals).toEqual([47, 5])
  })

  it('keeps manual stepping out of measurements and ignores late callbacks after disposal', () => {
    const update = vi.fn()
    const draw = vi.fn()
    const clock = createDebugClock({ update, draw })
    clock.play()
    clock.frame(0)
    clock.step()
    expect(clock.running).toBe(false)
    expect(update).toHaveBeenCalledWith(1 / 60)
    expect(clock.stats()).toMatchObject({ fps: 0, intervals: [0] })
    clock.dispose()
    clock.play()
    clock.step()
    clock.frame(100)
    expect(clock.running).toBe(false)
    expect(clock.tick).toBe(1)
    expect(draw).toHaveBeenCalledTimes(2)
  })

  it('attributes a long host interval to the right trace frame despite capped CPU work', () => {
    let time = 0
    const clock = createDebugClock({
      capacity: 2,
      step: 0.01,
      maxSteps: 2,
      now: () => time,
      update: () => { time += 2 },
      draw: () => { time += 3 },
    })
    clock.play()
    clock.frame(200)
    clock.frame(100)
    clock.frame(10)
    expect(clock.stats()).toMatchObject({
      intervals: [100, 10],
      count: 2,
      fps: 2000 / 110,
      slow: 1,
      updateMs: 3,
      drawMs: 3,
      cpuMs: 6,
      worst: { seq: 2, tick: 4, intervalMs: 100, updateMs: 4, drawMs: 3, cpuMs: 7 },
    })
    const trace = importRuntimeTrace(clock.exportTrace())
    expect(trace.frames[0]).toMatchObject({ seq: 2, values: { tick: 4, intervalMs: 100 }, phases: { update: 4, draw: 3 } })
    clock.frame(7)
    clock.clear()
    expect(clock.stats()).toMatchObject({ count: 0, intervals: [], worst: undefined })
    clock.frame(5)
    expect(clock.tick).toBe(6)
  })

  it('uses nearest ranks and includes intervals equal to the spike threshold', () => {
    const clock = createDebugClock({ update: vi.fn(), draw: vi.fn(), spikeMs: 99 })
    clock.play()
    for (let ms = 100; ms > 0; ms--) {
      clock.frame(ms)
    }
    expect(clock.stats()).toMatchObject({ p95: 95, p99: 99, max: 100, slow: 2 })
  })

  it.each(['update', 'draw'])('discards failed %s frames without rolling back completed steps', (phase) => {
    const update = vi.fn()
    const draw = vi.fn()
    const clock = createDebugClock({ update, draw })
    clock.play()
    clock.frame(0)
    expect(() => clock.frame(Number.NaN)).toThrow(RangeError)
    const callback = phase === 'update' ? update : draw
    callback.mockImplementationOnce(() => {
      throw new Error('failure')
    })
    expect(() => clock.frame(30)).toThrow('failure')
    expect(clock.running).toBe(false)
    clock.play()
    clock.frame(10)
    expect(clock.stats().intervals).toEqual([0, 10])
    expect(clock.tick).toBe(phase === 'update' ? 0 : 1)
  })
})
