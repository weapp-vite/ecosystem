import type { AudioBus, AudioClip, AudioVoice, WebAudioOutput } from '@wevu/pixijs/audio'
import { createAudioMixer, createWebAudioOutput, decodeWav, encodeWav } from '@wevu/pixijs/audio'
import { expectError, expectType } from 'tsd'

const mixer = createAudioMixer({ sampleRate: 48000, maxVoices: 12 })
const fx = mixer.createBus('fx')
expectType<AudioBus>(mixer.createBus('world', fx))
const clip = decodeWav(new ArrayBuffer(0))
expectType<AudioClip>(clip)
expectType<Uint8Array>(encodeWav(clip))
const voice = mixer.play(clip, { bus: fx, loop: true, position: { x: 0, y: 1 } })
expectType<AudioVoice | undefined>(voice)
if (voice) {
  voice.setPosition({ x: 0, y: 1, z: 2 })
  expectType<AudioVoice | undefined>(mixer.crossfade(voice, clip, 0.5))
  expectError(mixer.crossfade(voice, clip, 0.5, { fadeIn: 2 }))
}
expectError(mixer.play(clip, { bus: 'fx' }))
expectError(mixer.play({ channels: [new Float64Array(8)], sampleRate: 48000 }))
expectError(mixer.setListener({ x: 2 }))
expectError(mixer.render(new Uint8Array(8), new Uint8Array(8)))
declare const context: AudioContext
expectType<WebAudioOutput>(createWebAudioOutput(mixer, context))
