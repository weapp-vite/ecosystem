import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import process from 'node:process'
import { decodeWav } from '@wevu/pixijs/audio'
import { createHarbor, probeStereo, rate, renderHarborWav } from '../benchmark/audio/harbor.ts'

const probe = probeStereo()
assert.equal(probe.passed, true)
const room = createHarbor()
room.start()
const { mixer } = room
const left = new Float32Array(480)
const right = new Float32Array(480)
function tick(times) {
  for (let i = 0; i < times; i++) {
    mixer.render(left, right)
  }
}
tick(20)
assert.ok(mixer.peakLeft > 0.01 && mixer.peakRight > 0.01)
assert.ok(room.change())
tick(25)
assert.ok(Math.abs(room.fade - 0.5) < 1e-6)
assert.equal(mixer.activeVoices, 2)
tick(25)
assert.equal(mixer.activeVoices, 1)
assert.equal(room.rain, true)
room.burst()
assert.equal(mixer.steals, 5)
assert.equal(mixer.poolSize, 8)
tick(40)
assert.equal(mixer.activeVoices, 1)
room.stop()
assert.equal(mixer.activeVoices, 0)
assert.equal(mixer.clippedFrames, 0)
mixer.dispose()
const wav = renderHarborWav()
const decoded = decodeWav(wav)
assert.equal(decoded.sampleRate, rate)
assert.equal(decoded.channels.length, 2)
assert.equal(decoded.channels[0].length, rate * 6)
function rms(samples, from, duration) {
  const data = samples.subarray(Math.round(rate * from), Math.round(rate * (from + duration)))
  return Math.sqrt(data.reduce((sum, sample) => sum + sample * sample, 0) / data.length)
}
const [l, r] = decoded.channels
assert.ok(rms(l, 0.5, 0.06) > rms(r, 0.5, 0.06) * 2)
assert.ok(rms(r, 2.1, 0.06) > rms(l, 2.1, 0.06) * 2)
assert.ok(Math.abs(rms(l, 1.3, 0.06) - rms(r, 1.3, 0.06)) < 0.02)
assert.ok(decoded.channels.every(channel => rms(channel, 5.96, 0.04) === 0))
if (process.argv[2]) {
  writeFileSync(process.argv[2], wav, { flag: 'wx' })
}
console.log(`Audio: ${decoded.channels.length} × ${rate} Hz, ${wav.length} B; L/C/R, crossfade, pool, silence OK`)
