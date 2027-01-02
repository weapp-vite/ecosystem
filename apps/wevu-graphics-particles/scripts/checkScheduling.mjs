import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { Worker } from 'node:worker_threads'
import { createProjection3D } from '@wevu/pixijs/3d'
import { createAdaptiveFilterQuality2D } from '@wevu/pixijs/effects'
import { createWasmDenseWorld3D } from '@wevu/pixijs/physics-wasm'
import { createPoseStreamDecoder3D, createPoseStreamEncoder3D, createPoseTransferPolicy3D, poseDeltaBytes3D } from '@wevu/pixijs/studio/simulation'
import { denseAnalyzer, denseHeat } from '../benchmark/denseAnalyzer.ts'
import { maxSteps, packRecording, unpackRecording } from '../benchmark/denseArchive.ts'
import { denseCamera } from '../benchmark/denseCamera.ts'
import { capacityTrial } from '../benchmark/denseCapacity.ts'
import { fixedWorld, loads, phaseCosts } from '../benchmark/denseDiagnostic.ts'
import { compareWarmup, denseEndurance, trialStep } from '../benchmark/denseEndurance.ts'
import { denseFeedback } from '../benchmark/denseFeedback.ts'
import { applyForce } from '../benchmark/denseForce.ts'
import { debugBytes, debugViews, densePlayback, denseProbe } from '../benchmark/denseProbe.ts'
import { loadRecording, saveRecording } from '../benchmark/denseStorage.ts'
import { denseTape, emptyTape, restoreRecording } from '../benchmark/denseTape.ts'
import { denseTimeline } from '../benchmark/denseTimeline.ts'
import { denseTouch } from '../benchmark/denseTouch.ts'
import { runDenseWorker } from '../benchmark/denseWorker.ts'
import { runEffectMotion } from '../benchmark/effectsMotion.ts'
import { graphicsSample, SamplingClockError, textureCycle } from '../benchmark/field/trialStats.ts'
import { frameDrivers, measure, pathLabel, planTrials, realtimeFrames } from '../benchmark/scheduling.ts'

test('effects count only sampled submissions, including stalls, and restore the original pose', () => {
  let tick
  let active = true
  let clock = 0
  const frames = []
  const driver = {
    name: '画布尾',
    start(fn) {
      tick = fn
      return () => {
        active = false
      }
    },
  }
  let result
  const intervals = []
  runEffectMotion(driver, (phase, ms) => {
    intervals.push(ms)
    frames.push(phase)
    clock += frames.length <= 16 ? 45 : 2
  }, () => clock, (report) => {
    result = report
  }, assert.fail)
  for (let i = 0; i < 136; i++) {
    clock += (i === 51 || i === 52) ? 38 : 14
    tick()
  }
  assert.equal(active, false)
  assert.equal(frames[45], 1)
  assert.equal(frames[105], -1)
  assert.equal(frames[135], 0)
  // 首次回调区分新一轮，后续只使用已完成帧的间隔，不能重复重置质量计数器。
  assert.deepEqual(intervals.slice(0, 3), [undefined, 0, 59])
  assert.deepEqual(intervals.slice(51, 55), [16, 40, 40, 16])
  assert.match(result, /120 帧 · 提交 61\.0 Hz/)
  assert.match(result, /16\.0\/16\.0\/40\.0 ms · 慢帧 2 · CPU 2\.00 ms/)
})

test('native frame cadence governs adaptive effects independently of host replay speed', () => {
  const quality = createAdaptiveFilterQuality2D()
  let tick
  const canvas = {
    requestAnimationFrame(cb) {
      tick = cb
      return 1
    },
    cancelAnimationFrame() { tick = undefined },
  }
  const driver = frameDrivers(canvas, Date.now).find(item => item.name === '画布尾')
  const scales = []
  let result
  // 离线回放可在同一毫秒内连续提交；实际帧节奏仍是 25 Hz，随后恢复至 62.5 Hz。
  runEffectMotion(driver, (_, ms) => {
    scales.push(quality.sample(ms ?? 0))
  }, () => 7, (report) => {
    result = report
  }, assert.fail)
  let stamp = 0
  for (let i = 0; i < 136; i++) {
    tick(stamp)
    stamp += i < 36 ? 40 : 16
  }
  assert.equal(tick, undefined)
  assert.deepEqual([scales[0], scales[12], scales[24], scales[83], scales[84], scales[132]], [1, 0.5, 0.25, 0.25, 0.5, 1])
  assert.match(result, /提交 49\.5 Hz · 帧时钟/)
  assert.match(result, /16\.0\/40\.0\/40\.0 ms · 慢帧 21 · CPU 0\.00 ms/)
})

test('a stale frame after cancellation or a WebGL error cannot draw into a replacement scene', () => {
  for (const loseContext of [false, true]) {
    let tick
    let renders = 0
    let failures = 0
    let active = true
    const driver = {
      name: '画布尾',
      start(fn) {
        tick = fn
        return () => {
          active = false
        }
      },
    }
    const cancel = runEffectMotion(driver, () => {
      renders++
      if (loseContext) {
        throw new Error('context lost')
      }
    }, () => 0, assert.fail, (error) => {
      assert.match(error.message, /context lost/)
      failures++
    })
    tick()
    if (!loseContext) {
      cancel()
    }
    tick()
    assert.equal(renders, 1)
    assert.equal(failures, Number(loseContext))
    assert.equal(active, false)
  }
})

test('rotates three paths per load on a single trailing canvas clock or the page clock', () => {
  const page = { name: '页面' }
  const canvas = { requestAnimationFrame: () => 1, cancelAnimationFrame() {} }
  const drivers = frameDrivers(canvas, Date.now, page)
  const trials = planTrials('P3-2', drivers)
  assert.deepEqual(trials.map(t => t.amount), [1000, 5000, 10000, 16384].flatMap(n => [n, n, n]))
  assert.ok(trials.every(t => t.driver === drivers.find(d => d.name === '画布尾')))
  assert.deepEqual(trials.map(t => t.path), [
    'instanced',
    'direct',
    'orbit',
    'direct',
    'orbit',
    'instanced',
    'orbit',
    'instanced',
    'direct',
    'instanced',
    'direct',
    'orbit',
  ])
  assert.ok(planTrials('P3-2', frameDrivers({}, Date.now, page)).every(t => t.driver === page))
  assert.equal(pathLabel('orbit', 'instanced'), 'GPU轨道')
  assert.equal(pathLabel('orbit', 'indexed'), '轨道回退')
})

test('legacy modes retain the scheduler sweep and paired instancing comparison', () => {
  const drivers = [{ name: '画布尾' }, { name: '定时尾' }, { name: '页面' }]
  const sweep = planTrials('P3-0', drivers)
  assert.ok(sweep.every(t => t.path === 'indexed'))
  assert.deepEqual(sweep.filter(t => t.amount === 5000).map(t => t.driver), [drivers[1], drivers[2], drivers[0]])
  assert.deepEqual(planTrials('P3-1', drivers).filter(t => t.amount === 1000).map(t => [t.driver.name, t.path]), [
    ['画布尾', 'instanced'],
    ['画布尾', 'indexed'],
    ['页面', 'indexed'],
    ['页面', 'instanced'],
  ])
})

test('pairs elapsed time with the preceding draw and excludes warmup', () => {
  let now = 100
  const tick = measure(() => now, (_, sample) => {
    const work = now === 100 ? 15 : now === 120 ? 4 : 8
    sample.orbit = sample.apply = sample.pack = sample.submit = work / 4
    now += work
  }, 20, 60)
  tick()
  now = 120
  tick()
  now = 140
  tick()
  now = 180
  assert.equal(tick(), '33.3 / 20.0 / 40.0 / 40.0 / 50.0% / 1.50 / 1.50 / 1.50 / 1.50 / 6.00 / 24.00 / 2')
})

test('weights physics counts by completed steps, excluding warmup and including catch-up', () => {
  let now = 100
  const stats = { steps: 0, candidatePairs: 0, contacts: 0 }
  const tick = measure(() => now, (_, sample) => {
    stats.steps = now === 100 ? 5 : now === 120 ? 1 : 3
    stats.candidatePairs = stats.steps * 20
    stats.contacts = stats.steps * 2
    sample.apply = stats.steps * 4
    now += sample.apply
  }, 20, 60, stats)
  tick()
  now = 120
  tick()
  now = 140
  tick()
  now = 180
  assert.deepEqual(tick().split(' / ').slice(-5), ['2.00', '20.00', '2.00', '4.00', '66.7'])
})

test('distinguishes leading, trailing and compensated requests and cancels pending callbacks', (t) => {
  let now = 0
  const requests = new Map()
  let id = 0
  function request(cb, delay = 16) {
    requests.set(id, { cb, at: now + delay })
    return id++
  }
  const cancel = handle => requests.delete(handle)
  t.mock.method(globalThis, 'setTimeout', request)
  t.mock.method(globalThis, 'clearTimeout', cancel)
  const drivers = frameDrivers({ requestAnimationFrame: request, cancelAnimationFrame: cancel }, () => now, {
    name: '页面',
    start: () => assert.fail('not a synthetic clock'),
  })
  for (const [name, expected] of [['定时首', 16], ['定时尾', 22], ['定时补偿', 16], ['画布首', 16], ['画布尾', 22]]) {
    now = 0
    const stop = drivers.find(driver => driver.name === name).start(() => {
      now += 6
    })
    const [handle, first] = requests.entries().next().value
    requests.delete(handle)
    now = first.at
    first.cb()
    const second = requests.values().next().value
    assert.equal(second.at - first.at, expected, name)
    stop()
    second.cb()
    assert.equal(requests.size, 0)
  }
})

