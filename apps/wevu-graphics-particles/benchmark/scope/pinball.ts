import type { DebugContact, DebugNode } from '@wevu/pixijs/devtools'
import type { RigidBody2D, RigidBodyOptions } from '@wevu/pixijs/physics'
import type { RuntimeLease } from '@wevu/pixijs/studio'
import {
  createContactMonitor,
  createDebugClock,
  createResourceMonitor,
  createSceneInspector,
  inspectRigidBody,
} from '@wevu/pixijs/devtools'
import { createRigidWorld2D } from '@wevu/pixijs/physics'
import { createRuntimeCache } from '@wevu/pixijs/studio'
import { createEntityWorld } from '@wevu/pixijs/world'

interface Stars {
  pixels: Uint16Array
}
function starPool() {
  const empty = new Uint16Array(0)
  const cache = createRuntimeCache<Stars>({
    budgetBytes: 8192,
    dispose(stars) {
      stars.pixels = empty
    },
  })
  const scope = cache.scope()
  const monitor = createResourceMonitor()
  monitor.attach({
    id: 'stars',
    label: '星尘点阵',
    read: cache.stats,
    trim() {
      const before = cache.stats()
      cache.trim(before.pinnedBytes)
      cache.trim(before.budgetBytes)
    },
  })
  function acquire(count: number) {
    const lease = scope.acquire(`stars-${count}`, count * 3 * 2, () => {
      const pixels = new Uint16Array(count * 3)
      for (let i = 0; i < count; i++) {
        pixels[3 * i] = 8 + ((i * 181 + i * i * 3) % 344)
        pixels[3 * i + 1] = 9 + ((i * 53 + i * i * 5) % 184)
        pixels[3 * i + 2] = (i % 7) + 1
      }
      return { pixels }
    })
    if (!lease) {
      throw new Error('星尘资源超过预算')
    }
    return lease
  }
  let size = 96
  let current: RuntimeLease<Stars> = acquire(size)
  return {
    get dots() {
      return current.value.pixels
    },
    switch() {
      const next = size === 96 ? 768 : 96
      const changed = acquire(next)
      current.release()
      current = changed
      size = next
    },
    report() {
      const result = monitor.sample()
      return { ...result.rows[0]!, size, peak: result.peakBytes, idle: cache.stats().idle }
    },
    trim: () => monitor.collect('stars'),
    dispose() {
      current.release()
      monitor.clear()
      cache.dispose()
    },
  }
}
export interface Pin {
  id: string
  label: string
  body: RigidBody2D
  role: 'ball' | 'wall' | 'bumper' | 'rail'
  lit: boolean
}
export interface Board {
  pins: readonly Pin[]
  selected: string
  dots: Uint16Array
  velocity: boolean
  bounds: boolean
  contacts: readonly DebugContact[]
  aim: number
}
const dt = 1 / 60
const limits = { left: 22, right: 338, top: 20, bottom: 182 }
/** 所有视图共享同一组刚体句柄。场景只持有游戏状态，采样和暂停由调试时钟驱动。 */
export function createPinball(paint: (state: Board) => void, now = Date.now) {
  const world = createEntityWorld<{ pin: Pin }>()
  const pins: Pin[] = []
  const graph: DebugNode[] = [
    { id: 'dock', label: '星港' },
    { id: 'pilot', label: '发射区', parent: 'dock' },
    { id: 'targets', label: '能量环', parent: 'dock' },
    { id: 'rails', label: '导轨', parent: 'dock' },
    { id: 'walls', label: '边界', parent: 'dock' },
  ]
  const pool = starPool()
  let stopped: DebugContact | undefined
  let score = 0
  let shots = 0
  let aim = 0
  let bounds = true
  let velocity = true
  let tick = 0
  let candidates = 0
  let closed = false
  let clock: ReturnType<typeof createDebugClock>
  let ball: RigidBody2D
  const contacts = createContactMonitor({
    onBreak(event) {
      stopped = event
      clock.pause()
    },
  })
  const arena = createRigidWorld2D({
    step: dt,
    iterations: 4,
    onContact(phase, a, b) {
      contacts.onContact(phase, a, b)
      if (phase === 'begin') {
        const other = a === ball ? b : b === ball ? a : undefined
        if (other) {
          const tag = pins.find(p => p.body === other && p.role === 'bumper')
          if (tag && !tag.lit) {
            tag.lit = true
            score += 100
          }
        }
      }
    },
  })
  function add(parent: string, id: string, label: string, role: Pin['role'], options: RigidBodyOptions) {
    const body = arena.add({ ...options, restitution: 1, mass: role === 'ball' ? 1 : 0 })
    const pin: Pin = { id, label, body, role, lit: false }
    pins.push(pin)
    world.spawn(id, { pin })
    contacts.register(id, body)
    graph.push(
      inspectRigidBody(arena, body, {
        id,
        label,
        parent,
        editable: role !== 'wall',
        ...(role === 'ball'
          ? { bounds: { left: 17, right: 343, top: 17, bottom: 185 }, maxSpeed: 480 }
          : role !== 'wall'
            ? { bounds: limits }
            : {}),
      }),
    )
    return body
  }
  ball = add('pilot', 'orb', '弹珠', 'ball', { shape: 'circle', radius: 9, x: 180, y: 168 })
  for (const [i, x] of [74, 180, 286].entries()) {
    add('targets', `ring${i}`, ['珊瑚环', '太阳环', '翡翠环'][i]!, 'bumper', { shape: 'circle', radius: 21, x, y: i === 1 ? 62 : 88 })
  }
  add('rails', 'west', '西导轨', 'rail', { shape: 'box', width: 66, height: 10, x: 103, y: 144, angle: 0.38 })
  add('rails', 'east', '东导轨', 'rail', { shape: 'box', width: 66, height: 10, x: 257, y: 144, angle: -0.38 })
  for (const [i, [x, y, width, height]] of (
    [
      [180, 4, 360, 8],
      [180, 198, 360, 8],
      [4, 101, 8, 186],
      [356, 101, 8, 186],
    ] as const
  ).entries()) {
    add('walls', `edge${i}`, ['北壁', '南壁', '西壁', '东壁'][i]!, 'wall', { shape: 'box', x, y, width, height })
  }
  // 球绘制在静态道具上层，拾取也遵循相同次序。
  const ballNode = graph.splice(
    graph.findIndex(n => n.id === 'orb'),
    1,
  )[0]!
  graph.push(ballNode)
  const inspector = createSceneInspector(graph)
  inspector.select('orb')
  function name(id: string) {
    return world.get(id)?.components.pin?.label ?? graph.find(n => n.id === id)?.label ?? id
  }
  function draw() {
    if (!closed) {
      paint({
        pins,
        dots: pool.dots,
        selected: inspector.selected ?? '',
        velocity,
        bounds,
        contacts: bounds ? contacts.pairs() : [],
        aim,
      })
    }
  }
  world.addSystem((_, s) => {
    stopped = undefined
    contacts.beginStep(++tick)
    arena.advance(s)
    candidates = arena.stats.candidatePairs
    if (score === 300) {
      clock.pause()
    }
  })
  clock = createDebugClock({ update: seconds => world.update(seconds), draw, step: dt, now })
  function launch(direction: number) {
    if (![-1, 0, 1].includes(direction)) {
      throw new RangeError('无效的发射角度')
    }
    if (score === 300) {
      for (const pin of pins) {
        pin.lit = false
      }
      score = shots = 0
    }
    stopped = undefined
    aim = direction
    shots++
    arena.move(ball, 180, 168)
    arena.setVelocity(ball, 318 * aim, -240)
    clock.play()
    draw()
  }
  function namePair(pair: DebugContact) {
    return `#${pair.tick} ${name(pair.a)} × ${name(pair.b)}`
  }
  function report() {
    const selected = inspector.selected!
    const pin = world.get(selected)?.components.pin
    return {
      running: clock.running,
      tick: clock.tick,
      shots,
      score,
      aim,
      selected,
      title: name(selected),
      physical: !!pin,
      description: pin
        ? `${pin.body.shape === 'circle' ? `圆 r${pin.body.width / 2}` : `矩形 ${pin.body.width}×${pin.body.height}`} · ${pin.body.mass ? '动态' : '静态'}`
        : '场景分组',
      bounds,
      velocity,
      candidates,
      contacts: contacts.count,
      breakpoint: contacts.breakpoint ? name(contacts.breakpoint) : '',
      armed: contacts.breakpoint === selected,
      stopped: stopped ? namePair(stopped) : '',
      canUndo: inspector.canUndo,
      canRedo: inspector.canRedo,
    }
  }
  return {
    clock,
    inspector,
    draw,
    launch,
    report,
    highlight(x: number, y: number) {
      const chosen = inspector.pick(x, y)
      if (chosen) {
        draw()
      }
      return chosen
    },
    play() {
      if (score < 300) {
        stopped = undefined
        clock.play()
      }
    },
    toggleBounds() {
      bounds = !bounds
      draw()
    },
    toggleVelocity() {
      velocity = !velocity
      draw()
    },
    arm() {
      const id = inspector.selected
      contacts.breakOn(id === contacts.breakpoint ? undefined : id)
      stopped = undefined
    },
    disarm() {
      contacts.breakOn()
      stopped = undefined
    },
    log: () =>
      contacts
        .recent(5)
        .map(e => ({ label: namePair(e), phase: e.phase === 'end' ? '离开' : e.phase === 'begin' ? '接触' : '保持' })),
    resource: pool.report,
    switchStars() {
      pool.switch()
      draw()
    },
    collect: pool.trim,
    dispose() {
      if (!closed) {
        closed = true
        clock.dispose()
        inspector.dispose()
        pool.dispose()
        contacts.clear()
        world.dispose()
        arena.clear()
      }
    },
  }
}
