import type { RigidBody2D } from '@wevu/pixijs/physics'
import type { WasmWorldOptions } from '@wevu/pixijs/physics-wasm'
import { createFixedStep } from '@wevu/pixijs/game'
import { createWasmRigidWorld2D } from '@wevu/pixijs/physics-wasm'

export const radii = [13, 17, 21, 26, 32, 39, 47, 57, 69] as const
export const names = ['蓝莓', '樱桃', '橘子', '青柠', '桃子', '苹果', '梨', '甜瓜', '西瓜'] as const

const step = 1 / 60
const floor = 466
const spawnY = 42
const dangerY = 87
const dangerTicks = 120
const last = radii.length - 1

interface Fruit {
  level: number
  body: RigidBody2D
  graceUntil: number
}

interface Effect {
  x: number
  y: number
  level: number
  points: number
  age: number
}

function clampX(x: number, radius: number) {
  return Math.max(12 + radius, Math.min(328 - radius, x))
}

export async function createOrchard(load: WasmWorldOptions['load'], random = Math.random) {
  const fruits: Fruit[] = []
  const byBody = new Map<RigidBody2D, Fruit>()
  const pairs: Fruit[] = []
  const effects: Effect[] = []
  const pool: Effect[] = []
  const world = await createWasmRigidWorld2D({
    load,
    step,
    solver: 'classic',
    gravityY: 1150,
    iterations: 8,
    bounceThreshold: 80,
    sleep: true,
    onContact(phase, a, b) {
      if (phase === 'end') {
        return
      }
      const first = byBody.get(a)
      const second = byBody.get(b)
      if (first && second && first.level === second.level) {
        pairs.push(first, second)
      }
    },
  })
  let tick = 0
  let unlock = 0
  let danger = 0
  let score = 0
  let current = 1
  let next = 1
  let aim = 170
  let disposed = false

  function add(level: number, x: number, y: number, graceUntil = 0) {
    const radius = radii[level]!
    const body = world.add({
      shape: 'circle',
      radius,
      x,
      y,
      mass: radius * radius / 400,
      friction: 0.45,
      restitution: 0.12,
    })
    const fruit = { level, body, graceUntil }
    byBody.set(body, fruit)
    fruits.push(fruit)
  }

  function consume(fruit: Fruit) {
    byBody.delete(fruit.body)
    world.remove(fruit.body)
    const index = fruits.indexOf(fruit)
    const tail = fruits.pop()!
    if (index < fruits.length) {
      fruits[index] = tail
    }
  }

  // 同一步可能三果相碰，先配对的两颗只计一次，新果从下一步起参与连锁。
  function merge() {
    for (let i = 0; i < pairs.length; i += 2) {
      const a = pairs[i]!
      const b = pairs[i + 1]!
      if (!byBody.has(a.body) || !byBody.has(b.body)) {
        continue
      }
      const level = Math.min(last, a.level + 1)
      const radius = radii[level]!
      const x = clampX((a.body.x + b.body.x) / 2, radius)
      const y = Math.max(radius, Math.min(floor - radius, (a.body.y + b.body.y) / 2))
      consume(a)
      consume(b)
      // 两颗西瓜一起寄出，不再生成新果。
      if (a.level < last) {
        add(level, x, y)
      }
      const points = 10 * 2 ** a.level
      score += points
      const effect = pool.pop() ?? { x, y, level, points, age: 0 }
      effect.x = x
      effect.y = y
      effect.level = level
      effect.points = points
      effect.age = 0
      effects.push(effect)
    }
    pairs.length = 0
  }

  function ready() {
    if (disposed || danger === dangerTicks || tick < unlock) {
      return false
    }
    for (const { body, level } of fruits) {
      const distance = radii[current]! + radii[level]!
      if ((body.x - aim) ** 2 + (body.y - spawnY) ** 2 < distance ** 2) {
        return false
      }
    }
    return true
  }

  function move(x: number) {
    if (!disposed && danger < dangerTicks && Number.isFinite(x)) {
      aim = clampX(x, radii[current]!)
    }
  }

  function drop() {
    if (!ready()) {
      return false
    }
    add(current, aim, spawnY, tick + 36)
    unlock = tick + 24
    current = next
    next = Math.floor(random() * 4)
    move(aim)
    return true
  }

  function overflowing() {
    for (const fruit of fruits) {
      if (tick >= fruit.graceUntil && fruit.body.y - radii[fruit.level]! < dangerY) {
        return true
      }
    }
    return false
  }

  const clock = createFixedStep((seconds) => {
    for (let i = effects.length - 1; i >= 0; i--) {
      const effect = effects[i]!
      effect.age += seconds
      if (effect.age >= 0.65) {
        pool.push(effect)
        const tail = effects.pop()!
        if (i < effects.length) {
          effects[i] = tail
        }
      }
    }
    if (danger === dangerTicks) {
      return
    }
    tick++
    world.advance(seconds)
    merge()
    danger = overflowing() ? danger + 1 : 0
  }, { step, maxSteps: 180 })

  function clear() {
    clock.reset()
    world.clear()
    byBody.clear()
    fruits.length = pairs.length = effects.length = pool.length = 0
  }

  function reset() {
    if (disposed) {
      return
    }
    clear()
    tick = unlock = danger = score = 0
    current = next = 1
    aim = 170
    world.add({ shape: 'box', x: 170, y: floor + 12, width: 364, height: 24, mass: 0, friction: 0.65 })
    for (const x of [0, 340]) {
      world.add({ shape: 'box', x, y: 200, width: 24, height: 600, mass: 0, friction: 0.3 })
    }
    // 中间的樱桃对准初始落点，第一投就能体验合成。
    for (const [level, x] of [[2, 39], [4, 100], [1, 170], [3, 219], [5, 288]] as const) {
      add(level, x, floor - radii[level])
    }
  }

  reset()
  return {
    get backend() { return world.backend },
    get score() { return score },
    get current() { return current },
    get next() { return next },
    get aim() { return aim },
    get ready() { return ready() },
    get danger() { return danger / dangerTicks },
    get over() { return danger === dangerTicks },
    fruits,
    effects,
    move,
    drop,
    advance(seconds: number) {
      if (!disposed && (danger < dangerTicks || effects.length)) {
        clock.advance(seconds)
      }
    },
    reset,
    dispose() {
      if (!disposed) {
        disposed = true
        clear()
      }
    },
  }
}
