import type { AudioClip, AudioVoice } from '@wevu/pixijs/audio'
import type { MiniGameAudioInterruptionHost } from '@wevu/pixijs/game'
import { createAudioMixer, encodeWav } from '@wevu/pixijs/audio'

export const rate = 24000
const turn = 2 * Math.PI

// 固定种子环境声和短脉冲，离线导出与实时播放使用同一批 PCM，不请求远程素材。
function texture(rain: boolean, seed: number) {
  const samples = new Float32Array(rate * 2)
  let slow = 0
  let faster = 0
  let drop = 0
  for (let i = 0; i < samples.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    const noise = seed / 2147483648 - 1
    const t = i / rate
    slow += 0.025 * (noise - slow)
    faster += 0.34 * (noise - faster)
    drop = noise > 0.993 ? 0.36 : drop * 0.991
    const sound = rain
      ? (noise - faster) * (0.16 + drop) + 0.08 * faster
      : (slow * 1.85 + faster * 0.12) * (0.48 - 0.32 * Math.cos(turn * t / 2))
    samples[i] = Math.min(1, Math.max(-1, sound)) * Math.min(1, i / 720, (samples.length - i - 1) / 720)
  }
  return samples
}
function ambience(rain: boolean): AudioClip {
  return { sampleRate: rate, channels: [texture(rain, 129), texture(rain, 857)] }
}
function impulse(): AudioClip {
  const signal = new Float32Array(Math.floor(rate * 0.48))
  for (let i = 0; i < signal.length; i++) {
    const t = i / rate
    const envelope = Math.min(1, 200 * t) * Math.exp(-11 * t) * Math.min(1, (signal.length - i - 1) / 120)
    signal[i] = envelope * (0.6 * Math.sin(turn * (840 * t - 450 * t * t)) + 0.12 * Math.sin(turn * 1770 * t))
  }
  return { sampleRate: rate, channels: [signal] }
}

let samples: { surf: AudioClip, rain: AudioClip, ping: AudioClip } | undefined
export function createHarbor(host?: MiniGameAudioInterruptionHost) {
  const sound = samples ??= { surf: ambience(false), rain: ambience(true), ping: impulse() }
  const mixer = createAudioMixer({ sampleRate: rate, maxVoices: 8, interruptionHost: host })
  const ambient = mixer.createBus('ambient')
  const signal = mixer.createBus('signal')
  const buses = [mixer.master, ambient, signal] as const
  const point = { x: -3, y: 0 }
  mixer.master.setVolume(0.7)
  ambient.setVolume(0.5)
  signal.setVolume(0.8)
  let rain = false
  let bed: AudioVoice | undefined
  let moving: AudioVoice | undefined
  function start() {
    mixer.resume()
    bed ??= mixer.play(rain ? sound.rain : sound.surf, { bus: ambient, loop: true, priority: 5, fadeIn: 0.25 })
  }
  function move(x: number, y: number) {
    point.x = x
    point.y = y
    moving?.setPosition(point)
  }
  function ping() {
    moving = mixer.play(sound.ping, { bus: signal, position: point, near: 1, far: 7 })
  }
  function change() {
    if (!bed) {
      return false
    }
    const incoming = mixer.crossfade(bed, rain ? sound.surf : sound.rain, 1, { loop: true, priority: 5 })
    if (!incoming) {
      return false
    }
    rain = !rain
    bed = incoming
    return true
  }
  function burst() {
    // 交错声像和播放速度，避免相同波形同相叠加。
    for (let i = 0; i < 12; i++) {
      mixer.play(sound.ping, { bus: signal, volume: 0.17, pan: (i % 5) / 2 - 1, rate: 0.78 + i * 0.053 })
    }
  }
  return {
    mixer,
    buses,
    point,
    get rain() { return rain },
    get fade() { return bed?.volume ?? 0 },
    start,
    move,
    ping,
    burst,
    change,
    stop() {
      mixer.master.stopAll()
      bed = moving = undefined
    },
  }
}

/** 用真实混音结果检测左右定位、静音、抢占和淡出，不依赖音频设备。 */
export function probeStereo() {
  const room = createHarbor()
  const { mixer, buses } = room
  const left = new Float32Array(480)
  const right = new Float32Array(480)
  try {
    room.start()
    buses[1].setMuted(true)
    room.move(-2, 0)
    room.ping()
    mixer.render(left, right)
    const l = mixer.peakLeft
    const leakR = mixer.peakRight
    room.move(2, 0)
    mixer.render(left, right)
    const r = mixer.peakRight
    const leakL = mixer.peakLeft
    buses[2].fadeTo(0, left.length / rate)
    mixer.render(left, right)
    mixer.render(left, right)
    const silent = !mixer.peakRight && !mixer.peakLeft
    room.burst()
    const passed = l > 0.05 && r > 0.05 && leakR < 1e-6 && leakL < 1e-6 && silent && mixer.activeVoices === 8 && mixer.steals === 6
    return { passed, left: l, right: r, silent, steals: mixer.steals }
  }
  finally {
    mixer.dispose()
  }
}

/** 六秒可复核的立体声试听：海浪、左中右定位、雨声交叉淡变、短促连发和总线淡出。 */
export function renderHarborWav() {
  const room = createHarbor()
  const { mixer } = room
  const left = new Float32Array(rate * 6)
  const right = new Float32Array(left.length)
  room.start()
  for (let i = 0; i < 300; i++) {
    if (i === 25 || i === 65 || i === 105) {
      room.move((i - 65) / 20, 0)
      room.ping()
    }
    if (i === 135) {
      room.change()
    }
    if (i === 205) {
      room.burst()
    }
    if (i === 245) {
      mixer.master.fadeTo(0, 0.95)
    }
    const at = i * 480
    mixer.render(left.subarray(at, at + 480), right.subarray(at, at + 480))
  }
  mixer.dispose()
  return encodeWav({ sampleRate: rate, channels: [left, right] })
}