function hands() {
  const input = denseTouch({ position: [0, 0, 5], target: [0, 0, 0] }, { width: 200, height: 100, left: 20, top: 30 }, () => {})
  input.shapes(new Float32Array([0.4, 0.4, 0.4, 1, 0.4, 0.4, 0.4, 1]))
  input.pose(new Float32Array([-1, 0, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 0, 1]))
  const a = { identifier: 3, clientX: 85, clientY: 80 }
  const b = { identifier: 8, x: 135, y: 50 }
  input.handle('start', { changedTouches: [a, b] })
  return { input, a, b }
}

test('two fingers keep their own bodies through reordering, crossing and partial cancellation', () => {
  const { input, a, b } = hands()
  input.handle('move', { changedTouches: [{ ...b, x: 65 }, { ...a, clientX: 155 }] })
  const [left, right] = input.take()
  assert.equal(left.id, 0)
  assert.equal(right.id, 1)
  const now = Date.now()
  const both = input.feedback(now, 1).used
  assert.ok(both > 0)
  assert.ok(left.target[0] > 0 && right.target[0] < 0)
  input.cancel({ changedTouches: [a] })
  assert.deepEqual(input.take().map(x => x.id), [1])
  const one = input.feedback(now, 1).used
  assert.ok(one > 0 && one < both)
  input.cancel()
  assert.equal(input.feedback(now, 1).used, 0)
  assert.equal(input.take(), undefined)
})

test('holding attracts locally, releasing stops it, and a tap is consumed exactly once', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 })
  const { input, a, b } = hands()
  input.handle('end', { changedTouches: [b] })
  assert.equal(input.take()[0].kind, 'burst')
  input.cancel({ changedTouches: [b] })
  const start = input.feedback(1000, 1).used
  assert.ok(start > 0)
  assert.equal(input.take(), undefined)
  t.mock.timers.tick(350)
  const [field] = input.take()
  assert.equal(field.kind, 'field')
  const module = new WebAssembly.Module(readFileSync(new URL(import.meta.resolve('@wevu/pixijs/dense3d-large.wasm'))))
  const world = createWasmDenseWorld3D(new WebAssembly.Instance(module))
  const bodies = [-1, 0, 5].map(x => world.add({ position: [x, 0, 0], radius: 0.3 }))
  world.start()
  const marks = new Uint8Array(3)
  assert.equal(applyForce(bodies, field, marks), 1)
  assert.deepEqual([...marks], [0, 1, 0])
  applyForce(bodies, { ...field, slot: 1 }, marks)
  assert.deepEqual([...marks], [0, 3, 0])
  assert.ok(bodies[1].velocity[0] < 0)
  assert.equal(bodies[2].velocity[0], 0)
  const drag = { ...field, kind: 'drag', target: [1000, 20, -500] }
  assert.equal(applyForce(bodies, drag), 1)
  assert.ok(Math.abs(Math.hypot(...bodies[0].velocity) - 6) < 1e-8)
  input.handle('end', { changedTouches: [a] })
  assert.equal(input.take(), undefined)
  assert.ok(input.feedback(1400, 1).used > 0)
  assert.equal(input.feedback(1500, 1).used, 0)
})

test('interpolated grip follows the body, field contracts and the impact expands before all effects expire', () => {
  const fx = denseFeedback(360, createProjection3D(360, 360))
  fx.pose(new Float32Array([-1, 0, 0, 0, 0, 0, 1]))
  fx.pose(new Float32Array([1, 0, 0, 0, 0, 0, 1]))
  function extent(now, mode) {
    const frame = fx.begin(now, 0.5)
    if (mode === 'field') {
      fx.grip(0, 0, 180, 180, [0, 0, 0], 0)
    }
    else if (mode === 'hold') {
      fx.grip(0, 0, 180, 180, undefined, 0)
    }
    let radius = 0
    for (let i = 0; i < frame.used; i += 4) {
      radius = Math.max(radius, Math.abs(frame.vertices[i]))
    }
    return radius
  }
  assert.ok(extent(0, 'hold') < 0.1)
  assert.ok(extent(50, 'field') > extent(300, 'field'))
  fx.burst(0, 0, 400)
  assert.ok(extent(430) < extent(610))
  fx.trace(1, 80, 90, 120, 110, 870)
  const marks = new Uint8Array([2])
  const frame = fx.begin(900, 1, marks.buffer)
  assert.ok(frame.used > 0 && frame.strength === 1)
  assert.equal(fx.begin(1040, 1).strength < 1, true)
  assert.equal(extent(1300), 0)
  assert.equal(frame.mask, undefined)
})

const viewport = { width: 360, height: 300, left: 12, top: 25 }
function orbitScene() {
  const camera = { position: [31, 16, 17], target: [5, 5, 10] }
  const orbit = denseCamera(camera, viewport)
  function distance() {
    return Math.hypot(...camera.position.map((v, i) => v - camera.target[i]))
  }
  return { camera, orbit, distance }
}

test('pinch keeps the off-center anchor under the moving midpoint despite finger reordering', () => {
  const { camera, orbit, distance } = orbitScene()
  const initial = distance()
  const normal = camera.position.map((v, i) => v - camera.target[i])
  const anchor = createProjection3D(360, 360, camera).unprojectToPlane(150, 144, { point: camera.target, normal })
  const a = { identifier: 4, x: 100, y: 120 }
  const b = { identifier: 9, x: 200, y: 120 }
  orbit.handle('start', { changedTouches: [a, b] })
  const moved = { ...a, x: 70, y: 140 }
  orbit.handle('move', { changedTouches: [{ ...b, x: 270, y: 140 }, moved] })
  const point = createProjection3D(360, 360, camera).project(anchor)
  assert.ok(Math.abs(point.x - 170) < 1e-6 && Math.abs(point.y - 168) < 1e-6)
  assert.ok(Math.abs(distance() - initial / 2) < 1e-6)
  const before = camera.position.slice()
  orbit.handle('end', { changedTouches: [b] })
  orbit.handle('move', { changedTouches: [moved] })
  assert.deepEqual(camera.position, before)
  orbit.handle('cancel', {})
  orbit.reset()
  assert.deepEqual(camera.position, [31, 16, 17])
  assert.deepEqual(camera.target, [5, 5, 10])
})

test('orbit coasts by elapsed time without changing radius, stops on press and respects cancellation', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 })
  const { camera, orbit, distance } = orbitScene()
  const radius = distance()
  const a = { identifier: 2, clientX: 150, clientY: 155 }
  orbit.handle('start', { changedTouches: [a] })
  t.mock.timers.tick(16)
  orbit.handle('move', { changedTouches: [{ ...a, clientX: 200 }] })
  const moved = camera.position.slice()
  orbit.handle('end', { changedTouches: [a] })
  t.mock.timers.tick(40)
  orbit.advance(Date.now())
  assert.notDeepEqual(camera.position, moved)
  assert.ok(Math.abs(distance() - radius) < 1e-8)
  orbit.handle('start', { changedTouches: [a] })
  const stopped = camera.position.slice()
  assert.equal(orbit.advance(1100), false)
  assert.deepEqual(camera.position, stopped)
  orbit.handle('move', { changedTouches: [{ ...a, clientY: 9999 }] })
  orbit.handle('cancel', {})
  orbit.advance(1150)
  assert.equal(orbit.advance(1200), false)
  assert.ok(Math.hypot(camera.position[0] - 5, camera.position[2] - 10) > 0)
})

test('camera input cannot apply impulses and picking uses the rotated interpolated pose on return', () => {
  const { camera } = orbitScene()
  const input = denseTouch(camera, viewport, () => {})
  input.shapes(new Float32Array([0.3, 0.3, 0.3, 1]))
  input.setMode('camera')
  input.pose(new Float32Array([4, 5, 12, 0, 0, 0, 1]))
  input.pose(new Float32Array([6, 5, 12, 0, 0, 0, 1]))
  input.submitted(0.5, 0, 0)
  const a = { identifier: 1, x: 180, y: 150 }
  input.handle('start', { changedTouches: [a] })
  input.handle('move', { changedTouches: [{ ...a, x: 270 }] })
  assert.equal(input.take(), undefined)
  input.setMode('bodies')
  const p = createProjection3D(360, 360, camera).project([5, 5, 12])
  input.handle('start', { changedTouches: [{ ...a, x: p.x, y: p.y * 300 / 360 }] })
  assert.equal(input.highlight(Date.now(), 0), 0)
  input.setMode('camera')
  assert.equal(input.highlight(Date.now(), 0), -1)
  assert.equal(input.take(), undefined)
})

