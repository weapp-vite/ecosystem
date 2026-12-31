import type { Camera3D } from '@wevu/pixijs/3d'
import type { RigidFeedback3D } from '@wevu/pixijs/physics'
import { createProjection3D } from '@wevu/pixijs/3d'
import { createPosePicker3D } from '@wevu/pixijs/physics'
import { canvasTouch } from '../src/engines/canvasTouch.ts'
import { denseCamera } from './denseCamera.ts'
import { denseFeedback, denseLens } from './denseFeedback.ts'
import { denseVectors } from './denseVectors.ts'

type Point = [number, number, number]
interface Rect { left: number, top: number, width: number, height: number }
export interface Force {
  slot: number
  kind: 'drag' | 'burst' | 'field'
  id: number
  time: number
  target: Point
}
interface Grip {
  finger: number
  start: number
  x: number
  y: number
  tipX: number
  tipY: number
  offsetX: number
  offsetY: number
  center: Point
  force: Force
  active: boolean
  tested: number
  feedback: number
  released: boolean
  until: number
}

/** 两个独立抓取槽。命中时固定深度与初始偏移，移动时不再次拾取。 */
function bodyTouch(camera: Camera3D, rect: Rect, report: (text: string) => void, maxX?: number) {
  // 渲染缓冲为正方形，屏幕宽高可能因 rpx 取整或宿主缩放不同。
  const projection = createProjection3D(rect.width, rect.width, camera)
  const feedback = denseFeedback(rect.width, projection)
  const eye = camera.position!
  const center = camera.target!
  const normal: Point = [eye[0] - center[0], eye[1] - center[1], eye[2] - center[2]]
  const grips: (Grip | undefined)[] = [undefined, undefined]
  let picker: ReturnType<typeof createPosePicker3D> | undefined
  let reported = 0
  let acknowledgment: Grip | undefined
  let last = 0
  const label = () => grips.map(g => g ? `#${g.force.id + 1}` : '').filter(Boolean).join(' + ')
  function cancel(event?: Parameters<typeof canvasTouch>[1]) {
    const changed = event?.changedTouches
    if (!changed?.length) {
      feedback.cancel(0)
      feedback.cancel(1)
      grips.fill(undefined)
      return
    }
    for (let i = 0; i < changed.length; i++) {
      const slot = grips.findIndex(g => g?.finger === (changed[i]!.identifier ?? -1))
      if (slot >= 0) {
        feedback.cancel(slot)
        grips[slot] = undefined
      }
    }
  }
  return {
    cancel,
    shapes(data: Float32Array) {
      picker = createPosePicker3D(rect.width, rect.width, camera, data)
    },
    handle(phase: 'start' | 'move' | 'end', event: Parameters<typeof canvasTouch>[1]) {
      const time = Date.now()
      const list = event.changedTouches?.length ? event.changedTouches : phase === 'end' ? undefined : event.touches
      if (!list?.length && phase === 'end') {
        for (const [i, grip] of grips.entries()) {
          if (grip && !Array.from(event.touches ?? []).some(t => t.identifier === grip.finger)) {
            grips[i] = undefined
          }
        }
      }
      if (!list) {
        return
      }
      for (let i = 0; i < list.length; i++) {
        const touch = list[i]!
        const finger = touch.identifier ?? -1
        const x = touch.x ?? (touch.clientX! - rect.left)
        const y = (touch.y ?? (touch.clientY! - rect.top)) * rect.width / rect.height
        const grip = grips.find(g => g && !g.released && g.finger === finger)
        if (phase === 'start') {
          const slot = grips.findIndex(g => !g || (g.released && !g.active))
          if (grip || slot < 0) {
            continue
          }
          const hit = picker?.pick(x, y, maxX)
          if (!hit || grips.some(g => g && !g.released && g.force.id === hit.id)) {
            if (!grips.some(g => g && !g.released)) {
              report('未命中，请触摸刚体')
            }
            continue
          }
          const p = projection.project(hit.center)
          if (!p) {
            continue
          }
          grips[slot] = {
            finger,
            x,
            y,
            start: time,
            tipX: x,
            tipY: y,
            center: hit.center,
            offsetX: p.x - x,
            offsetY: p.y - y,
            force: { slot, kind: 'drag', id: hit.id, target: hit.center, time },
            active: false,
            tested: hit.tested,
            feedback: -1,
            released: false,
            until: Infinity,
          }
          continue
        }
        if (!grip) {
          continue
        }
        if (!Number.isFinite(x + y)) {
          if (phase === 'end') {
            grips[grips.indexOf(grip)] = undefined
          }
          continue
        }
        if (phase === 'move' && (x !== grip.tipX || y !== grip.tipY)) {
          feedback.trace(grip.force.slot, grip.tipX, grip.tipY, x, y, time)
        }
        grip.tipX = x
        grip.tipY = y
        if (grip.active || (x - grip.x) ** 2 + (y - grip.y) ** 2 >= 16) {
          const target = projection.unprojectToPlane(x + grip.offsetX, y + grip.offsetY, { normal, point: grip.center })
          if (target) {
            grip.active = true
            grip.force.target = target
            grip.force.time = time
          }
        }
        if (phase === 'end') {
          grip.released = true
          grip.until = time + 180
          if (!grip.active && time - grip.start < 350) {
            grip.active = true
            grip.force.kind = 'burst'
            feedback.burst(grip.force.slot, grip.force.id, time)
            grip.force.time = time
          }
          else if (grip.force.kind === 'field') {
            grip.active = false
          }
        }
      }
    },
    get active() { return !!(grips[0] || grips[1]) },
    get pending() {
      return grips.some(g => g?.active && g.force.time > last)
    },
    take() {
      const now = Date.now()
      acknowledgment = undefined
      let forces: Force[] | undefined
      for (const g of grips) {
        if (!g) {
          continue
        }
        if (!g.active && !g.released && now - g.start >= 350) {
          g.active = true
          g.force.kind = 'field'
          g.force.time = now
        }
        if (g.active) {
          forces ??= []
          forces.push(g.force)
          if (!acknowledgment || g.force.time > acknowledgment.force.time) {
            acknowledgment = g
          }
          last = Math.max(last, g.force.time)
          if (g.released) {
            g.active = false
          }
        }
      }
      return forces
    },
    pose(data: Float32Array) {
      feedback.pose(data)
      picker?.update(data)
    },
    feedback(now: number, alpha: number, mask?: ArrayBuffer) {
      const frame = feedback.begin(now, alpha, mask)
      for (const g of grips) {
        if (g && !g.released) {
          feedback.grip(g.force.slot, g.force.id, g.tipX, g.tipY, g.force.kind === 'field' ? g.force.target : undefined, g.start)
        }
      }
      return frame
    },
    highlight(now: number, slot: number) {
      const g = grips[slot]
      if (g && now >= g.until) {
        grips[slot] = undefined
      }
      return grips[slot]?.force.id ?? -1
    },
    submitted(alpha: number, time: number, affected: number) {
      picker?.display(alpha)
      const now = Date.now()
      for (const g of grips) {
        if (g && g.feedback < 0) {
          g.feedback = now - g.start
          report(`选中 ${label()} · 候选 ${g.tested} · 高亮提交 ${g.feedback} ms`)
        }
      }
      if (time > reported) {
        const g = acknowledgment
        if (g && grips.includes(g) && (g.released || now - reported >= 100)) {
          reported = time
          const action = g.force.kind === 'field' ? '吸引力场' : g.force.kind === 'burst' ? '冲击' : '拖拽'
          report(`${action} ${label()} · 施力 ${affected} 次 · 高亮 ${g.feedback} ms · 物理提交 ${now - time} ms`)
        }
      }
    },
  }
}

