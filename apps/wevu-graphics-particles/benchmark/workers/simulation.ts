import type { WorkerProfile } from '../denseAnalyzer'
import type { Change, Incident, Recording } from '../denseArchive'
import type { Dynamics } from '../denseProbe'
import type { TapeAction } from '../denseTape'
import type { Force } from '../denseTouch'
import initLarge from '@wevu/pixijs/dense3d-large.wasm?init'
import { createDenseWorld3D, packRigidInstances3D } from '@wevu/pixijs/physics'
import { createWasmDenseWorld3D } from '@wevu/pixijs/physics-wasm'
import { createPoseStreamEncoder3D } from '@wevu/pixijs/studio/simulation'
import { denseScene } from '../../../../packages-runtime/wevu-pixijs/scripts/dense3D.mjs'
import { denseHeat } from '../denseAnalyzer'
import { maxPrefix, maxSteps, unpackRecording } from '../denseArchive'
import { applyForce, driveFlow } from '../denseForce'
import { debugBytes, debugViews, denseProbe } from '../denseProbe'
import { denseTape, restoreRecording } from '../denseTape'

export interface DenseRequest {
  type: string
  cancel?: boolean
  count: number
  driven: boolean
  smooth: boolean
  debug?: boolean
  force?: Force[]
  focus?: number
  dynamics?: Dynamics
  action?: TapeAction
  analysis?: number
  capture?: Incident
  delta?: boolean
}

declare const worker: {
  postMessage: (message: object) => void
}
let seq = 0
let lastProgress = 0
function progress(done: number, total: number) {
  if (done % 16 === 0 && Date.now() - lastProgress > 230) {
    lastProgress = Date.now()
    worker.postMessage({ type: 'progress', done, total })
  }
}
function transferError(error: unknown) {
  worker.postMessage({ type: 'archive', error: error instanceof Error ? error.message : String(error) })
}