test('resizing discards active grips but picks the interpolated pose in the resized, scrolled canvas', () => {
  const rect = { width: 360, height: 300, left: 20, top: 30 }
  const input = denseTouch({ position: [0, 0, 5], target: [0, 0, 0] }, rect, () => {})
  input.shapes(new Float32Array([0.2, 0.2, 0.2, 1]))
  input.pose(new Float32Array([-1, 0, 0, 0, 0, 0, 1]))
  input.pose(new Float32Array([1, 0, 0, 0, 0, 0, 1]))
  input.submitted(0.5, 0, 0)
  const hit = (clientX, clientY) => input.handle('start', { changedTouches: [{ identifier: 7, clientX, clientY }] })
  hit(200, 180)
  assert.equal(input.highlight(Date.now(), 0), 0)
  Object.assign(rect, { width: 600, height: 480, top: -35 })
  input.resize()
  assert.equal(input.highlight(Date.now(), 0), -1)
  assert.equal(input.take(), undefined)
  hit(200, 180)
  assert.equal(input.highlight(Date.now(), 0), -1)
  hit(320, 205)
  assert.equal(input.highlight(Date.now(), 0), 0)
  input.setMode('follow')
  input.follow(0)
  input.resize()
  assert.equal(input.focus, 0)
  assert.deepEqual(input.advanceCamera(0, 0.5).target, [0, 0, 0])
})

test('section picks the exposed layer; following centers the interpolated target and leaves physics alone', () => {
  const camera = { position: [10, 0, 0], target: [0, 0, 0] }
  const input = denseTouch(camera, viewport, () => {})
  const tap = { changedTouches: [{ identifier: 1, x: 180, y: 150 }] }
  input.shapes(new Float32Array([0.5, 0.5, 0.5, 1, 0.5, 0.5, 0.5, 0]))
  input.pose(new Float32Array([6, 0, 0, 0, 0, 0, 1, 2, 0, 0, 0, 0, 0, 1]))
  input.handle('start', tap)
  assert.equal(input.highlight(Date.now(), 0), 0)
  input.section(5)
  input.handle('start', tap)
  assert.equal(input.highlight(Date.now(), 0), 1)
  input.setMode('follow')
  input.handle('start', tap)
  assert.equal(input.highlight(Date.now(), 0), 1)
  input.pose(new Float32Array([6, 0, 0, 0, 0, 0, 1, 2, 4, 0, 0, 0, 0, 1]))
  const view = input.advanceCamera(Date.now(), 0.25)
  assert.deepEqual(view.target, [2, 1, 0])
  assert.deepEqual(view.position, [7, 1, 0])
  assert.equal(input.take(), undefined)
  input.setMode('camera')
  assert.deepEqual(input.advanceCamera(Date.now(), 1).target, [0, 0, 0])
  assert.equal(input.feedback(Date.now(), 1).maxX, 5)
})

test('lens follows the captured finger across the viewport and debug data cannot survive disabling', () => {
  const { input, a, b } = hands()
  input.setMode('lens')
  input.handle('start', { changedTouches: [a] })
  const lens = input.feedback(1, 0).lens
  assert.equal(lens.x, 0.325)
  assert.equal(lens.y, 0.5)
  assert.ok(lens.left > 0.5)
  input.handle('move', { changedTouches: [b, { ...a, clientX: 170 }] })
  input.setDebug(true)
  const pose = new Float32Array([-1, 0, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 0, 1])
  const hits = new Uint8Array([0, 2])
  input.pose(pose, hits)
  const frame = input.feedback(2, 1)
  assert.deepEqual(frame.contacts, hits)
  assert.equal(frame.lens.x, 0.75)
  assert.ok(frame.lens.left < 0.5)
  assert.equal(input.take(), undefined)
  input.setDebug(false)
  input.pose(pose, hits)
  input.setMode('bodies')
  assert.equal(input.feedback(3, 1).contacts, undefined)
  assert.equal(input.feedback(3, 1).lens, undefined)
})

test('pause drains the outstanding step, each click admits one step and resume cannot replay idle time', () => {
  const frames = []
  const playback = densePlayback((seq, n) => frames.push([seq, n]))
  playback.displayed(1, 14, 17)
  playback.pause(true)
  playback.displayed(2, 15, 18)
  assert.deepEqual(frames.at(-1), [15, 18])
  assert.equal(playback.allow(true), false)
  playback.step()
  playback.step()
  assert.equal(playback.allow(false), true)
  assert.equal(playback.allow(true), true)
  assert.equal(playback.allow(true), false)
  playback.tune({ gravity: 12, restitution: 0.5, friction: 0.3 })
  playback.pause(false)
  assert.equal(playback.takeParameters().gravity, 12)
  assert.equal(playback.allow(false), false)
  assert.equal(playback.allow(true), true)
  playback.tune({ gravity: 30, restitution: 0, friction: 1 })
  playback.close()
  assert.equal(playback.takeParameters(), undefined)
})

test('follow flips the normal toward the selected body, overlays follow the view and disappear on exit', () => {
  const input = denseTouch({ position: [0, 0, 5], target: [0, 0, 0] }, viewport, () => {})
  const sample = denseProbe([{ velocity: [0, 2, 0] }], 1)
  const points = new Float32Array([1, 0, 1, -0.5, 0, 0, -1, 0, 0])
  input.shapes(new Float32Array([0.5, 0.5, 0.5, 1]))
  input.setDebug(true)
  input.pose(new Float32Array([0, 0, 0, 0, 0, 0, 1]))
  input.setMode('follow')
  input.handle('start', { changedTouches: [{ identifier: 2, x: 180, y: 150 }] })
  input.resample(sample(points, input.focus))
  input.advanceCamera(10, 1)
  input.setLayers(2)
  const arrows = input.feedback(10, 1).annotations
  assert.ok(arrows.vertices[arrows.used - 4] > arrows.vertices[0])
  input.setLayers(4)
  const speed = input.feedback(11, 1).annotations
  assert.ok(speed.vertices[speed.used - 3] > speed.vertices[1])
  const revision = speed.vertexVersion
  assert.equal(input.advanceCamera(20000, 1), undefined)
  assert.equal(input.feedback(20000, 1).annotations.vertexVersion, revision)
  input.setLayers(1)
  const dots = input.feedback(12, 1).annotations
  assert.ok(dots.vertices[0] < 0)
  input.setDebug(false)
  assert.equal(input.feedback(13, 1).annotations, undefined)
})

function finishReplay(task) {
  let result = task.next()
  while (!result.done) {
    result = task.next()
  }
  return result.value
}

test('replaying forces and tuning recovers exact WASM poses, contacts and live continuation across keyframes', () => {
  const module = new WebAssembly.Module(readFileSync(new URL(import.meta.resolve('@wevu/pixijs/dense3d-large.wasm'))))
  const world = createWasmDenseWorld3D(new WebAssembly.Instance(module))
  world.add({ mass: 0, position: [0, -1, 0], halfSize: [30, 1, 30] })
  const bodies = [0, 1, 2].map(x => world.add({ position: [x, 2, 0], radius: 0.48, velocity: [1 - x, -4, 0] }))
  const stream = world.instanceStream(1, 'pose')
  const hits = world.contactCounts(true)
  const points = world.contactPoints(true)
  function simulate(input, dynamics) {
    if (dynamics) {
      world.setDynamics(-dynamics.gravity, dynamics.restitution, dynamics.friction)
    }
    for (const action of input ?? []) {
      applyForce(bodies, action)
    }
    world.advance(1 / 60)
    return world.stats.contacts
  }
  const tape = denseTape(stream.buffer, points, 1, simulate)
  const saved = []
  const capture = () => [stream.slice(), hits.slice(), points.slice(0, 1 + 8 * points[0]), ...bodies.map(b => b.velocity.slice())]
  for (let i = 0; i <= 125; i++) {
    const input = i === 12 || i === 77 ? [{ kind: 'drag', id: 0, target: [1, 4, 1] }] : undefined
    const dynamics = i === 9 ? { gravity: 8, restitution: 0.8, friction: 0.2 } : undefined
    tape.append(i + 18, simulate(input, dynamics), input, dynamics)
    if (i === 33) {
      finishReplay(tape.control({ type: 'mark' }, -1))
    }
    saved.push(capture())
  }
  finishReplay(tape.control({ type: 'finish' }, -1))
  simulate()
  const continued = capture()
  for (const index of [0, 12, 17, 57, 33, 60, 81, 124, 4, 0]) {
    finishReplay(tape.control({ type: 'seek', index }, -1))
    assert.deepEqual(capture(), saved[index])
  }
  finishReplay(tape.control({ type: 'jump', key: true, delta: 1 }, -1))
  assert.equal(tape.current.step, 51)
  finishReplay(tape.control({ type: 'leave' }, -1))
  assert.deepEqual(capture(), saved[125])
  simulate()
  assert.deepEqual(capture(), continued)
})