export type DenseMode = 'bodies' | 'camera' | 'lens' | 'follow'

/** 独立环绕偏移，不改动全景相机；目标和绘制共用同一对快照与相位。 */
function followBody(id: number, camera: Camera3D, rect: Rect) {
  const offset: Point = [0, 0, 0]
  for (let i = 0; i < 3; i++) {
    offset[i] = camera.position![i]! - camera.target![i]!
  }
  const scale = 5 / Math.hypot(...offset)
  const local: Camera3D = { position: [offset[0] * scale, offset[1] * scale, offset[2] * scale], target: [0, 0, 0] }
  const orbit = denseCamera(local, rect)
  const position: Point = [0, 0, 0]
  const target: Point = [0, 0, 0]
  const view = { position, target }
  let nearDepth = 0
  let lastPose: Float32Array | undefined
  let lastMix = -1
  return {
    id,
    orbit,
    get nearDepth() { return nearDepth },
    update(now: number, a: Float32Array, b: Float32Array, alpha: number) {
      if (!orbit.advance(now) && b === lastPose && alpha === lastMix) {
        return
      }
      lastPose = b
      lastMix = alpha
      for (let i = 0; i < 3; i++) {
        const k = id * 7 + i
        target[i] = a[k]! + (b[k]! - a[k]!) * alpha
        offset[i] = local.position![i]! - local.target![i]!
      }
      const radius = Math.hypot(...offset)
      const distance = Math.max(1.5, radius)
      for (let i = 0; i < 3; i++) {
        position[i] = target[i]! + offset[i]! * distance / radius
      }
      nearDepth = distance - 0.45
      return view
    },
  }
}

