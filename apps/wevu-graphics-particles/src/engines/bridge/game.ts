import type { Joint2D, RigidBody2D } from '@wevu/pixijs/physics'
import type { WasmWorldOptions } from '@wevu/pixijs/physics-wasm'
import { createFixedStep } from '@wevu/pixijs/game'
import { createWasmRigidWorld2D } from '@wevu/pixijs/physics-wasm'

const dt = 1 / 120
const half = 56
const deadline = 12 * 120
const levels = [
  { start: [0.12, 0.12], slack: [216, 216], mass: 1.2, speed: 137, stars: [308, 304, 308] },
  { start: [0.9, 0.05], slack: [205, 229], mass: 1.9, speed: 132, stars: [301, 289, 300] },
  { start: [0.08, 0.96], slack: [229, 203], mass: 2.6, speed: 134, stars: [310, 328, 312] },
]
type Phase = 'setup' | 'rolling' | 'failed' | 'clear' | 'won'
export type Bridge = Awaited<ReturnType<typeof createBridge>>

/** 桥板只与邮差碰撞；两岸铰链约束转轴，弹簧调整吊索张力，绳索限制最大下垂。 */
export async function createBridge(load: WasmWorldOptions['load']) {
  const world = await createWasmRigidWorld2D({ load, step: dt, cellSize: 32, iterations: 12, gravityY: 460, bounceThreshold: 22 })
  const decks: RigidBody2D[] = []
  const pulleys: RigidBody2D[] = []
  const cables: Joint2D[] = []
  const settings = [0, 0]
  const tips = [{ x: 0, y: 0 }, { x: 0, y: 0 }]
  const stars = [99, 170, 242].map(x => ({ x, y: 0, taken: false }))
  let ball: RigidBody2D
  let phase: Phase = 'setup'
  let stage = 0
  let score = 0
  let reason = ''
  let disposed = false
  let ticks = 0
  let landed = 0
  function positionTips() {
    for (let i = 0; i < 2; i++) {
      const deck = decks[i]!
      const arm = i ? -half : half
      tips[i]!.x = deck.x + Math.cos(deck.angle) * arm
      tips[i]!.y = deck.y + Math.sin(deck.angle) * arm
    }
  }
  function length(i: number) {
    return levels[stage]!.slack[i]! - settings[i]! * 100
  }
  function wind(i: number) {
    const previous = cables[i]
    if (previous) {
      world.removeJoint(previous)
    }
    cables[i] = world.addJoint(pulleys[i]!, decks[i]!, {
      type: 'spring',
      length: length(i),
      stiffness: 160,
      damping: 34,
      anchorB: { x: i ? -half : half, y: 0 },
    })
  }
  function adjust(i: number, fraction: number) {
    if (disposed || (phase !== 'setup' && phase !== 'rolling') || (i !== 0 && i !== 1) || !Number.isFinite(fraction)) {
      return
    }
    const value = Math.max(0, Math.min(1, fraction))
    if (settings[i] !== value) {
      settings[i] = value
      wind(i)
    }
  }
  function lift(i: number, y: number) {
    if (i === 0 || i === 1) {
      adjust(i, (levels[stage]!.slack[i]! + 171 - y) / 100)
    }
  }
  function finish(success: boolean, message: string) {
    reason = message
    if (success) {
      score += 100 + 30 * stars.filter(star => star.taken).length
      phase = stage === levels.length - 1 ? 'won' : 'clear'
    }
    else {
      phase = 'failed'
    }
  }
  const clock = createFixedStep((seconds) => {
    if (phase !== 'rolling' && phase !== 'setup') {
      return
    }
    world.advance(seconds)
    positionTips()
    if (phase !== 'rolling') {
      return
    }
    ticks++
    for (const star of stars) {
      if (!star.taken && (ball.x - star.x) ** 2 + (ball.y - star.y) ** 2 <= 19 ** 2) {
        star.taken = true
      }
    }
    if (ball.y >= 463 || ball.x < -11 || ball.x > 351) {
      finish(false, '掉进河里了，收紧吊索试试')
      return
    }
    landed = ball.x >= 296 && Math.abs(ball.y - 309) <= 2 && Math.abs(ball.vy) < 15 ? landed + 1 : 0
    if (landed >= 30) {
      finish(true, '邮件已送达')
    }
    else if (ticks >= deadline) {
      finish(false, '未能送达，试试调平桥面')
    }
  }, { step: dt, maxSteps: 8 })

  function clear() {
    clock.reset()
    world.clear()
    decks.length = pulleys.length = cables.length = 0
  }
  function setup() {
    clear()
    phase = 'setup'
    reason = ''
    ticks = landed = 0
    const level = levels[stage]!
    stars.forEach((star, i) => {
      star.taken = false
      star.y = level.stars[i]!
    })
    for (let i = 0; i < 2; i++) {
      const sign = i ? -1 : 1
      const x = i ? 284 : 56
      const bank = world.add({ shape: 'box', x: x - sign * 28, y: 400, width: 56, height: 160, mass: 0, mask: 2, friction: 0.55 })
      world.add({ shape: 'box', x: i ? 345 : -5, y: 260, width: 10, height: 120, mass: 0, mask: 2 })
      settings[i] = level.start[i]!
      const angle = sign * Math.asin((length(i) - 154) / (2 * half))
      const deck = world.add({ shape: 'box', x: x + sign * half * Math.cos(angle), y: 326 + sign * half * Math.sin(angle), angle, width: half * 2, height: 12, mass: 4, mask: 2, friction: 0.45 })
      decks.push(deck)
      pulleys.push(world.add({ shape: 'circle', x: i ? 190 : 150, y: 166, radius: 3, mass: 0, mask: 0 }))
      world.addJoint(bank, deck, { type: 'hinge', anchorA: { x: sign * 28, y: -74 }, anchorB: { x: -sign * half, y: 0 } })
      world.addJoint(pulleys[i]!, deck, { type: 'rope', length: 232, anchorB: { x: sign * half, y: 0 } })
      wind(i)
    }
    positionTips()
    ball = world.add({ shape: 'circle', x: 26, y: 309, radius: 11, category: 2, mask: 1, mass: level.mass, friction: 0.42, restitution: 0.04 })
  }
  function launch() {
    if (disposed || phase !== 'setup') {
      return
    }
    phase = 'rolling'
    const speed = levels[stage]!.speed
    world.setVelocity(ball, speed, 0)
    world.setAngularVelocity(ball, speed / 11)
  }
  function next() {
    if (disposed || phase === 'rolling' || phase === 'setup') {
      return
    }
    if (phase === 'clear') {
      stage++
    }
    else if (phase === 'won') {
      stage = score = 0
    }
    setup()
  }
  setup()
  return {
    backend: world.backend,
    get phase(): Phase { return phase },
    get score() { return score },
    get level() { return stage + 1 },
    get remaining() { return Math.ceil((deadline - ticks) * dt) },
    get reason() { return reason },
    get ball() { return ball },
    decks,
    tips,
    settings,
    stars,
    adjust,
    lift,
    launch,
    next,
    advance(seconds: number) {
      if (!disposed) {
        clock.advance(seconds)
      }
    },
    retry() {
      if (!disposed && (phase === 'setup' || phase === 'rolling')) {
        setup()
      }
    },
    dispose() {
      disposed = true
      clear()
    },
  }
}
