import { describe, expect, it, vi } from 'vitest'
import { createWebAudioOutput } from './output'

class TestBuffer {
  readonly data: Float32Array[]
  readonly sampleRate: number

  constructor(channels: number, frames: number, sampleRate: number) {
    this.data = Array.from({ length: channels }, () => new Float32Array(frames))
    this.sampleRate = sampleRate
  }

  getChannelData(channel: number) {
    return this.data[channel]
  }
}

class TestSource {
  buffer: TestBuffer | null = null
  onended: (() => void) | null = null
  connect = vi.fn<(destination: object) => void>()
  disconnect = vi.fn()
  start = vi.fn<(when: number) => void>()
  stop = vi.fn()
}

function host() {
  const sources: TestSource[] = []
  const context = {
    currentTime: 2,
    sampleRate: 48000,
    state: 'running',
    destination: {},
    close: vi.fn(),
    suspend: vi.fn(),
    resume: vi.fn(async () => { context.state = 'running' }),
    createBuffer: vi.fn((channels: number, frames: number, sampleRate: number) => new TestBuffer(channels, frames, sampleRate)),
    createBufferSource: vi.fn(() => {
      const node = new TestSource()
      sources.push(node)
      return node
    }),
  }
  return { context, sources }
}

const frames = 80

function mixer() {
  let frame = 0
  return {
    sampleRate: 8000,
    render: vi.fn((left: Float32Array, right: Float32Array) => {
      for (let i = 0; i < left.length; i++) {
        const sample = (++frame % 128) / 128
        left[i] = sample
        right[i] = -sample
      }
    }),
  }
}

