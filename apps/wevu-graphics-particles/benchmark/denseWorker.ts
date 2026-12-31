import type { Camera3D } from '@wevu/pixijs/3d'
import type { createInterpolatedRigidBatch3D, createRigidBatch3D } from '@wevu/pixijs/physics'
import type { denseAnalyzer, WorkerProfile } from './denseAnalyzer'
import type { DenseTrial } from './denseEndurance'
import type { densePlayback } from './denseProbe'
import type { TapeAction, TapeState } from './denseTape'
import type { denseTimeline, Transfer } from './denseTimeline'
import type { denseTouch } from './denseTouch'
import type { Driver } from './scheduling'
import { createPoseStreamDecoder3D, createPoseTransferPolicy3D, poseDeltaBytes3D } from '@wevu/pixijs/studio/simulation'
import { trialStep } from './denseEndurance.ts'
import { debugBytes, debugViews } from './denseProbe.ts'

interface Frame {
  type: 'frame'
  time: number
  affected: number
  mask?: ArrayBuffer
  debug?: boolean
  delta?: boolean
  seq: number
  step: number
  timing?: WorkerProfile
  clip?: TapeState
  data: ArrayBuffer
  cost: number
  end: number
  candidates: number
  contacts: number
}
type Reply = Frame | Transfer | { type: 'probe', seq: number, probe: ArrayBuffer } | { type: 'ready', backend: 'TS' | 'WASM', shapes?: ArrayBuffer } | { type: 'error', message: string }

interface Interactive {
  input: ReturnType<typeof denseTouch>
  clock: ReturnType<typeof densePlayback>
  timeline: ReturnType<typeof denseTimeline>
  analyzer: ReturnType<typeof denseAnalyzer>
}