test('contact lifecycle deduplicates manifold corners, swapped order, wall contacts and incomplete captures', () => {
  const data = new Float32Array(50)
  const tape = denseTape(data.buffer, data, 1, () => assert.fail('all test frames have snapshots'))
  function record(step, pairs, count) {
    data[0] = pairs.length
    pairs.forEach((ids, i) => data.set(ids, 1 + i * 8))
    tape.append(step, count)
  }
  record(1, [[1, 0], [1, 0]], 1)
  record(2, [[0, 1], [2, 3]], 2)
  const active = tape.summary(-1)
  assert.deepEqual([active.begin, active.stay, active.end], [1, 1, 0])
  assert.equal(active.pair, '#2 ↔ #3 · 1/1')
  assert.equal(tape.summary(0).begin, 0)
  finishReplay(tape.control({ type: 'event', kind: 'stay' }, 0))
  assert.match(tape.summary(0).pair, /左墙 ↔ #1/)
  record(3, [[3, 2]], 1)
  assert.equal(tape.summary(0).end, 1)
  assert.equal(tape.summary(1).stay, 1)
  record(4, [], 1)
  assert.equal(tape.summary(-1).end, 0)
  assert.match(tape.summary(-1).notice, /截断/)
})

test('timeline coalesces slider motion and stops at the end instead of replaying idle time', () => {
  const seen = []
  const reel = denseTimeline((state, playing) => seen.push([state.index, playing]))
  const clip = { ...emptyTape(), mode: 'replay', index: 9, length: 9 }
  reel.displayed(0, clip)
  reel.play()
  assert.deepEqual(reel.next(1, false), { type: 'seek', index: 0 })
  reel.command({ type: 'seek', index: 1 })
  reel.command({ type: 'seek', index: 8 })
  reel.displayed(2, { ...clip, index: 0 })
  assert.deepEqual(reel.next(3, false), { type: 'seek', index: 8 })
  reel.displayed(5, { ...clip, index: 8 })
  reel.play()
  assert.deepEqual(reel.next(60000, false), { type: 'seek', index: 9 })
  reel.displayed(60001, clip)
  assert.deepEqual(seen.at(-1), [9, false])
  assert.equal(reel.next(90000, false), undefined)
})

test('recording stops after five simulated minutes and limits manual snapshots independently of automatic ones', () => {
  const data = new Float32Array(3)
  const tape = denseTape(data.buffer, data, 0, () => {
    data[1]++
    return 0
  })
  for (let step = 0; step <= 18000; step++) {
    data[1] = step
    tape.append(step, 0)
    if (step === 7 || step === 30 || step === 92) {
      finishReplay(tape.control({ type: 'mark' }, -1))
    }
  }
  const state = tape.summary(-1)
  assert.equal(state.mode, 'replay')
  assert.equal(state.keys, 303)
  assert.equal(state.canMark, false)
  finishReplay(tape.control({ type: 'jump', key: true, delta: -1 }, -1))
  assert.equal(data[1], 17940)
  finishReplay(tape.control({ type: 'seek', index: -1 }, -1))
  assert.equal(data[1], 0)
  finishReplay(tape.control({ type: 'jump', key: true, delta: 1 }, -1))
  assert.equal(data[1], 7)
})

test('a seek during replay keeps later single-step clicks ordered instead of dropping them', () => {
  const view = []
  const reel = denseTimeline(state => view.push(state.index))
  const clip = { ...emptyTape(), mode: 'replay', index: 12, length: 12 }
  reel.displayed(1, clip)
  reel.command({ type: 'seek', index: 4 })
  reel.command({ type: 'offset', delta: -1 })
  reel.command({ type: 'offset', delta: -1 })
  let index = 12
  for (let i = 0; i < 3; i++) {
    const action = reel.next(i + 5, false)
    index = action.type === 'seek' ? action.index : index + action.delta
    reel.displayed(i + 5, { ...clip, index })
  }
  assert.deepEqual(view, [12, 4, 3, 2])
})

test('portable replay reproduces pre-record input, exact transforms, a manual key and late events in a fresh kernel', () => {
  const kernel = new WebAssembly.Module(readFileSync(new URL(import.meta.resolve('@wevu/pixijs/dense3d-large.wasm'))))
  function scene() {
    const world = createWasmDenseWorld3D(new WebAssembly.Instance(kernel))
    world.add({ mass: 0, position: [0, -1, 0], halfSize: [30, 1, 30] })
    const bodies = [0, 1, 2].map(x => world.add({ position: [x, 2, 0], radius: 0.48, velocity: [1 - x, -4, 0] }))
    const stream = world.instanceStream(1, 'pose')
    const points = world.contactPoints(true)
    function simulate(input, params) {
      if (params) {
        world.setDynamics(-params.gravity, params.restitution, params.friction)
      }
      for (const action of input ?? []) {
        applyForce(bodies, action)
      }
      world.advance(1 / 60)
      return world.stats.contacts
    }
    return { simulate, stream, points }
  }
  const first = scene()
  const tape = denseTape(first.stream.buffer, first.points, 1, first.simulate, first.stream)
  const commands = new Map()
  let pose
  for (let i = 1; i <= maxSteps + 28; i++) {
    const dynamics = i === 2 ? { gravity: 8, restitution: 0.81, friction: 0.05 } : undefined
    const input = i === 5 || (i >= 135 && i <= 185) ? [{ id: 1, kind: 'drag', slot: 0, target: [1.35, Math.PI, -0.23] }] : undefined
    if (dynamics || input) {
      commands.set(i, { dynamics, input })
    }
    const count = first.simulate(input, dynamics)
    if (i >= 28) {
      tape.append(i, count, input, dynamics)
    }
    if (i === 150) {
      finishReplay(tape.control({ type: 'mark' }, -1))
    }
    if (i === 17745) {
      pose = first.stream.slice()
    }
  }
  finishReplay(tape.control({ type: 'finish' }, -1))
  finishReplay(tape.control({ type: 'seek', index: 17717 }, -1))
  const code = tape.archive(3, commands)
  const second = scene()
  const restored = finishReplay(restoreRecording(unpackRecording(code, 3), second.stream, second.points, 1, second.simulate))
  assert.deepEqual(second.stream, pose)
  assert.equal(restored.summary(-1).length, 18000)
  assert.deepEqual(restored.summary(-1), tape.summary(-1))
  finishReplay(restored.control({ type: 'seek', index: 122 }, -1))
  assert.equal(restored.summary(-1).marked, true)
  assert.throws(() => unpackRecording(code, 10000), /场景/)
  assert.throws(() => unpackRecording(`${code.slice(0, 9)}!${code.slice(10)}`, 3), /损坏/)
  assert.throws(() => unpackRecording(code.slice(0, -4), 3), /损坏/)
  const invalid = unpackRecording(code, 3)
  invalid.checks[0]++
  const isolated = scene()
  assert.throws(() => finishReplay(restoreRecording(invalid, isolated.stream, isolated.points, 1, isolated.simulate)), /位姿/)
})

test('five minutes of identical input compress to runs; malformed commands are rejected before stepping', () => {
  const command = { input: [{ id: 9999, slot: 1, kind: 'field', target: [1, -4, 24.333333333] }] }
  const commands = new Map(Array.from({ length: maxSteps }, (_, i) => [i + 2, command]))
  const record = { count: 10000, start: 1, cursor: maxSteps, manual: [30], contacts: Array.from({ length: maxSteps + 1 }).fill(2000), checks: Array.from({ length: 301 }).fill(12345678), commands }
  const code = packRecording(record)
  assert.ok(code.length < 24000)
  const parsed = unpackRecording(code, 10000)
  assert.equal(parsed.strictSweep, false)
  const old = packRecording({ ...record, strictSweep: true })
  assert.match(old, /^WVR1\./)
  assert.equal(packRecording(unpackRecording(old, 10000)), old)
  assert.equal(parsed.commands.size, maxSteps)
  assert.deepEqual(parsed.commands.get(18001).input[0].target, command.input[0].target)
  const bad = { ...record, commands: new Map([[1, { input: [{ id: 9999, slot: 0, kind: 'drag', target: [NaN, 0, 2] }] }]]) }
  assert.throws(() => unpackRecording(packRecording(bad), 10000), /无效/)
})

test('a failed multi-part write leaves the previous archive readable and a missing block is diagnosed', () => {
  const values = new Map()
  const storage = {
    getStorageSync: key => values.get(key),
    setStorageSync: (key, value) => values.set(key, value),
    removeStorageSync: key => values.delete(key),
  }
  saveRecording(storage, 'first')
  const large = 'A'.repeat(400000)
  let writes = 0
  assert.throws(() => saveRecording({ ...storage, setStorageSync(key, value) {
    if (++writes === 2) {
      throw new Error('quota')
    }
    values.set(key, value)
  } }, large), /quota/)
  assert.equal(loadRecording(storage), 'first')
  assert.throws(() => saveRecording({ ...storage, setStorageSync(key, value) {
    if (typeof value === 'string') {
      values.set(key, value)
    }
  } }, large), /索引写入失败/)
  assert.equal(loadRecording(storage), 'first')
  saveRecording(storage, large)
  assert.equal(loadRecording(storage), large)
  for (const [key, value] of values) {
    if (typeof value === 'string') {
      values.delete(key)
    }
  }
  assert.throws(() => loadRecording(storage), /不完整/)
})

test('collision ranking uses all active endpoints, stable ties and disjoint windows', () => {
  const heat = denseHeat(2000)
  const source = new Uint16Array(2000)
  const pose = new Float32Array(2000 * 7)
  source.set([3, 1, 3, 6])
  pose[2] = pose[16] = pose[23] = 19.5
  const frame = {}
  for (let i = 0; i < 30; i++) {
    heat.collect(source, pose, frame)
  }
  assert.deepEqual(frame.heat.bodies, [{ id: 4, hits: 180 }, { id: 1, hits: 90 }, { id: 3, hits: 90 }])
  assert.equal(frame.heat.zone, 'Z 18–20 · 360 次接触')
  source.fill(0)
  for (let i = 0; i < 30; i++) {
    heat.collect(source, pose, frame)
  }
  assert.deepEqual(frame.heat.bodies, [])
  assert.equal(frame.hotId, 0)
})

test('profiling separates worker and transport, bounds memory samples and fires once after pre-roll', () => {
  let metrics
  const analyzer = denseAnalyzer((view) => {
    metrics = view
  })
  analyzer.enable(true)
  analyzer.arm(33)
  const obs = { step: 72, candidates: 340, contacts: 40, cost: 25 }
  const stage = { age: 59, integrate: 3, solve: 18, pack: 1, input: 1, diagnostics: 2, hotId: 18, hotHits: 4, bytes: 2 ** 23, wasm: 2 ** 22, snapshots: 0 }
  analyzer.observe(100, obs, stage, 50, 41, 2, 1)
  assert.equal(analyzer.take(), undefined)
  assert.equal(metrics.stages.find(s => s.id === 'transport').mean, 16)
  stage.age = 60
  analyzer.observe(200, obs, stage, 33, 33, 2, 1)
  assert.equal(analyzer.take(), undefined)
  analyzer.observe(400, obs, stage, 17, 48, 2, 1)
  const signal = analyzer.take()
  assert.equal(signal.step, 72)
  assert.equal(signal.transport, 23)
  assert.equal(signal.hotId, 18)
  stage.bytes *= 2
  for (let i = 0; i < 31; i++) {
    analyzer.observe(1000 + 500 * i, obs, stage, 90, 20, 2, 1)
  }
  assert.equal(analyzer.take(), undefined)
  assert.equal(metrics.bars.length, 30)
  assert.ok(metrics.bars.every(bar => bar.height === 100))
  assert.equal(metrics.peak, 16)
  assert.equal(metrics.stages.find(s => s.id === 'transport').mean, 0)
})

test('rolling anomaly capture preserves the trigger, adjacent collisions, post-roll and original timing across sessions', () => {
  const memory = new Float32Array(10)
  const pose = memory.subarray(9)
  function simulate() {
    pose[0]++
    memory[0] = 1
    memory[1] = 0
    memory[2] = 1
    return 1
  }
  const tape = denseTape(memory.buffer, memory, 0, simulate, pose, undefined, 'rolling')
  for (let i = 1; i <= 495; i++) {
    tape.append(i, simulate())
    assert.ok(tape.snapshotBytes <= 3 * memory.byteLength)
  }
  const sample = { step: 495, threshold: 33, gap: 51, roundTrip: 30, input: 0, integrate: 4, solve: 20, pack: 2, diagnostics: 1, transport: 3, upload: 1, submit: 2, hotId: 1, hotHits: 1, candidates: 2, bytes: 4096 }
  tape.trigger(sample)
  for (let i = 496; i <= 555; i++) {
    tape.append(i, simulate())
  }
  const alert = tape.summary(-1)
  assert.equal(alert.mode, 'replay')
  assert.equal(alert.step, 495)
  assert.equal(alert.index, alert.triggerIndex)
  assert.ok(alert.triggerIndex >= 60 && alert.triggerIndex <= 120)
  assert.equal(alert.length - alert.index, 60)
  assert.equal(alert.stay, 1)
  assert.equal(pose[0], 495)
  const saved = unpackRecording(tape.archive(2, new Map()), 2)
  memory.fill(0)
  const opened = finishReplay(restoreRecording(saved, pose, memory, 0, simulate))
  assert.deepEqual(opened.summary(-1), alert)
  assert.deepEqual(opened.incident, sample)
  assert.equal(saved.strictSweep, false)
  const legacy = packRecording({ ...saved, strictSweep: true })
  assert.match(legacy, /^WVR2\./)
  finishReplay(opened.control({ type: 'leave' }, -1))
  memory.fill(0)
  const old = finishReplay(restoreRecording(unpackRecording(legacy, 2), pose, memory, 0, simulate))
  assert.deepEqual(old.incident, sample)
  assert.equal(old.archive(2, new Map()), legacy)
  finishReplay(old.control({ type: 'leave' }, -1))
  assert.equal(pose[0], 555)
})

test('debug packet keeps the pose upload bounded and does not mix probe or hit bytes across frames', () => {
  const bodies = [{ velocity: [1, 2, 3] }, { velocity: [-1, 0, 1] }]
  const sample = denseProbe(bodies, 0)
  const pose = new Float32Array([-1, 0, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 0, 1])
  const packet = debugViews(2, new ArrayBuffer(debugBytes(2)))
  packet.pose.set(pose)
  packet.hits.set([1, 2])
  const points = new Float32Array([1, 0, 1, 0.25, 0, 0, -1, 0, 0])
  sample(points, -1, packet.probe)
  const received = debugViews(2, structuredClone(packet.pose.buffer))
  packet.pose.fill(0)
  packet.hits.fill(0)
  sample(points, 1, packet.probe)
  assert.deepEqual(received.pose, pose)
  assert.deepEqual(received.probe, new Float32Array(sample(points, -1)))
  assert.deepEqual([...received.hits], [1, 2])
  const { input } = hands()
  input.cancel()
  input.setDebug(true)
  input.pose(received.pose, received.hits, received.probe)
  const paint = input.feedback(10, 1)
  assert.deepEqual([...paint.contacts], [1, 2])
  assert.equal(input.needsDraw, false)
  input.setLayers(0)
  assert.equal(input.needsDraw, true)
  assert.equal(input.feedback(11, 1).annotations, undefined)
  input.handle('start', { changedTouches: [{ identifier: 7, x: 135, y: 50 }] })
  input.feedback(12, 1)
  assert.equal(input.needsDraw, true)
})

test('fixed comparison excludes warmup, weights by completed steps and rejects a discontinuous run', () => {
  const results = []
  const analyzer = denseAnalyzer(() => {})
  const stage = { integrate: 1, solve: 3, pack: 0, input: 0, diagnostics: 0, bytes: 128, wasm: 64, snapshots: 0 }
  const step = (n) => {
    const warm = n <= 60
    const frame = { step: n, contacts: warm ? 99 : 2, candidates: 5, cost: warm ? 50 : 4 }
    analyzer.observe(n * 20, frame, stage, 20, warm ? 60 : n <= 66 ? 9 : 6, 0, 0, 112)
  }
  analyzer.enable(true, summary => results.push(summary))
  for (let i = 1; i <= 181; i++) {
    step(i)
  }
  assert.equal(results.length, 1)
  assert.match(results[0], /50.00 Hz/)
  assert.match(results[0], /通信排队 2.150 · 往返 6.150 ms.步 · 往返 P95 6 ms/)
  assert.match(results[0], /候选 600 · 接触 240 · 二进制 112 B/)
  analyzer.enable(true, summary => results.push(summary))
  step(1)
  step(3)
  assert.match(results[1], /已中断/)
})

test('lossless deltas preserve signed boundaries, adjacent poses, diagnostic offsets and full-frame resync', () => {
  const count = 64
  const stream = new Float32Array(count * 7)
  const bits = new Int32Array(stream.buffer)
  const packet = debugViews(count, new ArrayBuffer(debugBytes(count)))
  const encoder = createPoseStreamEncoder3D(stream, packet.pose)
  const { decode } = createPoseStreamDecoder3D(count)
  assert.throws(() => decode(new ArrayBuffer(poseDeltaBytes3D(count)), true), /基准/)
  const previous = new Int32Array(packet.pose.buffer, 0, bits.length)
  bits.fill(0x7FFFFFFE)
  const first = encoder.encode()
  assert.equal(first.delta, false)
  decode(first.data.slice(0), false, debugBytes(count, 0))
  let retained
  let last
  for (let step = 0; step < 8; step++) {
    bits.set(previous)
    bits[0] += 0x800000
    bits[1] += 0x7FFFFF
    bits[2] -= 0x7F0000
    bits[3] -= 0x7F0001
    bits[4] -= 0x800000
    bits[5] += 0x80000000
    bits[bits.length - 1] -= step + 1
    if (step === 3) {
      bits.fill(0)
    }
    packet.probe[0] = step
    packet.hits[count - 1] = 40 + step
    const encoded = encoder.encode()
    assert.equal(encoded.delta, step !== 3)
    const data = encoded.data.slice(0)
    const decoded = decode(data, encoded.delta, debugBytes(count, 0))
    assert.deepEqual(new Int32Array(decoded.buffer, decoded.byteOffset, bits.length), bits)
    if (last) {
      assert.deepEqual(new Int32Array(retained.buffer, retained.byteOffset, bits.length), last)
    }
    last = bits.slice()
    retained = decoded
    const view = debugViews(count, data, decoded)
    assert.equal(view.probe[0], step)
    assert.equal(view.hits[count - 1], 40 + step)
  }
  const corrupt = new Uint8Array(poseDeltaBytes3D(count))
  corrupt.fill(0x80)
  assert.throws(() => decode(corrupt.buffer, true), /越界/)
})

test('a single scheduling spike cannot force a low latency host into compression', () => {
  const fast = createPoseTransferPolicy3D()
  const slow = createPoseTransferPolicy3D()
  for (let i = 0; i < 16; i++) {
    fast.observe(i === 7 ? 80 : 0)
    slow.observe(i % 4 ? 3 : 1)
  }
  assert.equal(fast.enabled, false)
  assert.equal(slow.enabled, true)
})

test('an interrupted or rejected import never replaces the running world, and only a validated cursor is presented', async (t) => {
  const worker = new Worker(new URL('./checkDenseWorker.mjs', import.meta.url))
  t.after(() => worker.terminate())
  const send = (request, cancelAt) => new Promise((resolve, reject) => {
    const state = { yields: 0, code: '', error: '' }
    function detach() {
      worker.off('message', receive)
      worker.off('error', reject)
    }
    function receive(message) {
      if (message.type === 'checkpoint') {
        state.yields++
        const cancel = cancelAt === 'first' || (cancelAt === 'commit' && message.complete)
        worker.postMessage({ type: 'resume', cancel })
      }
      else if (message.type === 'archive') {
        state.code = message.code
        state.error = message.error
      }
      else if (message.type !== 'progress') {
        detach()
        if (message.type === 'error') {
          reject(new Error(message.message))
        }
        else {
          resolve({ ...state, ...message })
        }
      }
    }
    worker.on('error', reject)
    worker.on('message', receive)
    worker.postMessage(request)
  })
  const count = 500
  const step = (action, cancelAt) => send({ type: 'step', debug: true, action }, cancelAt)
  const ready = await send({ type: 'init', count, smooth: true })
  assert.equal(ready.backend, 'WASM')
  await step()
  await step({ type: 'start' })
  for (let i = 0; i < 70; i++) {
    await step()
  }
  await step({ type: 'finish' })
  const cursor = await step({ type: 'seek', index: 21 })
  const { code } = await step({ type: 'export' })
  assert.match(code, /^WVR3\./)
  await step({ type: 'leave' })
  const scene = await step()
  const action = { type: 'import', code }
  for (const point of ['first', 'commit']) {
    const frame = await step(action, point)
    assert.match(frame.error, /已取消/)
    assert.equal(frame.step, scene.step)
    assert.deepEqual(frame.data, scene.data)
    assert.equal(frame.clip, undefined)
  }
  const wrong = unpackRecording(code, count)
  wrong.contacts[48]++
  const rejected = await step({ type: 'import', code: packRecording(wrong) })
  assert.match(rejected.error, /接触数/)
  assert.deepEqual(rejected.data, scene.data)
  const imported = await step(action)
  assert.ok(imported.yields >= 3)
  assert.equal(imported.seq, scene.seq + 4)
  assert.deepEqual(imported.clip, cursor.clip)
  assert.deepEqual(imported.data, cursor.data)
  const restored = await step({ type: 'leave' })
  assert.equal(restored.step, scene.step)
  assert.deepEqual(restored.data, scene.data)
  assert.equal((await step()).step, scene.step + 1)
})

test('10k driven Worker preserves every pose bit, pair and contact without diagnostic payloads', async (t) => {
  const count = 10000
  const workers = [false, true].map((lean) => {
    const worker = new Worker(new URL('./checkDenseWorker.mjs', import.meta.url))
    t.after(() => worker.terminate())
    const trial = denseEndurance(true, () => {}, lean ? 'pipeline' : 'profile')
    return async (init) => {
      const reply = once(worker, 'message')
      worker.postMessage(init ? { type: 'init', count, driven: true, smooth: true } : trialStep(trial))
      const [message] = await reply
      assert.equal(message.type, init ? 'ready' : 'frame', message.message)
      return message
    }
  })
  const [before, after] = await Promise.all(workers.map(run => run(true)))
  assert.equal(before.backend, 'WASM')
  assert.equal(after.backend, 'WASM')
  assert.equal(before.shapes.byteLength, count * 16)
  assert.deepEqual(after.shapes, before.shapes)
  let previous
  const check = compareWarmup()
  for (let step = 1; step <= 12; step++) {
    const [base, lean] = await Promise.all(workers.map(run => run(false)))
    assert.equal(base.data.byteLength, 298204)
    assert.ok(base.timing && base.debug)
    assert.equal(lean.data.byteLength, 280000)
    assert.equal(lean.timing, undefined)
    assert.equal(lean.debug, undefined)
    assert.equal(lean.step, step)
    assert.equal(lean.seq, step)
    assert.ok(lean.contacts > 0 && lean.candidates >= lean.contacts)
    assert.equal(lean.contacts, base.contacts)
    assert.equal(lean.candidates, base.candidates)
    const bits = new Uint32Array(lean.data)
    assert.deepEqual(bits, new Uint32Array(base.data, 0, bits.length))
    check.baseline(base, new Float32Array(base.data, 0, bits.length))
    check.prefetch(lean, new Float32Array(lean.data))
    if (previous) {
      assert.notDeepEqual(bits, previous)
    }
    previous = bits
  }
  assert.match(check.report(), /1、6、12 步.*一致/)
})

test('a mismatched or missing warmup cannot certify the alternative worker path', () => {
  const pose = new Float32Array([1, 2, 3, 0, 0, 0, 1])
  const sample = { step: 1, contacts: 2, candidates: 5 }
  const check = compareWarmup()
  check.baseline(sample, pose)
  check.prefetch(sample, pose)
  sample.step = 6
  check.baseline(sample, pose)
  assert.throws(() => check.prefetch({ ...sample, candidates: 6 }, pose), /6 步/)
  assert.throws(() => check.prefetch({ ...sample, contacts: 1 }, pose), /6 步/)
  pose[2] += 0.25
  assert.throws(() => check.prefetch(sample, pose), /6 步/)
  assert.equal(check.report(), undefined)
  assert.throws(() => compareWarmup().prefetch({ ...sample, step: 1 }, pose), /1 步/)
})

test('real-time drawing keeps fractional deadlines and never catches up stale ticks after a pause', (t) => {
  let next
  let time = 0
  const stamps = []
  t.mock.method(globalThis, 'setTimeout', (callback, delay) => {
    next = { callback, due: time + delay }
    return next
  })
  t.mock.method(globalThis, 'clearTimeout', (id) => {
    if (id === next) {
      next = undefined
    }
  })
  const driver = realtimeFrames(() => time)
  const stop = driver.start(() => {
    stamps.push(time)
    time += 3
    if (stamps.length === 62) {
      stop()
    }
  })
  assert.equal(next, undefined)
  driver.offer()
  for (let i = 1; i <= 60; i++) {
    driver.offer()
    time = next.due + (i % 4 === 1 ? 2 : 0)
    next.callback()
  }
  assert.equal(stamps[59], 1000)
  driver.offer()
  const delayed = next
  time = 1210
  delayed.callback()
  assert.equal(stamps.length, 61)
  assert.equal(next.due, 1227)
  time = next.due
  next.callback()
  assert.equal(next, undefined)
  delayed.callback()
  assert.equal(stamps.length, 62)
})

test('an arrival can wake an overdue draw exactly once even when the timer is still queued', (t) => {
  let now = 0
  const clock = realtimeFrames(() => now)
  const timers = new Map()
  t.mock.method(globalThis, 'setTimeout', (callback, delay) => {
    const handle = Symbol('timer')
    timers.set(handle, { callback, due: now + delay })
    return handle
  })
  t.mock.method(globalThis, 'clearTimeout', handle => timers.delete(handle))
  const presented = []
  const stop = clock.start(() => presented.push(now))
  clock.offer()
  now = 12
  clock.offer()
  assert.equal(timers.size, 1)
  now = 18
  clock.offer()
  assert.deepEqual(presented, [18])
  assert.equal(timers.size, 1)
  for (const expected of [33, 50]) {
    const [handle, { callback, due }] = timers.entries().next().value
    assert.equal(due, expected)
    timers.delete(handle)
    now = due
    callback()
  }
  assert.deepEqual(presented, [18, 33, 50])
  assert.equal(timers.size, 0)
  stop()
})

test('a late pose draws on receipt without fabricating a frame while the mailbox is empty', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 })
  const driver = realtimeFrames(Date.now)
  const times = []
  const stop = driver.start(() => times.push(Date.now()))
  const offer = driver.offer
  t.mock.timers.tick(37)
  assert.deepEqual(times, [])
  offer()
  assert.deepEqual(times, [1037])
  offer()
  t.mock.timers.tick(16)
  assert.deepEqual(times, [1037])
  t.mock.timers.tick(1)
  assert.deepEqual(times, [1037, 1054])
  t.mock.timers.tick(100)
  offer()
  assert.deepEqual(times, [1037, 1054, 1154])
  offer()
  stop()
  offer()
  t.mock.timers.tick(250)
  assert.equal(times.length, 3)
})

