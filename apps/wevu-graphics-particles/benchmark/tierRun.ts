import type { Camera3D } from '@wevu/pixijs/3d'
import type { Signal, StepSummary } from './tierScene'
import { createInterpolatedRigidBatch3D, createPosePicker3D } from '@wevu/pixijs/physics'
import { frameDrivers } from './scheduling'
import { population, tierStats } from './tierStats'

type Message = { type: 'warm', step: number } | { type: 'ready', shapes: ArrayBuffer, pose: ArrayBuffer }
  | { type: 'error', message: string } | (StepSummary & { type: 'frame', pose: ArrayBuffer })
type Output = NonNullable<ReturnType<ReturnType<typeof tierStats>['read']>>
interface Events {
  warm: (step: number) => void
  data: (value: Output) => void
  hint: (text: string) => void
  fail: (error: unknown) => void
}

const camera: Camera3D = { position: [57, 35, 65], target: [5, 5, 50] }
const width = 640
const height = 320
const period = 1000 / 60

/** 单在途物理，画布独立刷新。只在有新快照时上传位姿，插值由顶点着色器完成。 */
export function runTiers(canvas: WechatMiniprogram.Canvas, full: boolean, duration: number, events: Events) {
  const renderer = createInterpolatedRigidBatch3D(canvas, population)
  let worker: WechatMiniprogram.Worker | undefined
  let cancel: (() => void) | undefined
  let watchdog: ReturnType<typeof setInterval> | undefined
  let closed = false
  let flight = false
  let deadline = 0
  let nextDraw = 0
  let lastReply = Date.now()
  let uploaded = 0
  let arrival = 0
  let blendMs = period
  let start = 0
  let lastUI = 0
  let active = -1
  let acknowledged = 0
  let issued = 0
  let alpha = 1
  let previous: Float32Array | undefined
  let current: Float32Array | undefined
  let queued: Float32Array | undefined
  let picker: ReturnType<typeof createPosePicker3D> | undefined
  let sample: ReturnType<typeof tierStats> | undefined
  const actions: Signal[] = []

  function stop() {
    if (closed) {
      return
    }
    closed = true
    if (watchdog !== undefined) {
      clearInterval(watchdog)
    }
    cancel?.()
    worker?.terminate()
    renderer.dispose()
  }
  function failed(reason: unknown) {
    if (!closed) {
      stop()
      events.fail(reason)
    }
  }
  function request(now: number) {
    if (!sample || flight || closed || now - start >= duration || (now + 0.75 < deadline && !actions.length)) {
      return
    }
    // 落后时不补跑多个子步；超时在实际 Hz 上体现。
    deadline = Math.abs(now - deadline) > period / 2 ? now + period : deadline + period
    flight = true
    worker!.postMessage({ type: 'step', actions: actions.splice(0) })
  }
  function draw() {
    if (closed || !sample) {
      return
    }
    try {
      const now = Date.now()
      request(now)
      // 时钟脚本或 120 Hz 画布都可能在同一显示周期回调多次。只限制绘制，不挤占物理请求。
      if (now + 1 < nextDraw) {
        return
      }
      nextDraw = now - nextDraw >= period ? now + period : nextDraw + period
      const fresh = !!queued
      if (queued) {
        previous = current
        current = queued
        queued = undefined
        renderer.pack(camera, current)
        blendMs = Math.max(period, Math.min(250, arrival - uploaded))
        uploaded = arrival
      }
      alpha = Math.min(1, Math.max(0, (now - uploaded) / blendMs))
      renderer.draw(alpha, active)
      sample.draw(now, alpha, fresh)
      const done = now - start >= duration
      if (done || now - lastUI >= 500) {
        if (renderer.getError()) {
          throw new Error('WebGL 绘制异常')
        }
        const value = sample.read(now, done)
        if (value) {
          lastUI = now
          if (done) {
            stop()
          }
          events.data(value)
        }
      }
    }
    catch (error) {
      failed(error)
    }
  }
  function receive(message: Message) {
    const now = lastReply = Date.now()
    if (message.type === 'error') {
      throw new Error(message.message)
    }
    if (message.type === 'warm') {
      events.warm(message.step)
      worker!.postMessage({ type: 'warm' })
      return
    }
    if (message.pose.byteLength !== renderer.bytes) {
      throw new Error('物理快照长度错误')
    }
    if (message.type === 'ready') {
      const shapes = new Float32Array(message.shapes)
      renderer.setShapes(shapes)
      current = previous = new Float32Array(message.pose)
      renderer.pack(camera, current)
      renderer.draw()
      picker = createPosePicker3D(width, height, camera, shapes)
      uploaded = start = deadline = lastUI = Date.now()
      nextDraw = start + period
      sample = tierStats(start, full)
      events.warm(60)
      cancel = frameDrivers(canvas, Date.now)[0]!.start(draw)
      request(start)
      return
    }
    if (!flight || !sample) {
      throw new Error('过期或重复物理快照')
    }
    flight = false
    arrival = now
    queued = new Float32Array(message.pose)
    sample.receive(message, now)
    if (message.input > acknowledged) {
      acknowledged = message.input
      if (acknowledged === issued) {
        active = message.selected
        events.hint(`已响应 #${active + 1} · 输入 ${acknowledged} 次 · 第 ${message.tick} 步`)
      }
    }
    request(now)
  }
  function send(signal: Signal) {
    if (closed || !sample) {
      return
    }
    issued++
    actions.push(signal)
    try {
      request(Date.now())
    }
    catch (error) {
      failed(error)
    }
  }
  try {
    renderer.resize(width, height)
    worker = wx.createWorker('workers/tiers.js')
    worker.onError?.(e => failed(e.error ?? e))
    worker.onProcessKilled?.(() => failed('物理 Worker 已回收'))
    worker.onMessage((message) => {
      if (!closed) {
        try {
          receive(('type' in message ? message : message.message) as Message)
        }
        catch (error) {
          failed(error)
        }
      }
    })
    watchdog = setInterval(() => {
      if (Date.now() - lastReply > 15000) {
        failed('等待 Worker 快照超时')
      }
    }, 3000)
    worker.postMessage({ type: 'init', full })
  }
  catch (error) {
    stop()
    throw error
  }
  return {
    stop,
    touch(x: number, y: number) {
      if (!previous || !current || !picker || closed) {
        return
      }
      // 按下才建拾取索引；以屏幕正在显示的两帧和相位命中，不取更新但未提交的快照。
      picker.update(previous)
      picker.update(current)
      picker.display(alpha)
      const hit = picker.pick(x * width, y * height)
      if (!hit) {
        events.hint('请点选画面中的球体或盒体')
        return
      }
      active = hit.id
      send({ kind: 'focus', id: active })
    },
    push() {
      if (active < 0) {
        events.hint('请先点选刚体，或点「远场唤醒」')
        return
      }
      send({ kind: 'push', id: active })
    },
    remote() {
      active = -1
      send({ kind: 'remote', id: -1 })
    },
  }
}
