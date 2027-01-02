import type { RigidBody2D } from '../2d/rigidTypes'
import type { ContactPhase2D, RigidWorld2D } from '../2d/rigidWorld'
import type { DebugField, DebugNode } from './inspector'

/** 圆形与旋转矩形采用和求解器相同的中心、角度和尺寸。输入为物理世界坐标。 */
export function hitDebugBody(body: RigidBody2D, x: number, y: number) {
  const dx = x - body.x
  const dy = y - body.y
  if (body.shape === 'circle') {
    return dx * dx + dy * dy <= (body.width * body.width) / 4
  }
  const c = Math.cos(body.angle)
  const s = Math.sin(body.angle)
  return Math.abs(dx * c + dy * s) <= body.width / 2 && Math.abs(dy * c - dx * s) <= body.height / 2
}
export interface DebugBodyOptions {
  id: string
  label: string
  parent?: string
  /** 限制可编辑的质心坐标，不改变物理世界边界。 */
  bounds?: { left: number, right: number, top: number, bottom: number }
  /** 允许调试时移动静态碰撞体。 */
  editable?: boolean
  maxSpeed?: number
}
/** 通过世界方法回写，唤醒休眠体并同步碰撞索引，不直接修改只读句柄。 */
export function inspectRigidBody(world: RigidWorld2D, body: RigidBody2D, options: DebugBodyOptions): DebugNode {
  const { id, label, parent, bounds, editable = true, maxSpeed = 1e6 } = options
  const fields: DebugField[] = []
  function property(
    key: keyof Pick<RigidBody2D, 'x' | 'y' | 'vx' | 'vy' | 'angle' | 'mass'>,
    name: string,
    min: number,
    max: number,
    step: number,
    write?: (value: number) => void,
  ) {
    fields.push({ key, label: name, min, max, step, read: () => body[key], ...(editable && write ? { write } : {}) })
  }
  property('x', '位置 X', bounds?.left ?? -1e6, bounds?.right ?? 1e6, 8, x => world.move(body, x, body.y))
  property('y', '位置 Y', bounds?.top ?? -1e6, bounds?.bottom ?? 1e6, 8, y => world.move(body, body.x, y))
  if (body.mass > 0) {
    property('vx', '速度 X', -maxSpeed, maxSpeed, 30, v => world.setVelocity(body, v, body.vy))
    property('vy', '速度 Y', -maxSpeed, maxSpeed, 30, v => world.setVelocity(body, body.vx, v))
  }
  if (body.shape === 'box') {
    property('angle', '角度 rad', -1e6, 1e6, Math.PI / 12, a => world.setAngle(body, a))
  }
  property('mass', '质量', 0, Number.MAX_VALUE, 1)
  return { id, label, ...(parent !== undefined ? { parent } : {}), fields, hit: (x, y) => hitDebugBody(body, x, y) }
}
export interface DebugContact {
  readonly tick: number
  readonly phase: ContactPhase2D
  readonly a: string
  readonly b: string
}
/** 通过 onContact 收集已求解的实际接触对。每次 begin 只触发一次断点；不将两个中心的连线当作求解法线。 */
export function createContactMonitor(options: { capacity?: number, onBreak?: (contact: DebugContact) => void } = {}) {
  const { capacity = 48, onBreak } = options
  if (!Number.isSafeInteger(capacity) || capacity < 1 || capacity > 4096) {
    throw new RangeError('Invalid contact capacity')
  }
  const ids = new Map<RigidBody2D, string>()
  const bodies = new Map<string, RigidBody2D>()
  const active = new Map<string, DebugContact>()
  const events: DebugContact[] = []
  let head = 0
  let target: string | undefined
  let tick = 0
  let stopped = -1
  function contact(phase: ContactPhase2D, one: RigidBody2D, two: RigidBody2D) {
    const a = ids.get(one)
    const b = ids.get(two)
    if (!a || !b) {
      return
    }
    const key = a < b ? `${a.length}:${a}${b}` : `${b.length}:${b}${a}`
    if (phase === 'stay' && active.has(key)) {
      return
    }
    const entry = Object.freeze({ tick, phase, a, b })
    if (phase === 'end') {
      active.delete(key)
    }
    else {
      active.set(key, entry)
    }
    events[head++ % capacity] = entry
    if (phase === 'begin' && target && (target === a || target === b) && stopped !== tick) {
      stopped = tick
      onBreak?.(entry)
    }
  }
  return {
    register(id: string, body: RigidBody2D) {
      if (!id || bodies.has(id) || ids.has(body)) {
        throw new Error('Duplicate or invalid debug body')
      }
      ids.set(body, id)
      bodies.set(id, body)
    },
    remove(id: string) {
      const body = bodies.get(id)
      if (!body) {
        return false
      }
      ids.delete(body)
      bodies.delete(id)
      for (const [k, pair] of active) {
        if (pair.a === id || pair.b === id) {
          active.delete(k)
        }
      }
      if (id === target) {
        target = undefined
      }
      return true
    },
    /** 每个固定子步开始前通知序号。 */
    beginStep(next: number) {
      if (!Number.isSafeInteger(next) || next <= tick) {
        throw new RangeError('Expected increasing physics tick')
      }
      tick = next
    },
    onContact: contact,
    breakOn(id?: string) {
      if (id !== undefined && !bodies.has(id)) {
        throw new Error('Unknown debug body')
      }
      target = id
    },
    get breakpoint() {
      return target
    },
    get count() {
      return active.size
    },
    pairs: () => Array.from(active.values()),
    recent(limit = capacity) {
      if (!Number.isSafeInteger(limit) || limit < 0) {
        throw new RangeError('Invalid event count')
      }
      const list: DebugContact[] = []
      for (let i = 1; i <= Math.min(limit, events.length); i++) {
        list.push(events[(head - i) % capacity]!)
      }
      return list
    },
    clear() {
      active.clear()
      events.length = 0
      head = tick = 0
      stopped = -1
      target = undefined
      ids.clear()
      bodies.clear()
    },
  }
}