for (const mode of ['steady', 'pipeline']) {
  test(`${mode} preserves individual RTTs, warmup boundaries and every presented snapshot`, (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: 1000 })
    const prior = Object.getOwnPropertyDescriptor(globalThis, 'wx')
    const sent = []
    const presented = []
    const loaded = []
    let tick
    let reply
    let pose
    let stopped = false
    let report
    let failure
    const worker = {
      onMessage(fn) { reply = fn },
      postMessage(request) {
        if (request.type === 'step') {
          sent.push(Date.now())
        }
      },
      terminate() { stopped = true },
    }
    Object.defineProperty(globalThis, 'wx', { configurable: true, value: { createWorker: () => worker } })
    t.after(() => {
      if (prior) {
        Object.defineProperty(globalThis, 'wx', prior)
      }
      else {
        delete globalThis.wx
      }
    })
    const renderer = {
      count: 1,
      bytes: 28,
      depth: true,
      setShapes(data) { assert.equal(data.length, 4) },
      pack(_, data) { pose = data[0] },
      draw() { presented.push(pose) },
      getError() { return 0 },
    }
    const driver = {
      start(fn) {
        tick = fn
        return () => {
          tick = undefined
        }
      },
    }
    const actual = denseEndurance(true, () => {}, mode)
    const capacity = mode === 'steady' ? 4 : 2
    function trial(now, frame, rtt, submit, requested, wait) {
      loaded.push({ rtt, wait })
      return actual(now, frame, rtt, submit, requested, wait)
    }
    trial.prefetch = actual.prefetch
    trial.capacity = actual.capacity
    const stop = runDenseWorker(renderer, {}, driver, text => report = text, error => failure = error, false, { trial })
    t.after(stop)
    reply({ type: 'ready', backend: 'WASM', shapes: new ArrayBuffer(16) })
    assert.equal(sent.length, 2)
    const respond = (seq) => {
      const data = new Float32Array([seq, 0, 0, 0, 0, 0, 1]).buffer
      reply({ type: 'frame', seq, step: seq, contacts: 2, candidates: 3, cost: 4, end: Date.now(), data })
    }
    t.mock.timers.tick(7)
    respond(1)
    t.mock.timers.tick(3)
    tick()
    assert.equal(sent.length, 3)
    t.mock.timers.tick(6)
    respond(2)
    t.mock.timers.tick(8)
    respond(3)
    assert.equal(sent.length, capacity + 1)
    tick()
    t.mock.timers.tick(4)
    tick()
    // 四槽有余量时第 3 个请求可在第 7 ms 发出；双槽要等到第 10 ms 提交。
    assert.equal(sent[2], mode === 'steady' ? 1007 : 1010)
    assert.deepEqual(loaded, [{ rtt: 7, wait: 3 }, { rtt: 16, wait: 8 }, { rtt: mode === 'steady' ? 17 : 14, wait: 4 }])
    const end = 27 + capacity - 1
    for (let seq = 4; seq <= end; seq++) {
      assert.ok(sent.length >= seq && sent.length < seq + capacity)
      if (seq === 12 || seq === end) {
        assert.equal(sent.length, seq)
      }
      t.mock.timers.tick(200)
      respond(seq)
      // 在尾段边界前允许连续收满整窗，但未提交时绝不能覆盖旧槽。
      if (seq === 26) {
        for (let next = seq + 1; next < seq + capacity; next++) {
          respond(next)
        }
        assert.equal(sent.length, seq + capacity - 1)
        for (let used = 0; used < capacity; used++) {
          if (used) {
            t.mock.timers.tick(200)
          }
          tick()
        }
        seq += capacity - 1
      }
      else {
        tick()
      }
    }
    assert.ifError(failure)
    assert.equal(stopped, true)
    assert.deepEqual(presented, Array.from({ length: end }, (_, i) => i + 1))
    assert.equal(sent.length, presented.length)
    assert.match(report, mode === 'steady' ? /3600 ms · 18 次提交/ : /3200 ms · 16 次提交/)
    assert.match(report, /短测不判耐久/)
  })
}

