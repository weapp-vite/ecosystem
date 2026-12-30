import type { Camera3D } from '@wevu/pixijs/3d'
import type { canvasTouch } from '../src/engines/canvasTouch'
import { createProjection3D } from '@wevu/pixijs/3d'

type Point = [number, number, number]
type TouchEvent = Parameters<typeof canvasTouch>[1]
interface Rect { left: number, top: number, width: number, height: number }
interface Finger { id: number, x: number, y: number }

const pitchLimit = Math.PI / 2 - 0.04
const decayMs = 140
const clamp = (value: number, limit: number) => Math.min(limit, Math.max(-limit, value))

/** 围绕刚体场景旋转。双指中点固定在目标深度平面上，距离变化控制推拉。 */
export function denseCamera(camera: Camera3D, rect: Rect) {
  const home: Point = [...camera.position ?? [0, 0, 5]]
  const origin: Point = [...camera.target ?? [0, 0, 0]]
  const eye: Point = [...home]
  const target: Point = [...origin]
  camera.position = eye
  camera.target = target
  const dx = eye[0] - target[0]
  const dy = eye[1] - target[1]
  const dz = eye[2] - target[2]
  const distance = Math.hypot(dx, dy, dz)
  const focal = createProjection3D(1, 1, camera).project(target)!.scale * distance
  const yaw0 = Math.atan2(dx, dz)
  const pitch0 = Math.asin(dy / distance)
  const fingers: Finger[] = []
  let yaw = yaw0
  let pitch = pitch0
  let radius = distance
  let dirty = false
  let last = 0
  let vx = 0
  let vy = 0
  let zoom = 0
  let orbit = true
  let anchorX = 0
  let anchorY = 0

  function halt() {
    vx = vy = zoom = 0
  }
  function stop() {
    fingers.length = 0
    halt()
  }
  function move(x: number, y: number, ratio: number) {
    if (orbit) {
      yaw -= x * Math.PI
      pitch = clamp(pitch + y * Math.PI, pitchLimit)
    }
    else {
      const next = Math.min(distance * 2, Math.max(distance / 8, radius * ratio))
      // 平移按当前投影比例换算；缩放时补偿两指中心偏离屏幕中心的距离。
      const right = (anchorX * (radius - next) - x * next) / focal
      const up = (y * next - anchorY * (radius - next)) / focal
      const sin = Math.sin(yaw)
      const cos = Math.cos(yaw)
      const rise = Math.sin(pitch)
      target[0] += right * cos - up * rise * sin
      target[1] += up * Math.cos(pitch)
      target[2] -= right * sin + up * rise * cos
      // 场地以初始目标为中心、最小角为原点。限制焦点越界，放大后仍可找回场景。
      for (let k = 0; k < 3; k++) {
        const bound = Math.abs(origin[k]!) + 0.2 * next
        target[k] = origin[k]! + clamp(target[k]! - origin[k]!, bound)
      }
      radius = next
      anchorX += x
      anchorY += y
    }
    const horizontal = radius * Math.cos(pitch)
    eye[0] = target[0] + horizontal * Math.sin(yaw)
    eye[1] = target[1] + radius * Math.sin(pitch)
    eye[2] = target[2] + horizontal * Math.cos(yaw)
    dirty = true
  }
  return {
    stop,
    reset() {
      stop()
      yaw = yaw0
      pitch = pitch0
      radius = distance
      for (let k = 0; k < 3; k++) {
        eye[k] = home[k]!
        target[k] = origin[k]!
      }
      dirty = true
    },
    handle(phase: 'start' | 'move' | 'end' | 'cancel', event: TouchEvent) {
      const time = Date.now()
      const changed = event.changedTouches
      if (phase === 'end' || phase === 'cancel') {
        const before = fingers.length
        const ids = Array.from(changed?.length ? changed : event.touches ?? [], t => t.identifier ?? -1)
        for (let i = before - 1; i >= 0; i--) {
          const listed = ids.includes(fingers[i]!.id)
          if (changed?.length ? listed : !listed) {
            fingers.splice(i, 1)
          }
        }
        if (fingers.length === before) {
          return
        }
        // 两指常分两次抬起；只在最后一指释放时开始衰减，不能刷新上一次移动时间。
        if (phase === 'cancel' || time - last > 80) {
          halt()
        }
        if (!fingers.length) {
          last = time
        }
        return
      }
      const list = changed?.length ? changed : event.touches
      if (!list?.length) {
        return
      }
      const a = fingers[0]
      const b = fingers[1]
      const ax = a?.x ?? 0
      const ay = a?.y ?? 0
      const bx = b?.x ?? 0
      const by = b?.y ?? 0
      let updated = false
      for (let i = 0; i < list.length; i++) {
        const t = list[i]!
        const id = t.identifier ?? -1
        const x = (t.x ?? (t.clientX! - rect.left)) / rect.width - 0.5
        const y = (t.y ?? (t.clientY! - rect.top)) / rect.height - 0.5
        if (!Number.isFinite(x + y)) {
          continue
        }
        const finger = fingers.find(f => f.id === id)
        if (phase === 'start' && !finger && fingers.length < 2) {
          fingers.push({ id, x, y })
          updated = true
        }
        else if (phase === 'move' && finger) {
          finger.x = x
          finger.y = y
          updated = true
        }
      }
      if (!updated) {
        return
      }
      const dt = Math.max(8, time - last)
      last = time
      if (phase === 'start' || !a) {
        halt()
        return
      }
      orbit = !b
      let x = a.x - ax
      let y = a.y - ay
      let ratio = 1
      if (b) {
        anchorX = (ax + bx) / 2
        anchorY = (ay + by) / 2
        x = (a.x + b.x) / 2 - anchorX
        y = (a.y + b.y) / 2 - anchorY
        const min = 12 / rect.width
        ratio = Math.max(min, Math.hypot(ax - bx, ay - by)) / Math.max(min, Math.hypot(a.x - b.x, a.y - b.y))
      }
      move(x, y, ratio)
      vx = clamp(x / dt, 0.0008)
      vy = clamp(y / dt, 0.0008)
      zoom = clamp(Math.log(ratio) / dt, 0.002)
    },
    advance(now: number) {
      if (!fingers.length && (vx || vy || zoom) && now > last) {
        const decay = Math.exp(-Math.min(64, now - last) / decayMs)
        const dt = decayMs * (1 - decay)
        last = now
        move(vx * dt, vy * dt, Math.exp(zoom * dt))
        vx *= decay
        vy *= decay
        zoom *= decay
        if (Math.max(Math.abs(vx), Math.abs(vy), Math.abs(zoom)) < 0.00001) {
          halt()
        }
      }
      const changed = dirty
      dirty = false
      return changed
    },
  }
}
