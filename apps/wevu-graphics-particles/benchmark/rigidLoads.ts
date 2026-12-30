import type { ContactPhase2D, RigidBody2D, RigidWorldOptions } from '@wevu/pixijs/physics'
import { createAdaptiveRigidWorld2D, createCachedRigidWorld2D, createGridRigidWorld2D, createProfiledRigidWorld2D } from '@wevu/pixijs/physics'

export const rigidTrials = [
  ...[100, 250, 500, 1000, 1500, 2000].map(count => ({ name: '旋转刚体', count })),
  { name: '分组与传感器', count: 500 },
  { name: '关节混合', count: 180 },
  { name: '休眠唤醒', count: 128 },
  { name: '高速CCD', count: 32 },
  { name: '射线查询', count: 500 },
]

export const cacheTrials = [
  ...[500, 1000, 1500, 2000].flatMap((count, i) => [
    { name: '旋转刚体', count, cached: i % 2 === 1 },
    { name: '旋转刚体', count, cached: i % 2 === 0 },
  ]),
  ...rigidTrials.filter(t => t.name !== '旋转刚体').map(t => ({ ...t, cached: true })),
]

export function rigidLoad({ name, count, cached }: typeof rigidTrials[number] & { cached?: boolean }, now: () => number) {
  const events = name === '分组与传感器'
  const joints = name === '关节混合'
  const sleeping = name === '休眠唤醒'
  const bullets = name === '高速CCD'
  const rays = name === '射线查询'
  const size = sleeping ? 10 : joints ? 8 : 6
  let triggers = 0
  let impacts = 0
  let escapes = 0
  function contact(phase: ContactPhase2D, a: RigidBody2D, b: RigidBody2D) {
    if (phase === 'begin') {
      if (a.sensor || b.sensor) {
        triggers++
      }
      else {
        impacts++
      }
    }
  }
  const options: RigidWorldOptions & { cellSize: number } = {
    cellSize: 9,
    gravityY: sleeping ? 360 : bullets ? 0 : 90,
    sleep: sleeping ? { delay: 0.35, speed: 1, angularSpeed: 0.05 } : false,
    ...(events || bullets ? { onContact: contact } : {}),
  }
  function makeWorld() {
    if (cached) {
      const world = createCachedRigidWorld2D(options)
      return { world, cache: world.cache }
    }
    if (cached === false) {
      return { world: createGridRigidWorld2D(options) }
    }
    if (name === '旋转刚体' && count >= 1000) {
      const world = createProfiledRigidWorld2D({ ...options, now })
      return { world, profile: world }
    }
    const world = createAdaptiveRigidWorld2D(options)
    return { world, strategy: world.strategy }
  }
  const { world, cache, profile, strategy } = makeWorld()
  for (const edge of [-10, 330]) {
    world.add({ shape: 'box', x: edge, y: 160, width: 20, height: 320, mass: 0 })
    world.add({ shape: 'box', x: 160, y: edge, width: 320, height: 20, mass: 0 })
  }
  if (events) {
    for (let i = 0; i < 4; i++) {
      world.add({ shape: 'box', x: 40 + 80 * i, y: 160, width: 8, height: 320, category: 4, mask: 2, mass: 0, sensor: true })
    }
  }
  if (sleeping) {
    for (let y = 38; y <= 318; y += 40) {
      world.add({ shape: 'box', x: 160, y, width: 320, height: 2, mass: 0 })
    }
  }
  if (bullets) {
    for (const x of [24, 296]) {
      world.add({ shape: 'box', x, y: 160, width: 2, height: 320, mass: 0 })
    }
  }
  const columns = Math.ceil(Math.sqrt(count))
  const gap = 320 / columns
  const bodies = Array.from({ length: count }, (_, i) => {
    if (bullets) {
      return world.add({ shape: 'circle', x: 48 + (i * 53 % 210), y: 5 + i * 10, radius: 3, bullet: true, vx: 3600, restitution: 1 })
    }
    if (sleeping) {
      return world.add({ shape: 'box', width: size, height: size, x: 10 + i % 16 * 20, y: 15 + Math.floor(i / 16) * 40 })
    }
    return world.add({
      ...(i % 2 ? { shape: 'box' as const, width: size, height: size } : { shape: 'circle' as const, radius: size / 2 }),
      x: (i % columns + 0.5) * gap,
      y: (Math.floor(i / columns) + 0.5) * gap,
      vx: Math.cos(i * 2.4) * 90,
      vy: Math.sin(i * 2.4) * 90,
      angularVelocity: i % 2 ? 1.8 : -1.8,
      restitution: 1,
      category: events && i % 2 ? 2 : 1,
      mask: events ? (i % 2 ? 7 : 3) : -1,
    })
  })
  if (joints) {
    for (let i = 0; i < count; i += 2) {
      const a = bodies[i]!
      const b = bodies[i + 1]!
      if (i % 6 === 0) {
        world.addJoint(a, b, { type: 'hinge', anchorA: { x: 6, y: 0 }, anchorB: { x: -6, y: 0 } })
      }
      else if (i % 6 === 2) {
        world.addJoint(a, b, { type: 'rope', length: 24 })
      }
      else {
        world.addJoint(a, b, { type: 'spring', length: 18, stiffness: 46, damping: 0.2 })
      }
    }
  }
  let steps = 0
  let hits = 0
  let sleepingCount = 0
  let wakeups = 0
  let rayCount = 0
  let nextWake = 180
  let extraMs = 0
  let engineMs = 0
  return {
    world,
    bodies,
    size,
    strategy: cached ? 'cache' : strategy?.() ?? 'grid',
    profile,
    get extraMs() { return extraMs },
    get engineMs() { return engineMs },
    advance(seconds: number) {
      const start = now()
      world.advance(seconds)
      const integrated = now()
      engineMs = integrated - start
      steps += world.stats.steps
      if (bullets) {
        for (const b of bodies) {
          if (b.x < 27.99 || b.x > 292.01) {
            escapes++
          }
        }
      }
      if (sleeping && steps >= nextWake) {
        for (const body of bodies) {
          if (body.sleeping) {
            wakeups++
          }
          world.impulse(body, 0, -108)
        }
        nextWake += 120
      }
      if (rays) {
        for (let i = 0; i < 32 * world.stats.steps; i++) {
          const y = 4 + (rayCount++ * 37 % 312)
          if (world.raycast(1, y, 319, 320 - y)) {
            hits++
          }
        }
      }
      if (sleeping) {
        sleepingCount = 0
        for (const b of bodies) {
          if (b.sleeping) {
            sleepingCount++
          }
        }
      }
      extraMs = rays || sleeping || bullets ? now() - integrated : 0
    },
    summary() {
      const details = cache && steps
        ? `缓存/步 ${[cache.builds, cache.reuses, cache.skipped, cache.manifolds, cache.repairs, cache.fallbacks].map(n => (n / steps).toFixed(2)).join('/')} `
        : ''
      if (events) {
        return `${details}触发 ${triggers}，撞击 ${impacts}`
      }
      if (joints) {
        return `${details}铰链、弹簧、绳索各 30`
      }
      if (sleeping) {
        return `${details}唤醒 ${wakeups}，结束休眠 ${sleepingCount}`
      }
      if (bullets) {
        return `${details}撞击 ${impacts}，越墙体帧 ${escapes}`
      }
      return rays ? `${details}命中 ${hits}/${rayCount}` : details.trim()
    },
  }
}