test('lean endurance bounds lookahead, isolates warmup and counts the pending tail before stopping', () => {
  const rows = []
  const trial = denseEndurance(true, (_, report) => {
    if (report) {
      rows.push(report)
    }
  }, 'single')
  const sample = { data: new ArrayBuffer(280000), contacts: 500, candidates: 4000, cost: 165 }
  let step = 0
  let now = 0
  function present(gap, pending) {
    now += gap
    step++
    return trial(now, { ...sample, step }, 175, 3, step + pending)
  }
  for (let i = 0; i < 11; i++) {
    assert.equal(trial.prefetch(step + 1, step + 1), true)
    assert.equal(trial.prefetch(step + 2, step + 2), false)
    present(300, 1)
  }
  assert.equal(trial.prefetch(12, 12), false)
  present(300, 0)
  assert.equal(trial.prefetch(12, 12), true)
  for (let i = 0; i < 15; i++) {
    assert.equal(trial.prefetch(step + 1, step + 1), true)
    assert.equal(present(200, 1), undefined)
  }
  assert.equal(rows.length, 4)
  assert.equal(trial.prefetch(step + 1, step + 1), false)
  const report = present(250, 0)
  assert.equal(trial.prefetch(step, step), false)
  assert.match(report, /3250 ms · 16 次提交 · 全程 4\.92 Hz/)
  assert.match(report, /第 5 段 · 4\.71 Hz · 4 步 \/ 850 ms/)
  assert.match(report, /往返余量 10\.00 .* Worker 165\.00 \(整步，不拆分\) · 页面提交 3\.00/)
  assert.match(report, /原始位姿 · 280000 B\/步/)
  assert.match(report, /Worker 超 16\.67 ms 4\/4/)
  assert.match(report, /Worker 超预算 16\/16 · 最长连续 16 步/)
  assert.doesNotMatch(report, /求解 0|缓冲峰值 0/)
  assert.throws(() => present(200, 0), /步号/)
})