/** 切换控制权时丢弃上一模式的手势，保留画面中的两帧快照。 */
export function denseTouch(camera: Camera3D, rect: Rect, report: (text: string) => void) {
  const orbit = denseCamera(camera, rect)
  let body: ReturnType<typeof bodyTouch> | undefined = bodyTouch(camera, rect, report)
  let mode: DenseMode = 'bodies'
  let maxX: number | undefined
  let shapes: Float32Array | undefined
  let previous: Float32Array | undefined
  let current: Float32Array | undefined
  let mix = 1
  let restore = false
  let tracking: ReturnType<typeof followBody> | undefined
  let lens: ReturnType<typeof denseLens> | undefined
  let lensFinger: number | undefined
  let lensX = 0.5
  let lensY = 0.5
  let debug = false
  let hits: Uint8Array | undefined
  let probe: Float32Array | undefined
  let layers = 7
  let vectors: ReturnType<typeof denseVectors> | undefined
  let view = camera
  let changed = true
  let redraw = true
  const empty: RigidFeedback3D = { vertices: new Float32Array(0), used: 0, strength: 0 }

  function release() {
    redraw = true
    orbit.stop()
    if (tracking) {
      restore = true
      tracking = undefined
    }
    lensFinger = undefined
    body = undefined
    if (mode !== 'bodies') {
      return
    }
    body = bodyTouch(camera, rect, report, maxX)
    if (shapes) {
      body.shapes(shapes)
    }
    if (previous) {
      body.pose(previous)
    }
    if (current) {
      body.pose(current)
    }
    body.submitted(mix, 0, 0)
  }
  function follow(id: number) {
    mode = 'follow'
    release()
    tracking = followBody(id, camera, rect)
    report(`跟随 #${id + 1} · 单指环绕，双指缩放 · 再点跟随退出`)
  }
  function observe(phase: 'start' | 'move' | 'end', event: Parameters<typeof canvasTouch>[1]) {
    const point = canvasTouch(phase, event, lensFinger)
    if (phase === 'end') {
      if (point !== undefined) {
        lensFinger = undefined
      }
      return
    }
    if (!point) {
      return
    }
    const x = (point.x ?? (point.clientX! - rect.left)) / rect.width
    const y = (point.y ?? (point.clientY! - rect.top)) / rect.height
    if (!Number.isFinite(x + y)) {
      return
    }
    if (mode === 'lens') {
      lensFinger = point.identifier ?? -1
      lensX = Math.min(1, Math.max(0, x))
      lensY = Math.min(1, Math.max(0, y))
    }
    else if (phase === 'start' && current && shapes) {
      // 仅选择瞬间为当前视角建一次索引，跟随中不为万体逐帧重建。
      const picker = createPosePicker3D(rect.width, rect.width, camera, shapes)
      if (previous) {
        picker.update(previous)
      }
      picker.update(current)
      picker.display(mix)
      const hit = picker.pick(x * rect.width, y * rect.width, maxX)
      if (hit) {
        follow(hit.id)
      }
      else {
        report('未命中，请点选可见刚体')
      }
    }
  }
  return {
    follow,
    resize() {
      if (body) {
        // 拾取索引和反馈投影以逻辑宽度建场，重新绑定最近两帧而非重启 Worker。
        release()
      }
      else {
        orbit.stop()
        tracking?.orbit.stop()
        lensFinger = undefined
        redraw = true
      }
    },
    setMode(value: DenseMode) {
      if (mode === value) {
        return
      }
      mode = value
      release()
      if (mode === 'lens') {
        lens ??= denseLens()
      }
    },
    section(value?: number) {
      maxX = value
      release()
    },
    setDebug(enabled: boolean) {
      redraw = true
      debug = enabled
      hits = undefined
      probe = undefined
      vectors = undefined
    },
    get debug() { return debug },
    get focus() { return tracking?.id ?? -1 },
    // 位姿未变时仍要刷新手势、惯性、跟随、调试层和特效的最后一次清屏。
    get needsDraw() { return redraw || !!body?.active },
    setLayers(value: number) {
      layers = value
      redraw = true
    },
    resample(data: ArrayBuffer) {
      if (debug) {
        redraw = true
        probe = new Float32Array(data)
      }
    },
    resetCamera() {
      orbit.reset()
      maxX = undefined
      lensX = lensY = 0.5
      mode = mode === 'camera' ? 'camera' : 'bodies'
      release()
      return mode
    },
    advanceCamera(now: number, alpha: number) {
      if (tracking && current) {
        const next = tracking.update(now, previous ?? current, current, alpha)
        if (next) {
          view = next
          changed = true
        }
        return next
      }
      const moved = orbit.advance(now) || restore
      restore = false
      view = camera
      changed ||= moved
      return moved ? camera : undefined
    },
    handle(phase: 'start' | 'move' | 'end', event: Parameters<typeof canvasTouch>[1]) {
      redraw = true
      if (body) {
        body.handle(phase, event)
      }
      else if (mode === 'camera' || tracking) {
        (tracking?.orbit ?? orbit).handle(phase, event)
      }
      else {
        observe(phase, event)
      }
    },
    cancel(event?: Parameters<typeof canvasTouch>[1]) {
      redraw = true
      if (body) {
        body.cancel(event)
      }
      else if (mode === 'lens') {
        observe('end', event ?? {})
      }
      else {
        (tracking?.orbit ?? orbit).handle('cancel', event ?? {})
      }
    },
    shapes(data: Float32Array) {
      shapes = data
      body?.shapes(data)
    },
    pose(data: Float32Array, contacts?: Uint8Array, sample?: Float32Array) {
      previous = current
      current = data
      hits = debug ? contacts : undefined
      probe = debug ? sample : undefined
      body?.pose(data)
    },
    get pending() { return body?.pending ?? false },
    take: () => body?.take(),
    feedback(now: number, alpha: number, mask?: ArrayBuffer) {
      const frame = mode === 'lens' ? lens!(lensX, lensY) : body?.feedback(now, alpha, mask) ?? empty
      redraw = !!body && !!(frame.used || frame.strength)
      frame.maxX = tracking ? undefined : maxX
      frame.nearDepth = tracking?.nearDepth
      frame.contacts = hits
      frame.annotations = undefined
      if (layers && current && probe && probe[0] === (tracking?.id ?? -1)) {
        vectors ??= denseVectors()
        frame.annotations = vectors(view, changed, current, probe, layers, frame)
        changed = false
      }
      return frame
    },
    highlight: (now: number, slot: number) => tracking && !slot ? tracking.id : body?.highlight(now, slot) ?? -1,
    submitted(alpha: number, time: number, affected: number) {
      mix = alpha
      body?.submitted(alpha, time, affected)
    },
  }
}