describe('Web Audio output', () => {
  it('queues real stereo frames on the mixer clock and reuses only completed buffers', async () => {
    const { context, sources } = host()
    const mix = mixer()
    const output = createWebAudioOutput(mix, context, { blockSize: frames })
    const duration = frames / mix.sampleRate
    expect(output.running).toBe(false)
    expect(mix.render).not.toHaveBeenCalled()
    expect(sources).toHaveLength(0)
    await output.start()
    await output.start()
    expect(context.resume).not.toHaveBeenCalled()
    expect(output.running).toBe(true)
    expect(output.submittedFrames).toBe(frames * 3)
    expect(new Set(sources.map(node => node.buffer)).size).toBe(3)
    expect(sources[0].buffer!.data.map(channel => channel.slice(0, 4))).toEqual([
      Float32Array.of(1 / 128, 2 / 128, 3 / 128, 4 / 128),
      Float32Array.of(-1 / 128, -2 / 128, -3 / 128, -4 / 128),
    ])
    for (let i = 0; i < 9; i++) {
      const node = sources[i]
      expect(node.buffer!.sampleRate).toBe(mix.sampleRate)
      expect(node.buffer!.data[0][0]).toBe(((frames * i + 1) % 128) / 128)
      expect(node.buffer!.data[1][3]).toBe(-((frames * i + 4) % 128) / 128)
      expect(node.connect).toHaveBeenCalledExactlyOnceWith(context.destination)
      expect(node.start).toHaveBeenCalledOnce()
      expect(node.start.mock.calls[0][0]).toBeCloseTo(2 + i * duration, 10)
      context.currentTime = 2 + (i + 1.5) * duration
      const ended = node.onended!
      ended()
      ended()
      expect(node.disconnect).toHaveBeenCalledOnce()
      expect(node.stop).not.toHaveBeenCalled()
      expect(sources[i + 3]).not.toBe(node)
      expect(sources[i + 3].buffer).toBe(node.buffer)
      expect(sources.filter(source => !source.disconnect.mock.calls.length)).toHaveLength(3)
    }
    expect(context.createBuffer).toHaveBeenCalledTimes(3)
    expect(output.submittedFrames).toBe(frames * 12)
    output.dispose()
  })

  it('resynchronizes late completions without catch-up and ignores callbacks after a restart', async () => {
    const { context, sources } = host()
    const mix = mixer()
    const output = createWebAudioOutput(mix, context, { blockSize: frames })
    await output.start()
    context.currentTime = 80
    sources[0].onended!()
    expect(sources[3].start).toHaveBeenCalledExactlyOnceWith(80)
    expect(output.submittedFrames).toBe(frames * 4)
    const stale = sources[1].onended!
    output.stop()
    output.stop()
    expect(output.running).toBe(false)
    for (const node of sources.slice(1)) {
      expect(node.stop).toHaveBeenCalledOnce()
      expect(node.disconnect).toHaveBeenCalledOnce()
    }
    await output.start()
    stale()
    expect(sources[4].start).toHaveBeenCalledExactlyOnceWith(80)
    expect(sources[4].buffer).not.toBe(sources[1].buffer)
    expect(output.submittedFrames).toBe(frames * 7)
    output.dispose()
    output.dispose()
    await expect(output.start()).rejects.toThrow(/disposed/)
    expect(context.suspend).not.toHaveBeenCalled()
    expect(context.close).not.toHaveBeenCalled()
  })

  it('shares a pending resume, then resumes a suspended queue without rendering over it', async () => {
    const { context, sources } = host()
    const pending = Promise.withResolvers<void>()
    context.state = 'suspended'
    context.resume.mockReturnValueOnce(pending.promise)
    const output = createWebAudioOutput(mixer(), context)
    const first = output.start()
    const second = output.start()
    expect(output.running).toBe(false)
    expect(sources).toHaveLength(0)
    expect(context.resume).toHaveBeenCalledOnce()
    context.state = 'running'
    context.currentTime = 7
    pending.resolve()
    await Promise.all([first, second])
    expect(sources[0].start).toHaveBeenCalledExactlyOnceWith(7)
    context.state = 'suspended'
    expect(output.running).toBe(false)
    await output.start()
    expect(output.running).toBe(true)
    expect(context.resume).toHaveBeenCalledTimes(2)
    expect(sources).toHaveLength(3)
    output.dispose()
  })

  it('does not pass a cancelled resume failure to the next run or start after disposal', async () => {
    const { context, sources } = host()
    const onError = vi.fn()
    const output = createWebAudioOutput(mixer(), context, { onError })
    const old = Promise.withResolvers<void>()
    context.state = 'suspended'
    context.resume.mockReturnValueOnce(old.promise)
    const first = output.start()
    output.stop()
    await output.start()
    old.reject(new Error('old device'))
    await first
    expect(output.running).toBe(true)
    expect(sources).toHaveLength(3)
    expect(onError).not.toHaveBeenCalled()
    output.stop()
    const last = Promise.withResolvers<void>()
    context.state = 'suspended'
    context.resume.mockReturnValueOnce(last.promise)
    const pending = output.start()
    output.dispose()
    context.state = 'running'
    last.resolve()
    await pending
    expect(output.running).toBe(false)
    expect(sources).toHaveLength(3)
  })

  it('rejects startup failure and releases partially scheduled nodes without counting failed frames', async () => {
    const { context } = host()
    const output = createWebAudioOutput(mixer(), context, { blockSize: frames })
    const scheduled = new TestSource()
    const failed = new TestSource()
    const error = new Error('start failed')
    failed.start.mockImplementation(() => {
      throw error
    })
    context.createBufferSource.mockReturnValueOnce(scheduled).mockReturnValueOnce(failed)
    await expect(output.start()).rejects.toBe(error)
    expect(output.running).toBe(false)
    expect(output.submittedFrames).toBe(frames)
    expect(failed.disconnect).toHaveBeenCalledOnce()
    expect(scheduled.disconnect).toHaveBeenCalledOnce()
    expect(scheduled.stop).toHaveBeenCalledOnce()
    context.state = 'closed'
    await expect(output.start()).rejects.toThrow(/closed/)
    expect(context.resume).not.toHaveBeenCalled()
  })

  it('isolates a render failure from other users of the context and allows a clean restart', async () => {
    const { context, sources } = host()
    const mix = mixer()
    const onError = vi.fn()
    const output = createWebAudioOutput(mix, context, { blockSize: frames, onError })
    const other = createWebAudioOutput(mixer(), context)
    await output.start()
    await other.start()
    const error = new Error('render failed')
    mix.render.mockImplementationOnce(() => {
      throw error
    })
    const late = sources[1].onended!
    sources[0].onended!()
    late()
    expect(onError).toHaveBeenCalledExactlyOnceWith(error)
    expect(output.running).toBe(false)
    expect(output.submittedFrames).toBe(frames * 3)
    expect(sources[1].stop).toHaveBeenCalledOnce()
    expect(sources[2].stop).toHaveBeenCalledOnce()
    expect(other.running).toBe(true)
    expect(sources[3].stop).not.toHaveBeenCalled()
    await output.start()
    expect(output.submittedFrames).toBe(frames * 6)
    output.dispose()
    other.dispose()
  })

  it('aborts rather than recursively scheduling a host that ends inside start', async () => {
    const { context } = host()
    const node = new TestSource()
    node.start.mockImplementation(() => node.onended!())
    context.createBufferSource.mockReturnValueOnce(node)
    const output = createWebAudioOutput(mixer(), context)
    await expect(output.start()).rejects.toThrow(/synchronously/)
    expect(node.disconnect).toHaveBeenCalledOnce()
    expect(output.submittedFrames).toBe(0)
    expect(output.running).toBe(false)
  })

  it('stops early completion events from advancing the mixer indefinitely on a stalled clock', async () => {
    const { context, sources } = host()
    const onError = vi.fn()
    const output = createWebAudioOutput(mixer(), context, { blockSize: 800, onError })
    await output.start()
    for (let i = 0; i < 10 && output.running; i++) {
      sources[i].onended!()
    }
    expect(onError).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ message: expect.stringContaining('clock') }))
    expect(output.running).toBe(false)
    expect(sources.every(node => node.disconnect.mock.calls.length === 1)).toBe(true)
  })

  it('rejects invalid frame sizes and sampling rates before rendering', () => {
    const { context } = host()
    const mix = mixer()
    for (const blockSize of [0, 1, 1.5, 79, Number.NaN, 16385]) {
      expect(() => createWebAudioOutput(mix, context, { blockSize })).toThrow(/blockSize/)
    }
    for (const sampleRate of [7999, 44100.5, 192001]) {
      expect(() => createWebAudioOutput({ ...mix, sampleRate }, context)).toThrow(/sampleRate/)
    }
    expect(mix.render).not.toHaveBeenCalled()
  })
})
