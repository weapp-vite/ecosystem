import type { SphereHit3D } from '@wevu/pixijs/3d'
import { resolveSphere3D, sweepSphere3D } from '@wevu/pixijs/3d'
import { createRotatingWorld3D } from '@wevu/pixijs/physics'

export const total = 24
export const radius = 0.62
export const spacing = 6
export const shardSize = 0.125
export const shardScale = [1, 0.72, 0.86] as const

export function createFlight() {
  const offset: [number, number, number] = [0, 0, 0]
  const motion: [number, number, number] = [0, 0, 0]
  const fixed: [number, number, number] = [0, 0, 0]
  const hit: SphereHit3D = { time: 0, normal: [0, 0, 0] }
  const debris = createRotatingWorld3D({ gravity: [0, -6, 0], step: 1 / 120, maxSteps: 6 })
  const shards = Array.from({ length: 8 }, (_, i) => {
    const h = shardSize / 2
    const body = debris.add({ position: [0, 0, 0], halfSize: [h, h * shardScale[1], h * shardScale[2]], restitution: 0.8 })
    const x = i & 1 ? 1 : -1
    const y = i & 2 ? 1 : -1
    const z = i & 4 ? 1 : -1
    return { body, x, y, z, velocity: [-x * 1.35, 1 + y * 0.8, z * 0.72] as const, kick: [0, y * 0.21, z * 0.32] as const }
  })
  function burst(x: number, y: number, z: number) {
    debris.resetClock()
    for (const piece of shards) {
      offset[0] = x + piece.x * 0.064
      offset[1] = y + piece.y * 0.064
      offset[2] = z + piece.z * 0.064
      debris.move(piece.body, offset)
      debris.setRotation(piece.body, fixed)
      debris.setAngularVelocity(piece.body, fixed)
      // 碎片先沿撞击轴挤压，由盒体求解器反弹分开。
      debris.setVelocity(piece.body, piece.velocity)
      // 偏心冲量同时产生平动与自旋；只用真实姿态绘制，不另加视觉旋转。
      offset[0] += piece.x * 0.054
      offset[1] -= piece.y * 0.032
      debris.impulse(piece.body, piece.kick, offset)
    }
  }
  let previousX = 0
  let previousY = -0.9
  const game = {
    shards,
    debrisTime: 0,
    struck: false,
    x: 0,
    y: -0.9,
    distance: 0,
    passed: 0,
    shields: 3,
    score: 0,
    streak: 0,
    phase: 'ready' as 'ready' | 'flying' | 'lost' | 'won',
    gates: Array.from({ length: total }, (_, i) => ({
      x: i ? Math.sin(i * 2.34) * 1.08 : 0,
      y: i ? Math.sin(i * 1.37) * 1.48 : -0.9,
      rock: i && Math.sin(i * 2.34) > 0 ? -0.95 : 0.95,
      z: -(i + 1) * spacing,
    })),
    start() {
      game.x = game.distance = game.passed = game.score = game.streak = 0
      game.debrisTime = 0
      previousX = 0
      previousY = game.y = -0.9
      game.struck = false
      game.shields = 3
      game.phase = 'flying'
    },
    steer(x: number, y: number) {
      if (game.phase !== 'flying') {
        return
      }
      game.x = Math.max(-1.52, Math.min(1.52, x))
      game.y = Math.max(-2.45, Math.min(2.45, y))
    },
    advance(dt: number) {
      if (game.phase !== 'flying') {
        return
      }
      if (game.debrisTime > 0) {
        game.debrisTime = Math.max(0, game.debrisTime - dt)
        debris.advance(dt)
      }
      const start = game.distance
      const travel = dt * (3.2 + game.passed * 0.105)
      const dx = game.x - previousX
      const dy = game.y - previousY
      game.distance += travel
      while (game.passed < total) {
        const gate = game.gates[game.passed]!
        const gap = -gate.z - start
        // 只扫描到当前航门所在平面。拖动跨过晶体时，终点在外也能检出。
        const fraction = travel > gap ? gap / travel : 1
        if (!game.struck && gap - travel <= 0.46) {
          offset[0] = previousX - gate.rock
          offset[1] = previousY - gate.y
          offset[2] = gap
          motion[0] = dx * fraction
          motion[1] = dy * fraction
          motion[2] = -travel * fraction
          if (sweepSphere3D(offset, motion, 0.46, hit)) {
            game.struck = true
            game.debrisTime = 0.65
            burst(gate.rock, gate.y, -gap + travel * fraction * hit.time)
            game.streak = 0
            game.shields = Math.max(0, game.shields - 2)
            resolveSphere3D(hit, motion, fixed, 1, 0, 0.35)
            // 飞船锁定在 XY 平面，只施加碰撞后剩余行程的横向分量。
            const remaining = 1 - hit.time
            game.steer(game.x + remaining * (motion[0] - dx * fraction), game.y + remaining * (motion[1] - dy * fraction))
            if (!game.shields) {
              game.phase = 'lost'
              return
            }
          }
        }
        if (game.distance < -gate.z) {
          break
        }
        game.passed++
        if (game.struck) {
          game.struck = false
          continue
        }
        const x = previousX + dx * fraction - gate.x
        const y = previousY + dy * fraction - gate.y
        if (x * x + y * y <= radius * radius) {
          game.score += 100 + Math.min(10, game.streak++) * 10
        }
        else {
          game.streak = 0
          if (--game.shields === 0) {
            game.phase = 'lost'
            return
          }
        }
      }
      previousX = game.x
      previousY = game.y
      if (game.passed === total) {
        game.phase = 'won'
      }
    },
  }
  return game
}