test('endurance rejects mixed timing modes and a stalled warmup even with contiguous steps', () => {
  const sample = { step: 1, contacts: 2, candidates: 5, cost: 3, data: new ArrayBuffer(28) }
  const lean = denseEndurance(true, () => {}, 'single')
  const baseline = denseEndurance(true, () => {})
  assert.throws(() => baseline(10, sample, 4, 1), /计时/)
  assert.throws(() => lean(10, { ...sample, timing: { solve: 1 } }, 4, 1), /计时/)
  assert.throws(() => lean(10, { ...sample, delta: true }, 4, 1), /计时/)
  assert.throws(() => lean(10, sample, Number.NaN, 1), /时钟/)
  assert.throws(() => lean(10, sample, 4, 1, 1, -1), /时钟/)
  assert.throws(() => lean(10, { ...sample, candidates: 1 }, 4, 1), /计时/)
  lean(10, sample, 4, 1)
  assert.throws(() => lean(15011, { ...sample, step: 2 }, 4, 1), /没有新画面/)
})

test('late submissions distinguish timely queued poses from late arrivals at the 20 ms boundary', () => {
  const run = denseEndurance(true, () => {}, 'steady')
  const data = new ArrayBuffer(28)
  let step = 0
  let now = 0
  function present(gap, wait) {
    now += gap
    return run(now, { step: ++step, cost: 5, contacts: 1, candidates: 2, data }, 5, 0, step, wait, now - 1)
  }
  for (let i = 0; i < 12; i++) {
    present(45, 30)
  }
  let report
  for (let i = 0; i < 5; i++) {
    present(19, 0)
    present(20, 3)
    present(20, 2)
    report = present(541, 0)
  }
  assert.equal(report.match(/间隔 ≥20 ms 3 帧 · 预算内已收包 1 · 预算后收包 2/g)?.length, 5)
})

