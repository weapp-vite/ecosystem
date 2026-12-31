import type { RotatingBody3D } from '@wevu/pixijs/physics'
import { createJointWorld3D } from '@wevu/pixijs/physics'

export const pivot = [0, 1.67, 0] as const
export const reach = 2.48
export const hammerRadius = 0.31
export const floor = -1.58
export const side = 0.51
export const maxPull = 1.94
export const docks = [
  { name: '前哨', columns: [3], start: 0.92 },
  { name: '双栈', columns: [2, 4], start: 0.73 },
  { name: '堡垒', columns: [2, 3, 4], start: 0.65 },
]

export function createHarbor() {
  const world = createJointWorld3D({ gravity: [0, -10, 0], step: 1 / 120, maxSteps: 6, sleep: { delay: 0.2 } })
  const crates: RotatingBody3D[] = []
  const position: [number, number, number] = [0, 0, 0]
  let ball: RotatingBody3D
  let elapsed = 0
  let goal = 0
  const game = {
    level: 0,
    phase: 'aim' as 'aim' | 'swing' | 'clear' | 'miss',
    crates,
    pull: 0,
    get target() {
      return crates[crates.length - 1]!
    },
    get hammer() {
      return ball
    },
    aim(pull: number) {
      if (game.phase !== 'aim') {
        return
      }
      game.pull = Math.max(0, Math.min(maxPull, pull))
      position[0] = -game.pull
      position[1] = pivot[1] - Math.sqrt(reach * reach - game.pull * game.pull)
      world.move(ball, position)
    },
    release() {
      if (game.phase === 'aim') {
        game.phase = 'swing'
      }
    },
    advance(dt: number) {
      if (game.phase !== 'swing') {
        return
      }
      const seconds = Math.min(dt, 0.05)
      world.advance(seconds)
      elapsed += world.stats.steps
      if (game.target.position[1] <= goal) {
        game.phase = 'clear'
      }
      else if (elapsed >= 480) {
        game.phase = 'miss'
      }
    },
    reset(next?: number) {
      const level = next ?? game.level
      const dock = docks[level]!
      game.level = level
      game.phase = 'aim'
      elapsed = 0
      world.clear()
      crates.length = 0
      world.add({ halfSize: [1.05, 0.15, 0.69], position: [1, floor - 0.15, 0], mass: 0 })
      const h = side / 2
      for (let i = 0; i < dock.columns.length; i++) {
        for (let j = 0; j < dock.columns[i]!; j++) {
          crates.push(world.add({ halfSize: [h, h, h], position: [dock.start + i * (side + 0.032), floor + (j + 0.5) * side, 0], friction: 0.48, restitution: 0.08 }))
        }
      }
      // 只在建场时让货箱自然沉降，蓄力和暂停阶段不推进世界。
      for (let i = 0; i < 6; i++) {
        world.advance(0.05)
      }
      goal = game.target.position[1] - side
      const pin = world.add({ position: pivot, radius: 0.06, mass: 0 })
      ball = world.add({ position: [0, pivot[1] - reach, 0], radius: hammerRadius, mass: 5, restitution: 0.35, friction: 0.2 })
      world.addJoint(pin, ball, { type: 'distance', length: reach })
      game.aim(1.05)
    },
  }
  game.reset()
  return game
}
