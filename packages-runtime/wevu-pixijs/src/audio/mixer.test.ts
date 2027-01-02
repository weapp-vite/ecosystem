import type { AudioClip, AudioMixer } from './mixer'
import { describe, expect, it } from 'vitest'
import { createAudioMixer } from './mixer'

const rate = 8000
const seconds = (frames: number) => frames / rate
function mono(...data: number[]): AudioClip {
  return { sampleRate: rate, channels: [Float32Array.from(data)] }
}
const steady = mono(1)
function block(mixer: AudioMixer, count: number) {
  const left = new Float32Array(count)
  const right = new Float32Array(count)
  mixer.render(left, right)
  return { left: Array.from(left), right: Array.from(right) }
}

describe('audio mixing', () => {
  it('routes through nested buses, keeps siblings independent and times mute in samples', () => {
    const m = createAudioMixer({ sampleRate: rate })
    const fx = m.createBus('fx')
    const hits = m.createBus('hits', fx)
    const other = m.createBus('ambience')
    const hit = m.play(mono(1, 0.5, 0.25, 0.125), { bus: hits, pan: -1, volume: 0.5, loop: true })!
    m.play(steady, { bus: other, loop: true, pan: -1, volume: 0.5 })
    m.master.setVolume(0.5)
    fx.setVolume(0.5)
    hits.setVolume(0.5)
    expect(block(m, 1).left).toEqual([0.3125])
    fx.setMuted(true)
    expect(block(m, 1).left).toEqual([0.25])
    fx.setMuted(false)
    expect(block(m, 1).left).toEqual([0.265625])
    fx.stopAll()
    expect(hit.state).toBe('stopped')
    expect(m.activeVoices).toBe(1)
    expect(block(m, 1).left).toEqual([0.25])
  })

  it('interpolates at the requested sample rate including the loop boundary', () => {
    const m = createAudioMixer({ sampleRate: 2 * rate })
    const voice = m.play(mono(0, 1), { loop: true, pan: -1 })!
    expect(block(m, 6).left).toEqual([0, 0.5, 1, 0.5, 0, 0.5])
    expect(voice.time).toBeCloseTo(1 / rate, 8)
    voice.pause()
    expect(block(m, 3).left).toEqual([0, 0, 0])
    voice.resume()
    expect(block(m, 1).left).toEqual([1])
    voice.stop()
    const fast = m.play(mono(1, 0.5, -1), { pan: -1, rate: 4 })!
    expect(block(m, 3).left).toEqual([1, -1, 0])
    expect(fast.state).toBe('ended')
  })

  it('retires a resampled source at its exact boundary even across unequal block sizes', () => {
    const m = createAudioMixer({ sampleRate: 48000, maxVoices: 1 })
    const first = m.play(steady, { pan: -1, priority: 8 })!
    expect(block(m, 5).left).toEqual([1, 1, 1, 1, 1])
    expect(first.state).toBe('playing')
    expect(block(m, 1).left).toEqual([1])
    expect(first.state).toBe('ended')
    expect(first.time).toBe(1 / 8000)
    const next = m.play(mono(-1), { pan: -1, loop: true })!
    expect(block(m, 6).left).toEqual([-1, -1, -1, -1, -1, -1])
    expect(next.time).toBe(0)
    expect(m.rejections).toBe(0)
  })

  it('clips only the final sum and preserves distinct stereo input channels', () => {
    const m = createAudioMixer({ sampleRate: rate })
    const clip: AudioClip = { sampleRate: rate, channels: [Float32Array.of(0.75, 0.8), Float32Array.of(-0.75, -0.8)] }
    m.play(clip)
    m.play(clip)
    m.play(mono(-1), { pan: -1 })
    const result = block(m, 3)
    expect(result.left).toEqual([0.5, 1, 0])
    expect(result.right).toEqual([-1, -1, 0])
    expect(m.clippedFrames).toBe(2)
    expect(m.peakLeft).toBe(1)
    expect(m.peakRight).toBe(1)
    expect(m.activeVoices).toBe(0)
  })

  it('updates equal-power pan, listener yaw, distance and height between blocks', () => {
    const m = createAudioMixer({ sampleRate: rate })
    const source = { x: 2, y: 0 }
    const voice = m.play(steady, { loop: true, position: source, near: 1, far: 3 })!
    source.x = -2
    const atRight = block(m, 1)
    expect(atRight.right[0]).toBeCloseTo(0.5)
    expect(atRight.left[0]).toBeCloseTo(0)
    m.setListener({ x: 0, y: 0 }, Math.PI)
    expect(block(m, 1).left[0]).toBeCloseTo(0.5)
    voice.setPosition({ x: 0, y: 0, z: 3 })
    expect(block(m, 2)).toEqual({ left: [0, 0], right: [0, 0] })
    voice.setPosition({ x: 0, y: 0 })
    expect(block(m, 1).left[0]).toBeCloseTo(Math.SQRT1_2)
    voice.setPan(-1)
    voice.setPosition()
    expect(block(m, 1).left).toEqual([1])
  })

  it('keeps fades continuous across uneven blocks, retargets current gain and stops exactly at zero', () => {
    const m = createAudioMixer({ sampleRate: rate })
    const v = m.play(steady, { loop: true, pan: -1, fadeIn: seconds(4) })!
    expect(block(m, 2).left).toEqual([0, 0.25])
    v.fadeTo(0, seconds(2))
    expect(block(m, 1).left).toEqual([0.5])
    expect(block(m, 2).left).toEqual([0.25, 0])
    v.setVolume(1)
    m.master.fadeTo(0.5, seconds(2))
    expect(block(m, 2).left).toEqual([1, 0.75])
    v.stop(seconds(2))
    expect(v.state).toBe('releasing')
    expect(block(m, 4).left).toEqual([0.5, 0.25, 0, 0])
    expect(v.state).toBe('stopped')
    expect(m.activeVoices).toBe(0)
  })

  it('crossfades on the same bus and protects the old source if there is no free channel', () => {
    const m = createAudioMixer({ sampleRate: rate, maxVoices: 2 })
    const group = m.createBus('waves')
    const v = m.play(steady, { bus: group, loop: true, pan: -1 })!
    const other = m.play(steady, { loop: true, priority: 9 })!
    expect(m.crossfade(v, steady, 1)).toBeUndefined()
    expect(v.state).toBe('playing')
    expect(m.rejections).toBe(1)
    other.stop()
    const incoming = m.crossfade(v, steady, seconds(4), { pan: 1 })!
    expect(incoming.bus).toBe(group)
    const result = block(m, 5)
    expect(result.left.slice(0, 4)).toEqual([1, 0.75, 0.5, 0.25])
    expect(result.right).toEqual([0, 0.25, 0.5, 0.75, 1])
    expect(v.state).toBe('stopped')
    expect(incoming.state).toBe('playing')
  })

  it('reuses only retired slots without reviving their old handles or positions', () => {
    const m = createAudioMixer({ sampleRate: rate, maxVoices: 1 })
    const ended = m.play(steady)!
    block(m, 1)
    const prior = m.play(steady, { position: { x: 200, y: 0 }, loop: true })!
    const now = m.play(steady, { loop: true, pan: -1 })!
    prior.stop()
    ended.setVolume(0)
    prior.setPosition({ x: 100, y: 0 })
    expect(ended.state).toBe('ended')
    expect(ended.time).toBe(seconds(1))
    expect(prior.state).toBe('stolen')
    expect(block(m, 1).left).toEqual([1])
    expect(m.steals).toBe(1)
    expect(m.poolSize).toBe(1)
    expect(m.reuses).toBe(2)
    const replacement = m.crossfade(now, mono(-1), 0, { pan: -1 })!
    expect(now.state).toBe('stopped')
    expect(block(m, 1).left).toEqual([-1])
    expect(replacement.state).toBe('playing')
    m.dispose()
    m.dispose()
    expect(replacement.state).toBe('stopped')
    expect(m.poolSize).toBe(0)
    expect(() => m.play(steady)).toThrow(/disposed/)
  })

  it('keeps user pause independent of host focus and unregisters the exact listener pair', () => {
    const begin = new Set<() => void>()
    const end = new Set<() => void>()
    const m = createAudioMixer({ sampleRate: rate, interruptionHost: {
      onAudioInterruptionBegin: cb => begin.add(cb),
      offAudioInterruptionBegin: cb => begin.delete(cb),
      onAudioInterruptionEnd: cb => end.add(cb),
      offAudioInterruptionEnd: cb => end.delete(cb),
    } })
    const v = m.play(steady, { loop: true, pan: -1, fadeIn: seconds(2) })!
    block(m, 1)
    begin.forEach(cb => cb())
    expect(block(m, 12).left.every(v => v === 0)).toBe(true)
    m.pause()
    end.forEach(cb => cb())
    expect(m.paused).toBe(true)
    expect(m.renderedFrames).toBe(1)
    m.resume()
    expect(block(m, 1).left[0]).toBe(0.5)
    expect(v.volume).toBe(1)
    m.dispose()
    expect(begin.size + end.size).toBe(0)
  })

  it('rejects malformed requests before displacing existing voices or altering caller memory', () => {
    const m = createAudioMixer({ sampleRate: rate, maxVoices: 1 })
    const foreign = createAudioMixer()
    const clip = mono(0.25, 0.5)
    const v = m.play(clip, { loop: true, pan: -1 })!
    expect(() => m.play(clip, { bus: foreign.master })).toThrow(/bus/)
    expect(() => m.crossfade(v, clip, 0, { volume: 4 })).toThrow()
    expect(() => m.play(clip, { position: { x: NaN, y: 0 } })).toThrow()
    expect(() => m.play(clip, { near: 1, far: 1 })).toThrow()
    expect(() => m.play(mono())).toThrow()
    const data = new Float32Array(4)
    expect(() => m.render(data.subarray(0, 2), data.subarray(1, 3))).toThrow()
    m.pause()
    expect(() => m.render(clip.channels[0], data.subarray(0, 2))).toThrow()
    m.resume()
    expect(m.steals).toBe(0)
    expect(block(m, 2).left).toEqual([0.25, 0.5])
  })
})
