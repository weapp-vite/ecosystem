import type { RuntimeReply, RuntimeStep } from './runtime'
import { describe, expect, it } from 'vitest'
import { createRuntimeCache, createRuntimeProfiler, createRuntimeQuality, createRuntimeSnapshotHandler, createRuntimeSnapshotQueue, importRuntimeTrace } from './runtime'

describe('Runtime quality', () => {
  it('requires sustained overload and resets recovery on a neutral frame or memory warning', () => {
    const quality = createRuntimeQuality({ initial: 'high', budgetMs: 10, downFrames: 2, upFrames: 3 })
    quality.sample(14)
    quality.sample(10)
    expect(quality.sample(14)).toBe('high')
    expect(quality.sample(14)).toBe('medium')
    quality.sample(4, 1)
    expect(quality.sample(4, 1)).toBe('low')
    quality.sample(4)
    quality.sample(4)
    quality.sample(4, 0.8)
    quality.sample(4)
    expect(quality.sample(4)).toBe('low')
    expect(quality.sample(4)).toBe('medium')
    quality.setMode('high')
    quality.sample(100, 1)
    expect(quality.sample(100, 1)).toBe('high')
    expect(quality.memoryWarning()).toBe('low')
    quality.sample(1)
    expect(quality.sample(1)).toBe('low')
    expect(quality.sample(1)).toBe('medium')
  })
})

describe('Runtime cache', () => {
  it('accounts shared pins once, preserves active allocations and drains excess on the last release', () => {
    const freed: number[] = []
    const cache = createRuntimeCache<Uint8Array>({ budgetBytes: 12, dispose: value => freed.push(value[0]) })
    const scene = cache.scope()
    const other = cache.scope()
    let allocated = 0
    const create = () => new Uint8Array(6).fill(++allocated)
    const first = scene.acquire('sprite', 6, create)!
    const duplicate = scene.acquire('sprite', 6, create)!
    const external = other.acquire('sprite', 6, create)!
    expect(first.value).toBe(duplicate.value)
    expect(external.value[0]).toBe(2)
    expect(scene.acquire('overflow', 6, create)).toBeUndefined()
    expect(allocated).toBe(2)
    cache.trim(5)
    first.release()
    first.release()
    expect(cache.stats()).toMatchObject({ bytes: 12, pinnedBytes: 12, overBudgetBytes: 7, denied: 1, hits: 1 })
    expect(duplicate.value[0]).toBe(1)
    duplicate.release()
    expect(freed).toEqual([1])
    expect(cache.stats()).toMatchObject({ bytes: 6, pinnedBytes: 6, overBudgetBytes: 1, evicted: 1 })
    other.dispose()
    external.release()
    expect(() => external.value).toThrow(/lease/)
    cache.dispose()
    expect(freed).toEqual([1, 2])
    expect(cache.stats()).toMatchObject({ bytes: 0, pinnedBytes: 0, disposed: 2, peakBytes: 12 })
  })

  it('evicts the least recently used idle key across scopes and expires from last release, not creation', () => {
    let time = 0
    const freed: string[] = []
    const cache = createRuntimeCache<{ id: string }>({
      now: () => time,
      budgetBytes: 8,
      idleMs: 5,
      dispose: item => freed.push(item.id),
    })
    const a = cache.scope()
    const b = cache.scope()
    a.acquire('a', 4, () => ({ id: 'a' }))!.release()
    b.acquire('b', 4, () => ({ id: 'b' }))!.release()
    time = 4
    const reused = a.acquire('a', 4, () => ({ id: 'wrong' }))!
    reused.release()
    const c = b.acquire('c', 4, () => ({ id: 'c' }))!
    expect(freed).toEqual(['b'])
    time = 8
    cache.trim()
    expect(cache.stats().bytes).toBe(8)
    time = 9
    expect(a.acquire('a', 4, () => ({ id: 'new' }))!.value.id).toBe('new')
    expect(freed).toEqual(['b', 'a'])
    expect(cache.stats()).toMatchObject({ evicted: 1, expired: 1, pinnedBytes: 8 })
    cache.dispose()
    expect(() => c.value).toThrow(/lease/)
  })

  it('does not retain phantom bytes when allocation or disposal fails', () => {
    const released: number[] = []
    const cache = createRuntimeCache<{ id: number }>({
      budgetBytes: 8,
      dispose({ id }) {
        released.push(id)
        if (id === 1) {
          throw new Error('lost context')
        }
      },
    })
    const scope = cache.scope()
    expect(() => scope.acquire('a', 8, () => {
      throw new Error('out of memory')
    })).toThrow('out of memory')
    expect(cache.stats().bytes).toBe(0)
    scope.acquire('a', 4, () => ({ id: 1 }))
    scope.acquire('b', 4, () => ({ id: 2 }))
    expect(() => cache.dispose()).toThrow('lost context')
    cache.dispose()
    expect(released).toEqual([1, 2])
    expect(cache.stats()).toMatchObject({ count: 0, bytes: 0, pinnedBytes: 0, disposed: 1 })
  })
})