async function build(count: number, driven: boolean, smooth: boolean, diagnostic = false) {
  if (![500, 1000, 2000, 3000, 5000, 10000].includes(count)) {
    throw new RangeError('Invalid worker body count')
  }
  // 部分微信基础库只在页面提供 WXWebAssembly；后备求解仍在独立线程执行。
  const instance = await initLarge({}).catch(() => undefined)
  const { world, bodies } = denseScene(count, options => instance
    ? createWasmDenseWorld3D(instance, options)
    : createDenseWorld3D({ ...options, cellSize: 1.35 }))
  const stream = 'instanceStream' in world ? world.instanceStream(world.size - count, smooth ? 'pose' : 'matrix') : undefined
  const force = 'setCounterflow' in world ? world.setCounterflow : undefined
  if (driven && !force) {
    throw new Error('持续施力需要 Worker 内支持 WXWebAssembly')
  }
  let shapes: Float32Array | undefined
  if (smooth) {
    if (!stream) {
      throw new Error('插值模式需要支持位姿流的 WASM')
    }
    shapes = new Float32Array(count * 4)
    for (const [i, body] of bodies.entries()) {
      shapes.set(body.halfSize, 4 * i)
      shapes[4 * i + 3] = body.radius > 0 ? 1 : 0
    }
  }
  const length = count * (smooth ? 7 : 16)
  const buffers: Float32Array<ArrayBuffer>[] = []
  let packet: (ReturnType<typeof debugViews> & { clamped: Uint8ClampedArray }) | undefined
  let encoder: ReturnType<typeof createPoseStreamEncoder3D> | undefined
  let marks: Uint8Array<ArrayBuffer> | undefined
  let hits: Uint16Array | undefined
  let points: Float32Array | undefined
  let sample: ReturnType<typeof denseProbe> | undefined
  let commands = new Map<number, Change>()
  let step = 0
  let liveContacts = 0
  let watch: ReturnType<typeof denseTape> | undefined
  let heat: ReturnType<typeof denseHeat> | undefined
  let armed = 0
  let tape: ReturnType<typeof denseTape> | undefined
  let time = 0
  let affected = 0

  // 现场和回放共用相同的固定步、参数及施力顺序。回放中间步不提交 GPU 或发送消息。
  function simulate(input?: Force[], dynamics?: Dynamics, mask?: Uint8Array<ArrayBuffer>, timing?: WorkerProfile) {
    const before = timing ? Date.now() : 0
    if (dynamics && 'setDynamics' in world) {
      world.setDynamics(-dynamics.gravity, dynamics.restitution, dynamics.friction)
    }
    if (input) {
      for (const action of input) {
        time = Math.max(time, action.time)
        affected += applyForce(bodies, action, mask)
      }
    }
    if (driven) {
      driveFlow(step, force!, diagnostic)
    }
    if (timing) {
      timing.input = Math.max(0, Date.now() - before)
    }
    world.advance(1 / 60, timing)
    if (world.stats.steps !== 1) {
      throw new Error('Invalid physics step')
    }
    return world.stats.contacts
  }
  function configure(debug: boolean) {
    if (debug !== !!hits) {
      encoder = undefined
      hits = 'contactCounts' in world ? world.contactCounts(debug)?.subarray(world.size - count) : undefined
      points = 'contactPoints' in world ? world.contactPoints(debug) : undefined
      if (debug && (!hits || !points)) {
        throw new Error('当前内核不支持位姿流接触调试')
      }
      if (debug) {
        sample ??= denseProbe(bodies, world.size - count)
        const views = debugViews(count, new ArrayBuffer(debugBytes(count)))
        packet = { ...views, clamped: new Uint8ClampedArray(views.hits.buffer, views.hits.byteOffset, count) }
        buffers.length = 0
      }
      else {
        packet = undefined
      }
    }
  }
  return {
    count,
    * restore(record: Recording) {
      configure(true)
      if (!stream || !points) {
        throw new Error('当前内核不支持录制恢复')
      }
      if (record.strictSweep) {
        const restoreSweep = instance?.exports.useStrictSweep
        if (typeof restoreSweep !== 'function') {
          throw new TypeError('当前内核无法还原旧版录像')
        }
        restoreSweep()
      }
      commands = record.commands
      tape = yield* restoreRecording(record, stream, points, world.size - count, simulate, progress)
    },
    * control(action: TapeAction, focus: number) {
      if (tape) {
        yield* tape.control(action, focus)
        if (action.type === 'leave') {
          tape = undefined
        }
      }
    },
    backend: instance ? 'WASM' : 'TS',
    shapes: shapes?.buffer,
    inspect(focus: number) {
      if (points && sample) {
        worker.postMessage({ type: 'probe', seq, probe: sample(points, focus) })
      }
    },
    advance(input?: Force[], debug = false, focus = -1, dynamics?: Dynamics, action?: TapeAction, analysis?: number, capture?: Incident, delta?: boolean) {
      configure(debug)
      const start = Date.now()
      const timing: WorkerProfile | undefined = analysis !== undefined && debug && stream && !action && !tape?.replay
        ? { input: 0, integrate: 0, solve: 0, pack: 0, diagnostics: 0, bytes: 0, wasm: stream.buffer.byteLength, snapshots: 0, age: 0, hotId: 0, hotHits: 0 }
        : undefined
      if (!timing) {
        heat = undefined
      }
      if (capture && watch && !tape && !action) {
        watch.trigger(capture)
        tape = watch
      }
      if (!analysis || !timing || tape || analysis !== armed) {
        watch = undefined
      }
      armed = analysis ?? 0
      affected = time = 0
      let mask: Uint8Array<ArrayBuffer> | undefined
      if (action?.type === 'start' && points && stream) {
        tape = denseTape(stream.buffer, points, world.size - count, simulate, stream, progress)
        tape.append(step, liveContacts)
      }
      else if (action?.type === 'export' && tape?.replay) {
        try {
          worker.postMessage({ type: 'archive', code: tape.archive(count, commands) })
        }
        catch (error) {
          transferError(error)
        }
      }
      else if (!action && !tape?.replay) {
        if (input?.some(action => action.kind !== 'drag')) {
          marks ??= new Uint8Array(count)
          marks.fill(0)
          mask = marks
        }
        // 录制可以从任意一步开始，导出时必须包含建场以来的稀疏指令。
        if ((input || dynamics) && step < maxPrefix + maxSteps) {
          commands.set(step + 1, { input, dynamics })
        }
        liveContacts = simulate(input, dynamics, mask, timing)
        step++
        if (timing && analysis && !tape && points && stream) {
          watch ??= denseTape(stream.buffer, points, world.size - count, simulate, stream, progress, 'rolling')
          watch.append(step, liveContacts, input, dynamics)
          timing.age = watch.age
        }
        tape?.append(step, liveContacts, input, dynamics)
      }
      if (driven && seq >= 32) {
        for (let j = 0; j < 100; j++) {
          const body = bodies[((seq - 32) * 100 + j) % count]!
          const [x, y, z] = body.position
          const v = body.velocity
          const w = body.angularVelocity
          if (!(x! >= 0 && x! <= 10 && y! >= 0 && y! <= 10 && z! >= 0 && z! <= count / 100)
            || !Number.isFinite(v[0]! + v[1]! + v[2]! + w[0]! + w[1]! + w[2]!)) {
            throw new Error('Worker 刚体越界或速度无效')
          }
        }
      }
      // 差分只用于单在途交互帧，复用上一包的位姿作基准；普通压测保留双槽。
      const slot = delta ? 0 : seq % 2
      const back = packet?.pose ?? (buffers[slot] ??= new Float32Array(length))
      const clip = tape?.summary(focus)
      if (packet && hits && points) {
        packet.clamped.set(hits)
        sample!(points, focus, packet.probe)
      }
      let packed: ArrayBuffer | undefined
      if (stream) {
        if (delta && !action && !tape?.replay) {
          // 开启优化后的首包或重新切入调试时必须使用完整帧同步基准。
          encoder ??= createPoseStreamEncoder3D(stream, back)
          const encoded = encoder.encode()
          if (encoded.delta) {
            packed = encoded.data
          }
        }
        else {
          encoder = undefined
          back.set(stream)
        }
      }
      else {
        packRigidInstances3D(bodies, back)
      }
      let end = Date.now()
      if (timing && hits && stream && !tape?.replay) {
        heat ??= denseHeat(count)
        heat.collect(hits, stream, timing)
        timing.snapshots = (watch ?? tape)?.snapshotBytes ?? 0
        // hits 和 points 是同一 WASM 线性内存上的视图，不重复计算。
        timing.bytes = timing.wasm + timing.snapshots + heat.bytes + (encoder?.bytes ?? back.buffer.byteLength) + (shapes?.byteLength ?? 0) + (marks?.byteLength ?? 0)
        end = Date.now()
        timing.diagnostics = Math.max(0, end - start - timing.input - timing.integrate - timing.solve - timing.pack)
      }
      worker.postMessage({
        ...(timing && !tape?.replay ? { timing } : {}),
        ...(packet && { debug: true }),
        ...(mask ? { mask: mask.buffer } : {}),
        ...(clip ? { clip } : {}),
        type: 'frame',
        time: action ? 0 : time,
        affected: action ? 0 : affected,
        seq: ++seq,
        step: tape?.current.step ?? step,
        data: packed ?? back.buffer,
        ...(packed && { delta: true }),
        cost: end - start,
        end,
        contacts: tape?.current.contacts ?? liveContacts,
        candidates: world.stats.candidatePairs,
      })
    },
  }
}