/** 槽位涵盖在途和已到达的帧。仅无交互的纯位姿压测允许提前排入下一步。 */
export function runDenseWorker(renderer: ReturnType<typeof createRigidBatch3D | typeof createInterpolatedRigidBatch3D>, camera: Camera3D, driver: Driver, finish: (text: string) => void, fail: (error: unknown) => void, driven = false, session?: Interactive | { trial: DenseTrial, workerPath?: string }) {
  const { input, clock, timeline, analyzer } = session && 'input' in session ? session : {}
  const trial = session && 'trial' in session ? session.trial : undefined
  const prefetch = trial?.prefetch
  const policy = session && !prefetch ? createPoseTransferPolicy3D() : undefined
  const decoder = policy && createPoseStreamDecoder3D(renderer.count)
  // 每槽从发出到回包保存起点，从回包到提交保存同一请求的往返耗时。
  const capacity = trial?.capacity ?? 2
  const trips = new Float64Array(capacity)
  const arrived = trial && new Float64Array(capacity)
  let drawGap = 0
  let upload = 0
  if (!renderer.depth || typeof wx.createWorker !== 'function') {
    throw new Error('独立物理需要 Worker 和 WebGL 深度缓冲')
  }
  const smooth = 'setShapes' in renderer
  const warm = 32
  const total = driven || session ? Infinity : warm + 120
  const launched = Date.now()
  const worker = wx.createWorker(session && 'trial' in session && session.workerPath ? session.workerPath : 'workers/dense.js')
  const slots: (Frame | undefined)[] = Array.from({ length: capacity })
  const intervals = new Map<number, number>()
  const updates = new Map<number, number>()
  let draws = 0
  let lastUpdate = 0
  let lastTime = 0
  let cursor = 0
  let immediate = false
  let nextStep = 0
  let requestedFocus = -1
  let interpolated = 0
  let repeated = 0
  let updateSlow = 0
  function percentile(histogram: Map<number, number>, count: number, p: number) {
    let rank = Math.ceil(count * p)
    for (const [ms, n] of [...histogram].sort(([a], [b]) => a - b)) {
      rank -= n
      if (rank <= 0) {
        return ms
      }
    }
    throw new Error('无有效样本')
  }
  let running = true
  let cancel: (() => void) | undefined
  let watchdog: ReturnType<typeof setInterval> | undefined
  let sent = 0
  let received = 0
  let shown = 0
  let backend = ''
  let first = 0
  let draining = false
  let start = 0
  let lastDraw = 0
  let lastMessage = launched
  let lastStep = 0
  let startStep = 0
  let cost = 0
  let contacts = 0
  let candidates = 0
  let reference = 0
  let digest = 0
  let slow = 0
  function stop() {
    if (!running) {
      return
    }
    running = false
    cancel?.()
    if (watchdog !== undefined) {
      clearInterval(watchdog)
    }
    worker.terminate()
    slots.fill(undefined)
  }
  function abort(reason: unknown) {
    if (running) {
      stop()
      fail(reason)
    }
  }
  function request(action?: TapeAction) {
    if (running && sent < total) {
      sent++
      const force = action ? undefined : input?.take()
      const dynamics = action ? undefined : clock?.takeParameters()
      requestedFocus = input?.focus ?? -1
      if (session) {
        trips[(sent - 1) % capacity] = lastMessage = Date.now()
      }
      if (trial) {
        worker.postMessage(trialStep(trial, policy?.enabled))
        return
      }
      const measure = analyzer?.enabled && !action && input?.debug
      const capture = measure ? analyzer.take() : undefined
      worker.postMessage({
        type: 'step',
        ...(policy?.enabled && { delta: true }),
        ...(measure ? { analysis: analyzer.threshold } : {}),
        ...(capture && { capture }),
        ...(action && { action }),
        ...(force && { force }),
        ...(input?.debug && { debug: true, focus: requestedFocus }),
        ...(dynamics && { dynamics }),
      })
    }
  }
  function requestAhead() {
    // 单 Worker 串行求解；流水模式无需等上一步跨桥返回再开启下一步。
    if (prefetch) {
      for (let free = slots.length - (sent - shown); free > 0 && prefetch(sent, received); free--) {
        request()
      }
    }
  }
  function receive(message: Reply) {
    if (!running) {
      return
    }
    lastMessage = Date.now()
    if (message.type === 'checkpoint') {
      const cancel = timeline?.transfer?.(message) === 'cancel'
      worker.postMessage({ type: 'resume', cancel })
      return
    }
    if (message.type === 'progress' || message.type === 'archive') {
      timeline?.transfer?.(message)
      return
    }
    if (message.type === 'error') {
      throw new Error(message.message)
    }
    if (message.type === 'probe') {
      if (message.seq === shown) {
        input?.resample(message.probe)
      }
      return
    }
    if (message.type === 'ready' && !backend) {
      if (smooth) {
        if (!message.shapes || message.shapes.byteLength !== renderer.count * 16) {
          throw new Error('Worker 形状流无效')
        }
        const shapes = new Float32Array(message.shapes)
        renderer.setShapes(shapes)
        input?.shapes(shapes)
      }
      backend = message.backend
      if (prefetch) {
        requestAhead()
      }
      else {
        request()
        if (!session) {
          request()
        }
      }
      return
    }
    if (message.type !== 'frame') {
      throw new Error('重复的 Worker 初始化消息')
    }
    const bytes = message.delta ? poseDeltaBytes3D(renderer.count) : renderer.bytes
    if (message.seq !== received + 1 || message.seq > sent
      || message.data?.byteLength !== (message.debug ? debugBytes(renderer.count, bytes) : bytes)
      || !Number.isFinite(message.end) || !Number.isFinite(message.cost)) {
      throw new Error('Worker 帧序或矩阵长度异常')
    }
    if (prefetch && (message.step !== message.seq || message.debug || message.delta || message.mask || message.clip || message.timing)) {
      throw new Error('纯位姿压测收到了非原始快照')
    }
    if (session) {
      const trip = lastMessage - trips[received % capacity]!
      if (trial && (trip < 0 || trip > 15000)) {
        throw new Error('Worker 响应超时或时钟异常')
      }
      trips[received % capacity] = trip
      if (arrived) {
        arrived[received % capacity] = lastMessage
      }
      if (policy && !message.clip && !message.time) {
        policy.observe(trip - message.cost)
      }
    }
    slots[received++ % capacity] = message
    requestAhead()
    driver.offer?.()
  }
  function tick() {
    if (!running) {
      return
    }
    try {
      const now = Date.now()
      if ((!backend || sent > received) && now - lastMessage > 15000) {
        throw new Error('独立物理线程超时')
      }
      // 播放落后至多一步。缺帧时停在上一快照，不外推，也不在恢复后追赶积压时间。
      const target = smooth && shown ? cursor + Math.max(0, now - lastTime) * 0.06 : shown + 1
      const frame = !draining && (session || target > shown) ? slots[shown % capacity] : undefined
      if (!frame && (!shown || prefetch)) {
        return
      }
      if (analyzer?.enabled && !clock?.paused && shown && timeline?.state.mode !== 'replay') {
        drawGap = Math.max(drawGap, now - lastTime)
      }
      else {
        drawGap = 0
      }
      lastTime = now
      const sampling = !session && shown >= warm
      if (sampling) {
        const duration = now - lastDraw
        draws++
        intervals.set(duration, (intervals.get(duration) ?? 0) + 1)
        if (duration > 1000 / 30) {
          slow++
        }
      }
      lastDraw = now
      const roundTrip = trips[shown % capacity]!
      const readyWait = arrived ? now - arrived[shown % capacity]! : 0
      if (frame) {
        slots[shown++ % capacity] = undefined
        if (!session && (shown <= warm || !driven || now - start < 300000)) {
          request()
        }
        const before = trial || frame.timing ? Date.now() : 0
        const pose = decoder && policy?.enabled
          ? decoder.decode(frame.data, !!frame.delta, frame.debug ? debugBytes(renderer.count, 0) : 0)
          : new Float32Array(frame.data, 0, renderer.bytes / 4)
        const packet = input && frame.debug ? debugViews(renderer.count, frame.data, pose) : undefined
        trial?.verify?.(frame, pose)
        renderer.pack(camera, pose)
        input?.pose(pose, packet?.hits, packet?.probe)
        if (trial || frame.timing) {
          const elapsed = Date.now() - before
          if (trial && elapsed < 0) {
            throw new Error('上传时钟回退')
          }
          upload = Math.max(0, elapsed)
        }
        timeline?.displayed(now, frame.clip, clock?.paused)
        if (shown === 1) {
          first = now - launched
        }
        if (shown > 8 && shown <= warm) {
          reference += frame.contacts
          digest = (Math.imul(digest, 31) + frame.contacts) | 0
        }
        if (shown === warm) {
          start = lastUpdate = now
          startStep = frame.end
        }
        if (!session && shown > warm) {
          const gap = now - lastUpdate
          updates.set(gap, (updates.get(gap) ?? 0) + 1)
          if (gap > 1000 / 30) {
            updateSlow++
          }
          lastUpdate = now
          lastStep = frame.end
          cost += frame.cost
          contacts += frame.contacts
          candidates += frame.candidates
        }
      }
      // 重绘仅复用已上传的 VBO，不再次穿越消息桥或提交矩阵。
      if (shown === total || (driven && frame && shown > warm && now - start >= 300000)) {
        draining = true
      }
      const previous = cursor
      cursor = input && frame ? shown === 1 ? 1 : shown - 1 : Math.min(shown, target)
      const alpha = cursor - (shown - 1)
      if (sampling) {
        if (cursor === previous) {
          repeated++
        }
        else if (alpha < 1) {
          interpolated++
        }
      }
      if (trial) {
        if (frame) {
          const submit = Date.now()
          renderer.draw(1)
          const end = Date.now()
          if (end < submit) {
            throw new Error('提交时钟回退')
          }
          const report = trial(end, frame, roundTrip, upload + (end - submit), sent, readyWait, now)
          if (report) {
            if (renderer.getError()) {
              throw new Error('WebGL 提交异常')
            }
            stop()
            finish(report)
            return
          }
          requestAhead()
        }
      }
      else if (input && smooth) {
        // 仅将交互响应的显示相位提前，不推进物理时钟。下次更新前不能倒退。
        if (frame) {
          immediate = !!frame.time
        }
        // 接触与速度是已完成物理步的观测，不能叠在上一帧的插值位置上。
        const submit = frame?.timing ? Date.now() : 0
        const phase = immediate || input.debug ? 1 : alpha
        const view = input.advanceCamera(now, phase)
        if (frame || view || !input.debug || clock?.paused || input.needsDraw) {
          if (view) {
            renderer.setCamera(view)
          }
          const clip = timeline?.state
          const event = clip?.mode === 'replay' && clip.pair
          renderer.draw(phase, event ? clip.first : input.highlight(now, 0), event ? clip.second : input.highlight(now, 1), input.feedback(now, phase, frame?.mask))
          if (frame?.timing && analyzer?.enabled) {
            const wireBytes = frame.data.byteLength + (frame.mask?.byteLength ?? 0)
            analyzer.observe(now, frame, frame.timing, drawGap, roundTrip, upload, Math.max(0, Date.now() - submit), wireBytes)
            drawGap = 0
          }
          input.submitted(phase, frame?.time ?? 0, frame?.affected ?? 0)
          if (input.debug && frame?.debug && frame.clip?.mode !== 'replay') {
            clock?.displayed(now, frame.step, frame.contacts)
          }
        }
      }
      else {
        renderer.draw(alpha)
      }
      // 先呈现和确认上一帧，再在同一个回调尾部发下一步。避免空等一帧，仍只允许一个在途请求。
      if (session && !prefetch && shown && sent === shown) {
        const due = now >= nextStep || (input?.pending === true && now + 1000 / 60 >= nextStep)
        const action = timeline?.next(now, input?.focus !== requestedFocus)
        if (action) {
          request(action)
        }
        else if (timeline?.state.mode !== 'replay' && (clock ? clock.allow(due) : due)) {
          request()
          const interval = 1000 / 60
          nextStep = clock?.paused || now >= nextStep + interval ? now + interval : nextStep + interval
        }
        else if (clock?.paused && input?.debug && input.focus !== requestedFocus) {
          requestedFocus = input.focus
          worker.postMessage({ type: 'probe', focus: requestedFocus })
        }
      }
      if (draining && cursor === shown) {
        if (renderer.getError() || now <= start || lastStep <= startStep || !contacts || !reference) {
          throw new Error('Worker 采样或 WebGL 状态异常')
        }
        const samples = shown - warm
        const report = `独立线程 ${backend}${smooth ? ' · GPU 插值' : ''} · 首帧就绪 ${first} ms · ${now - start} ms
渲染 ${(draws * 1000 / (now - start)).toFixed(2)} FPS · 画面变化 ${((draws - repeated) * 1000 / (now - start)).toFixed(2)} FPS
物理 ${(samples * 1000 / (lastStep - startStep)).toFixed(2)} Hz · 含打包 ${(cost / samples).toFixed(2)} ms/步
渲染 P95/P99 ${percentile(intervals, draws, 0.95)}/${percentile(intervals, draws, 0.99)} ms · 慢帧 ${slow}/${draws}
快照 P95/P99 ${percentile(updates, samples, 0.95)}/${percentile(updates, samples, 0.99)} ms · 慢帧 ${updateSlow}/${samples}
快照 ${samples} · 插值 ${interpolated} · 重绘 ${repeated}
${renderer.bytes} B/步 · 静态 ${smooth ? renderer.count * 16 : 0} B
候选 ${candidates} · 接触 ${contacts} · 第 9–32 步接触/摘要 ${reference}/${digest}`
        stop()
        finish(report)
      }
    }
    catch (error) {
      abort(error)
    }
  }
  try {
    worker.onError?.(event => abort(event.error ?? event))
    worker.onProcessKilled?.(() => abort('Worker 已被系统回收'))
    worker.onMessage((message) => {
      try {
        const reply = 'type' in message ? message : message.message
        receive(reply as Reply)
      }
      catch (error) {
        abort(error)
      }
    })
    cancel = driver.start(tick)
    worker.postMessage({ type: 'init', count: renderer.count, driven: driven || !!trial, smooth })
    if (trial) {
      // RAF 本身停摆时，tick 内的消息超时检查也不会再执行。
      watchdog = setInterval(() => {
        if (Date.now() - lastMessage > 15000) {
          abort('连续 15 秒没有新快照')
        }
      }, 5000)
    }
    return stop
  }
  catch (error) {
    stop()
    throw error
  }
}
