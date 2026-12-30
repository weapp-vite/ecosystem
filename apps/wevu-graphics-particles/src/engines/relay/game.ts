import type { RigidBody2D } from '@wevu/pixijs/physics'
import type { WasmWorldOptions } from '@wevu/pixijs/physics-wasm'
import { createFixedStep } from '@wevu/pixijs/game'
import { createWasmRigidWorld2D } from '@wevu/pixijs/physics-wasm'

const step = 1 / 120
const stages = [
  ['.11111.', '1111111', '11.1.11', '.11111.', '..111..'],
  ['1..2..1', '11.1.11', '.21112.', '..111..', '.11.11.', '11...11'],
  ['..121..', '.21.12.', '11...11', '2..2..2', '11...11', '.21.12.', '..111..'],
]

type Phase = 'ready' | 'playing' | 'lost' | 'clear' | 'won'

interface Brick {
  x: number
  y: number
  hp: number
  color: number
  body: RigidBody2D
}

interface Effect {
  x: number
  y: number
  age: number
  color: number
  points: number
}

/** 星轨弹珠：三个星阵共用生命和积分，过关后由玩家再次发球。 */
export async function createRelay(load: WasmWorldOptions['load']) {
  const bricks: Brick[] = []
  const byBody = new Map<RigidBody2D, Brick>()
  const hits = new Set<Brick>()
  const effects: Effect[] = []
  const pool: Effect[] = []
  let ball: RigidBody2D
  let paddle: RigidBody2D
  let touched = false
  let bounced = false
  let target = 170
  let phase: Phase = 'ready'
  let level = 1
  let score = 0
  let lives = 3
  let combo = 0
  let disposed = false

  const world = await createWasmRigidWorld2D({
    load,
    step,
    solver: 'classic',
    gravityY: 0,
    bounceThreshold: 0,
    cellSize: 40,
    onContact(event, a, b) {
      if (event !== 'begin' || (a !== ball && b !== ball)) {
        return
      }
      const other = a === ball ? b : a
      if (other === paddle) {
        touched = true
        return
      }
      bounced = true
      const brick = byBody.get(other)
      if (brick) {
        hits.add(brick)
      }
    },
  })

  function serve() {
    phase = 'ready'
    combo = 0
    world.move(ball, paddle.x, 539)
    world.setVelocity(ball, 0, 0)
  }

  function move(x: number) {
    if (disposed || !Number.isFinite(x) || (phase !== 'ready' && phase !== 'playing')) {
      return
    }
    target = Math.max(50, Math.min(290, x))
    if (phase === 'ready') {
      world.move(paddle, target, 554)
      world.move(ball, target, 539)
    }
  }

  // 保持球速并限制两轴的最小分量，避免在平行墙面间无限往返。
  function direct(horizontal: number, down: boolean) {
    const fraction = Math.max(0.18, Math.min(0.92, Math.abs(horizontal)))
    const speed = 300 + level * 40
    const vx = speed * fraction
    const vy = speed * Math.sqrt(1 - fraction * fraction)
    world.setVelocity(ball, horizontal < 0 ? -vx : vx, down ? vy : -vy)
  }

  // 接触回调期间不能改动刚体表；接缝处每个刚体在同一步最多扣一次血。
  function resolveHits() {
    for (const brick of hits) {
      combo++
      const points = 10 * combo
      score += points
      const { x, y, color, body } = brick
      const effect = pool.pop() ?? { x, y, color, points, age: 0 }
      effect.x = x
      effect.y = y
      effect.color = color
      effect.points = points
      effect.age = 0
      effects.push(effect)
      if (--brick.hp === 0) {
        byBody.delete(body)
        world.remove(body)
        bricks.splice(bricks.indexOf(brick), 1)
      }
    }
    hits.clear()
    if (!bricks.length) {
      phase = level === stages.length ? 'won' : 'clear'
      world.setVelocity(ball, 0, 0)
    }
  }

  const clock = createFixedStep((seconds) => {
    for (let i = effects.length - 1; i >= 0; i--) {
      const effect = effects[i]!
      effect.age += seconds
      if (effect.age >= 0.55) {
        pool.push(effect)
        const tail = effects.pop()!
        if (i < effects.length) {
          effects[i] = tail
        }
      }
    }
    if (phase !== 'playing') {
      return
    }
    if (target !== paddle.x) {
      const limit = 960 * seconds
      world.move(paddle, paddle.x + Math.max(-limit, Math.min(limit, target - paddle.x)), 554)
    }
    const descending = ball.vy > 0 && ball.y < 547
    touched = bounced = false
    world.advance(seconds)
    if (touched && descending && ball.y <= 547) {
      const offset = (ball.x - paddle.x) / 40
      world.move(ball, ball.x, 539.5)
      direct(offset === 0 ? Math.sign(ball.vx) * 0.18 : offset * 0.9, false)
      combo = 0
    }
    else if (bounced) {
      const length = Math.hypot(ball.vx, ball.vy)
      direct(length ? ball.vx / length : 0, ball.vy > 0)
    }
    if (hits.size) {
      resolveHits()
    }
    if (ball.y >= 647) {
      lives--
      target = paddle.x
      serve()
      if (!lives) {
        phase = 'lost'
      }
    }
  }, { step, maxSteps: 240 })

  function clear() {
    clock.reset()
    world.clear()
    byBody.clear()
    hits.clear()
    bricks.length = 0
    while (effects.length) {
      pool.push(effects.pop()!)
    }
  }

  function box(x: number, y: number, width: number, height: number, sensor = false) {
    return world.add({ shape: 'box', x, y, width, height, sensor, mass: 0, restitution: 1, friction: 0 })
  }

  function startStage() {
    clear()
    target = 170
    box(0, 360, 20, 600)
    box(340, 360, 20, 600)
    box(170, 74, 320, 20)
    // 单向感应拍：拖动时侧边和底面不向球施加冲量。
    paddle = box(target, 554, 80, 14, true)
    ball = world.add({ shape: 'circle', x: target, y: 539, radius: 7, bullet: true, restitution: 1, friction: 0 })
    const rows = stages[level - 1]!
    for (let r = 0; r < rows.length; r++) {
      const row = rows[r]!
      for (let c = 0; c < row.length; c++) {
        if (row[c] === '.') {
          continue
        }
        const x = 38 + 44 * c
        const y = 125 + 24 * r
        const body = box(x, y, 40, 18)
        const brick = { x, y, body, hp: Number(row[c]), color: (r + level - 1) % 5 }
        bricks.push(brick)
        byBody.set(body, brick)
      }
    }
    serve()
  }

  function reset() {
    if (!disposed) {
      level = 1
      score = 0
      lives = 3
      startStage()
    }
  }

  function launch() {
    if (disposed) {
      return
    }
    if (phase === 'clear') {
      level++
      startStage()
    }
    else if (phase === 'won' || phase === 'lost') {
      reset()
    }
    else if (phase === 'ready') {
      phase = 'playing'
      direct(paddle.x > 170 ? -0.34 : 0.34, false)
    }
  }

  reset()
  return {
    get backend() { return world.backend },
    get phase(): Phase { return phase },
    get score() { return score },
    get lives() { return lives },
    get level() { return level },
    get combo() { return combo },
    get ball() { return ball },
    get paddleX() { return paddle.x },
    bricks,
    effects,
    move,
    launch,
    reset,
    advance(seconds: number) {
      if (!disposed && (phase === 'playing' || effects.length)) {
        clock.advance(seconds)
      }
    },
    dispose() {
      if (!disposed) {
        disposed = true
        clear()
        pool.length = 0
      }
    },
  }
}