type Simulation = Awaited<ReturnType<typeof build>>
let simulation: Simulation | undefined
let live: Simulation | undefined
function fail(reason: unknown) {
  worker.postMessage({ type: 'error', message: String(reason) })
}
// 微信 Worker 不保证存在定时器。每次由页面确认后再继续，真正结束本轮宿主任务；
// 仅 await Promise.resolve() 仍在同一次微任务检查点内。中间状态不会作为物理帧发出。
let resume: ((cancel: boolean) => void) | undefined
async function runSlices(job: Generator<void, void>, importing: boolean) {
  let until = Date.now() + 60
  let remaining = 32
  for (;;) {
    const { done } = job.next()
    if (done && !importing) {
      return
    }
    if (!done && --remaining && Date.now() < until) {
      continue
    }
    // 最后一次确认是提交边界，确保在最后一段中按下取消也不会替换现场。
    const cancelled = await new Promise<boolean>((resolve) => {
      resume = resolve
      worker.postMessage({ type: 'checkpoint', importing, complete: !!done })
    })
    if (cancelled && importing) {
      throw new Error('已取消导入，现场未改变')
    }
    if (done) {
      return
    }
    until = Date.now() + 60
    remaining = 32
  }
}
export async function handleDense({ type, count, driven, smooth, force, debug, focus, dynamics, action, analysis, capture, delta, cancel }: DenseRequest, diagnostic = false) {
  if (type === 'resume') {
    const next = resume
    resume = undefined
    next?.(!!cancel)
    return
  }
  if (type === 'init') {
    build(count, driven, smooth, diagnostic).then((scene) => {
      simulation = scene
      const { backend, shapes } = scene
      worker.postMessage(shapes ? { type: 'ready', backend, shapes } : { type: 'ready', backend })
    }).catch(fail)
    return
  }
  try {
    if (type === 'probe' && simulation) {
      simulation.inspect(focus ?? -1)
      return
    }
    if (type !== 'step' || !simulation) {
      throw new Error('Worker not ready')
    }
    if (action?.type === 'import') {
      try {
        const record = unpackRecording(action.code, simulation.count)
        const candidate = await build(record.count, false, true)
        await runSlices(candidate.restore(record), true)
        live = simulation
        simulation = candidate
      }
      catch (error) {
        transferError(error)
      }
    }
    else if (action?.type === 'leave' && live) {
      simulation = live
      live = undefined
    }
    else if (action && action.type !== 'start' && action.type !== 'export') {
      await runSlices(simulation.control(action, focus ?? -1), false)
    }
    simulation.advance(force, debug, focus, dynamics, action, analysis, capture, delta)
  }
  catch (error) {
    fail(error)
  }
}