test('long-frame attribution keeps timings from the same submitted snapshot, excluding warmup', () => {
  const observe = denseEndurance(true, () => {}, 'single')
  const sample = { step: 0, contacts: 3, candidates: 8, data: new ArrayBuffer(28) }
  let now = 0
  function submit(gap, cost, rtt, draw, wait) {
    sample.step++
    now += gap
    return observe(now, { ...sample, cost }, rtt, draw, sample.step, wait)
  }
  for (let i = 0; i < 12; i++) {
    submit(900, 540, 600, 81, 120)
  }
  for (let i = 0; i < 5; i++) {
    submit(200, 120, 121, 5, 20)
    submit(300, 16, 47, 2, 214)
    const text = submit(100, 17, 80, 3, 6)
    if (i === 4) {
      assert.match(text, /Worker 超 16\.67 ms 2\/3 · 收包等绘制均值 80\.00/)
      assert.match(text, /最长帧 #14 · 间隔 300 · Worker 16 · 往返 47 · 等绘制 214 · 提交 2/)
      assert.match(text, /最长帧 #26 · 间隔 300/)
    }
  }
})

test('five full wall-clock minutes count fresh snapshots, not warmup, idle ticks or target Hz', () => {
  const rows = []
  const observe = denseEndurance(false, (seconds, report) => {
    if (report) {
      rows.push(seconds)
    }
  })
  const frame = { step: 0, cost: 8, timing: { solve: 5, bytes: 1024 }, data: new ArrayBuffer(256), contacts: 3, candidates: 10 }
  let now = 0
  let result
  function submit(gap, rtt) {
    frame.step++
    now += gap
    result = observe(now, frame, rtt, 2)
  }
  for (let i = 0; i < 60; i++) {
    submit(100, 80)
  }
  for (let i = 0; i < 12000; i++) {
    submit(20, i % 10 ? 10 : 20)
  }
  assert.deepEqual(rows, [60, 120, 180, 240])
  frame.delta = true
  frame.cost = 12
  frame.data = new ArrayBuffer(192)
  for (let i = 0; i < 1499; i++) {
    submit(40, 25)
  }
  assert.equal(result, undefined)
  submit(40, 25)
  assert.match(result, /300000 ms · 13500 次提交 · 全程 45.00 Hz/)
  assert.match(result, /全程每步：Worker 整步 8\.44 ms · 往返余量 4\.11 ms/)
  assert.match(result, /慢帧 1500 \(11.11%\) · 最长间隔 40 ms/)
  assert.match(result, /-25.00 Hz · Worker 4.00 ms · 往返 P95 5 ms/)
  assert.match(result, /往返 10\/20\/20\/20/)
  assert.match(result, /往返余量 3.00 \(P95\/P99 12\/12\)/)
  assert.match(result, /差分 1500\/1500 · 192 B\/步/)
})
test('graphics samples exclude warmup but retain the last delayed submission and separate it from CPU work', () => {
  const { submitFrame: trial } = graphicsSample(1000, 2000)
  trial(1000, 1800)
  trial(1992, 2000)
  for (let i = 1; i < 120; i++) {
    const end = 2000 + Math.round(i * 1000 / 60)
    assert.equal(trial(end - 2, end), undefined)
  }
  const result = trial(4030, 4032)
  assert.equal(result.realtime, false)
  assert.match(result.text, /120 帧 \/ 2032 ms .*慢帧 1 /)
  assert.match(result.text, /最长 17\/17\/17\/49 ms/)
  assert.match(result.text, /首绘 800 ms .*提交均值 2.00 ms/)
  assert.throws(() => graphicsSample(1000, 2000).submitFrame(50, 49), /绘制时钟异常/)
  assert.throws(() => graphicsSample(1000, 2000).submitFrame(0, 15001), SamplingClockError)
  const { submitFrame: stalled } = graphicsSample(1000, 2000)
  stalled(50, 51)
  assert.throws(() => stalled(16000, 16001), /绘制时钟异常/)
})

test('a slow shader compilation cannot skip the first budget step after warmup', () => {
  const sample = graphicsSample(250, 1800)
  sample.submitFrame(10, 1510)
  assert.equal(sample.elapsed(1527), 17)
  assert.equal(sample.submitFrame(2050, 2060), undefined)
  assert.equal(sample.elapsed(2110), 600)
  assert.equal(sample.submitFrame(3290, 3309), undefined)
  assert.match(sample.submitFrame(3318, 3319).text, /3 帧 \/ 1809 ms/)
})

test('cache recovery requires actual reclamation, quality restoration and zero resident bytes', () => {
  const run = textureCycle(1)
  run.observe(0, 0.5, 700, 720)
  assert.throws(() => run.pressure(700, 700), /未释放/)
  run.pressure(700, 200)
  assert.throws(() => run.observe(1, 0.5, 530, 580), /采样/)
  assert.throws(() => run.observe(1, 0.25, 590, 580), /纹理/)
  run.observe(1, 0.25, 530, 580)
  assert.throws(() => run.finish(0, 3), /未完成/)
  run.observe(2, 0.5, 690, 720)
  assert.throws(() => run.finish(1, 3), /仍有 1 B/)
  assert.match(run.finish(0, 3), /峰值 700 B .*最多回收 500 B/)
})

test('one full pressure cycle does not certify a two-cycle test', () => {
  const run = textureCycle(2)
  for (let cycle = 0; cycle < 2; cycle++) {
    run.observe(0, 0.5, 701, 720)
    run.pressure(701, 190)
    run.observe(1, 0.25, 523, 580)
    run.observe(2, 0.5, 693, 720)
    if (cycle === 0) {
      assert.throws(() => run.finish(0, 1), /未完成/)
    }
  }
  assert.match(run.finish(0, 4), /半幅 × 2/)
})

test('an isolated minute can fail endurance despite a fast aggregate; short runs never certify it', () => {
  function observe(short, gap) {
    const run = denseEndurance(short, () => {}, 'pipeline')
    const sample = { step: 0, data: new ArrayBuffer(28), cost: 4, contacts: 30, candidates: 100 }
    const warm = short ? 12 : 60
    let now = 0
    for (let i = -warm; i < 20000; i++) {
      now += i >= 3600 && i < 7200 ? gap(i - 3600) : i % 3 === 0 ? 16 : 17
      sample.step++
      const text = run(now, sample, 7, 2)
      if (text) {
        return { text, ...run.summary }
      }
    }
    assert.fail('duration was never reached')
  }
  const smoke = observe(true, () => 16)
  assert.equal(smoke.passed, undefined)
  assert.match(smoke.text, /短测不判耐久/)
  const good = observe(false, i => i % 3 === 0 ? 16 : 17)
  assert.equal(good.passed, true)
  assert.equal(good.minHz, 60)
  assert.match(good.text, /五段实时达标/)
  const spike = observe(false, i => i % 50 === 0 ? 20 : 16)
  assert.ok(spike.minHz >= 59 && spike.worstSlow === 0)
  assert.equal(spike.worstP99, 20)
  assert.equal(spike.passed, false)
  const stalls = observe(false, i => i < 4 ? 34 : 16)
  assert.ok(stalls.minHz >= 59 && stalls.worstP99 < 20 && stalls.worstSlow >= 0.001)
  assert.equal(stalls.passed, false)
  const sustained = observe(false, () => 17)
  assert.ok(sustained.hz > 59 && sustained.minHz < 59)
  assert.equal(sustained.passed, false)
})

test('interrupted or stalled Worker sessions cannot produce a valid endurance report', () => {
  const sample = { timing: { solve: 1, bytes: 1024 }, contacts: 3, candidates: 20, cost: 3, data: new ArrayBuffer(32) }
  for (const [step, time, reason] of [[12, 220, /步号/], [14, 230, /步号/], [13, 180, /时钟/], [13, 16000, /没有新画面/]]) {
    const observe = denseEndurance(true, () => {})
    for (let i = 1; i <= 12; i++) {
      observe(i * 17, { ...sample, step: i }, 4, 2)
    }
    assert.throws(() => observe(time, { ...sample, step }, 4, 2), reason)
  }
})

test('capacity rejects an isolated stall, insufficient step rate, or smoke-only samples', () => {
  const passed = []
  for (const count of loads) {
    const short = count === 500
    const trial = capacityTrial(count, short, passed)
    const sample = { cost: 3, contacts: 14, timing: { solve: 2 } }
    const total = short ? 18 : 180
    let now = 1000
    let result
    for (let step = 1; step <= total; step++) {
      now += count === 10000 ? 18 : count === 5000 && step === 81 ? 35 : count === 3000 && step % 10 === 0 ? 20 : step % 3 ? 17 : 16
      result = trial(now, { ...sample, step }, 6, 1)
    }
    assert.match(result, new RegExp(`^${count} 体`))
  }
  assert.deepEqual(passed, [1000, 2000])
})

test('WASM replay restores the complete trajectory across debug changes and intervening motion', () => {
  const module = new WebAssembly.Module(readFileSync(new URL(import.meta.resolve('@wevu/pixijs/dense3d-large.wasm'))))
  const first = fixedWorld(new WebAssembly.Instance(module), 500)
  const second = fixedWorld(new WebAssembly.Instance(module), 500)
  first.march(12, Infinity)
  second.march(12, Infinity)
  const saved = first.save()
  const ref = second.measure(second.save(), false).stamp
  assert.equal(first.measure(saved, true).stamp, ref)
  first.march(40, Infinity)
  assert.notEqual(first.measure(first.save(), false).stamp, ref)
  assert.equal(first.measure(saved, false).stamp, ref)
  assert.equal(first.step, 22)
})

test('paired costs subtract SAT and body copying, and reject a different traversal despite identical poses', () => {
  const rows = [21, 22, 45, 53, 29, 41, 61].map((total, i) => ({ total, index: i === 1 ? 3 : 0, repeat: 4, passes: ['2/300/100/50/99/8'], stamp: '340/99/123' }))
  assert.deepEqual(phaseCosts(rows), [21, 3, 6, 2, 2, 5, 3])
  rows[2].passes[0] = '2/300/100/50/99/7'
  assert.throws(() => phaseCosts(rows), /输出不一致/)
})