describe('Runtime profiler', () => {
  it('retains the latest frames, measures repeated phases and replays recorded inputs at their original cadence', () => {
    let time = 100
    const profiler = createRuntimeProfiler({ capacity: 3, spikeMs: 10, now: () => time })
    const input = { dx: 0 }
    for (const dx of [30, 2, 1, 5]) {
      input.dx = dx
      profiler.begin()
      profiler.measure('physics', () => time += dx)
      profiler.measure('physics', () => time += dx)
      if (dx > 1) {
        profiler.measure('draw', () => time++)
      }
      profiler.end(input)
      time += 15
    }
    input.dx = -100
    expect(profiler.summary()).toMatchObject({ count: 3, p50: 5, p95: 11, p99: 11, spikes: [{ seq: 4, cpuMs: 11 }] })
    expect(profiler.summary('physics')).toMatchObject({ mean: 16 / 3, p50: 4, max: 10 })
    expect(profiler.summary('draw')).toMatchObject({ count: 2, mean: 1 })
    const replay = importRuntimeTrace(profiler.exportTrace())
    expect(replay.summary()).toEqual(profiler.summary())
    profiler.clear()
    expect(profiler.summary()).toMatchObject({ count: 0, p95: undefined, spikes: [] })
    let x = 0
    replay.playTo(19, frame => x += frame.values.dx)
    expect(x).toBe(2)
    replay.playTo(20, frame => x += frame.values.dx)
    replay.playTo(20, frame => x += frame.values.dx)
    expect(x).toBe(3)
    replay.playTo(37, frame => x += frame.values.dx)
    expect(x).toBe(8)
    expect(replay.done).toBe(true)
    replay.rewind()
    replay.playTo(0, frame => x += frame.values.dx)
    expect(x).toBe(10)
  })

  it('drops cancelled frames and refuses duplicate sequences or invalid phase data on import', () => {
    const profiler = createRuntimeProfiler({ now: () => 0 })
    profiler.begin()
    expect(() => profiler.measure('draw', () => {
      throw new Error('draw failed')
    })).toThrow('draw failed')
    profiler.cancel()
    profiler.begin()
    const frame = profiler.end()
    expect(profiler.frames()).toEqual([frame])
    const trace = (frames: unknown[]) => JSON.stringify({ version: 1, spikeMs: 10, frames })
    expect(() => importRuntimeTrace(trace([frame, frame]))).toThrow(/sequence/)
    expect(() => importRuntimeTrace(trace([{ ...frame, phases: { draw: -1 } }]))).toThrow(/field/)
  })
})

describe('Runtime worker snapshots', () => {
  it('bounds in-flight plus ready snapshots, reorders delivery and rejects old sessions at both ends', () => {
    let time = 10
    const requests: RuntimeStep<number>[] = []
    const replies: RuntimeReply[] = []
    const queue = createRuntimeSnapshotQueue<number>({
      bytes: 4,
      intervalMs: 10,
      now: () => time,
      send: request => requests.push(request),
    })
    let position = 0
    const handle = createRuntimeSnapshotHandler<number>((dx) => {
      time += 2
      position += dx
      return new Float32Array([position]).buffer
    }, reply => replies.push(reply), () => time)
    queue.step(3)
    expect(queue.step(40)).toBe(false)
    time = 100
    queue.step(4)
    handle({ message: requests[0] })
    expect(handle(requests[0])).toBe(false)
    handle({ data: requests[1] })
    queue.receive({ message: replies[1] })
    expect(queue.take()).toBeUndefined()
    expect(queue.receive(replies[1])).toBe(false)
    time = 115
    expect(queue.step(80)).toBe(false)
    expect(queue.stats()).toMatchObject({ inFlight: 1, ready: 1, bufferedBytes: 4, blocked: 1 })
    queue.receive({ data: replies[0] })
    expect(queue.step(90)).toBe(false)
    const first = queue.take()!
    expect(first).toMatchObject({ seq: 1, cpuMs: 2, roundTripMs: 105 })
    expect(new Float32Array(first.buffer)[0]).toBe(3)
    expect(new Float32Array(queue.take()!.buffer)[0]).toBe(7)
    queue.reset()
    queue.step(1)
    expect(queue.receive(replies[0])).toBe(false)
    handle(requests[2])
    expect(handle(requests[1])).toBe(false)
    queue.receive(replies[2])
    expect(new Float32Array(queue.take()!.buffer)[0]).toBe(8)
    queue.dispose()
    expect(queue.receive(replies[2])).toBe(false)
  })

  it('keeps the requested cadence through millisecond jitter without bursting after a stall', () => {
    let time = 0
    const requests: RuntimeStep<number>[] = []
    const queue = createRuntimeSnapshotQueue<number>({
      bytes: 1,
      now: () => time,
      intervalMs: 16.5,
      send: request => requests.push(request),
    })
    const handle = createRuntimeSnapshotHandler<number>(() => new ArrayBuffer(1), reply => queue.receive(reply))
    for (time of [0, 17, 33, 50, 300, 301, 317]) {
      if (queue.step(time)) {
        handle(requests[requests.length - 1])
        queue.take()
      }
    }
    expect(requests.map(request => request.input)).toEqual([0, 17, 33, 50, 300, 317])
  })

  it('fails closed on timeout, malformed buffers and simulation failures rather than queueing retries', () => {
    let time = 0
    const requests: RuntimeStep<number>[] = []
    const queue = createRuntimeSnapshotQueue<number>({
      bytes: 8,
      timeoutMs: 15,
      intervalMs: 0,
      now: () => time,
      send: request => requests.push(request),
    })
    queue.step(1)
    time = 15
    expect(() => queue.take()).toThrow(/timed out/)
    expect(() => queue.step(2)).toThrow(/timed out/)
    expect(queue.stats().inFlight).toBe(0)
    queue.reset()
    queue.step(3)
    const handle = createRuntimeSnapshotHandler<number>((value) => {
      if (value === 4) {
        throw new Error('simulation failed')
      }
      return new ArrayBuffer(4)
    }, queue.receive)
    expect(() => handle(requests[1])).toThrow(/Malformed/)
    queue.reset()
    queue.step(4)
    queue.step(5)
    expect(() => handle(requests[2])).toThrow(/simulation failed/)
    expect(handle(requests[3])).toBe(false)
    expect(queue.stats()).toMatchObject({ ready: 0, inFlight: 0 })
  })
})
