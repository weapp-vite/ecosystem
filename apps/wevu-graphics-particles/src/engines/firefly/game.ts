import { createFixedStep } from '@wevu/pixijs/game'

export const width = 340
export const height = 460
const hz = 60
const duration = 60 * hz
const enemyLimit = 72
const shotLimit = 16
const dropLimit = 24
const sparkLimit = 96
export const capacity = 1 + enemyLimit + shotLimit + dropLimit + sparkLimit

const hero = 1
const foe = 2
const bolt = 4
const gem = 8
const categories = [hero, foe, foe, foe, bolt, gem, 0, 0]
const masks = [foe | gem, hero | bolt, hero | bolt, hero | bolt, foe, hero, 0, 0]
export const radii = [11, 9, 7, 14, 3, 5, 2, 2]
const speeds = [0, 43, 67, 32]
const cell = 32
const columns = Math.ceil(width / cell)
const rows = Math.ceil(height / cell)

type Phase = 'ready' | 'playing' | 'lost' | 'won'
interface Sprite {
  x: number
  y: number
  kind: number
  angle: number
  alpha: number
  vx: number
  vy: number
  life: number
  next: Sprite | undefined
}

function sprite(): Sprite {
  return { x: 0, y: 0, kind: 0, angle: 0, alpha: 1, vx: 0, vy: 0, life: 1, next: undefined }
}

// 活跃区保持紧凑，回收时用末项补位；遍历网格期间只标记死亡，不复用节点。
function pool(limit: number) {
  const free = Array.from({ length: limit }, sprite)
  const active: Sprite[] = []
  function add(kind: number, x: number, y: number, life: number, angle = 0, speed = 0) {
    const item = free.pop()
    if (!item) {
      return
    }
    item.kind = kind
    item.x = x
    item.y = y
    item.life = life
    item.angle = angle
    item.alpha = 1
    item.vx = Math.sin(angle) * speed
    item.vy = -Math.cos(angle) * speed
    active.push(item)
  }
  function remove(i: number) {
    const item = active[i]!
    const last = active.pop()!
    if (i < active.length) {
      active[i] = last
    }
    item.next = undefined
    free.push(item)
  }
  function clear() {
    while (active.length) {
      remove(active.length - 1)
    }
  }
  return { active, add, remove, clear }
}

function distanceSquared(a: Sprite, b: Sprite) {
  return (a.x - b.x) ** 2 + (a.y - b.y) ** 2
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value))
}

export function createNight(seed = Date.now()) {
  const player = sprite()
  const enemies = pool(enemyLimit)
  const shots = pool(shotLimit)
  const drops = pool(dropLimit)
  const sparks = pool(sparkLimit)
  const grid: (Sprite | undefined)[] = Array.from({ length: rows * columns })
  let randomState = seed
  let ticks = 0
  let spawnAt = 0
  let fireAt = 0
  let safeUntil = 0
  let targetX = 0
  let targetY = 0
  let disposed = false
  let clock: ReturnType<typeof createFixedStep>
  const game = {
    phase: 'ready' as Phase,
    tracking: false,
    score: 0,
    kills: 0,
    hp: 5,
    power: 1,
    get remaining() { return (duration - ticks) / hz },
    get wave() { return Math.min(3, 1 + Math.floor(ticks / (20 * hz))) },
    get invulnerable() { return Math.max(0, safeUntil - ticks) / hz },
    player,
    enemies: enemies.active,
    shots: shots.active,
    drops: drops.active,
    sparks: sparks.active,
  }

  function random() {
    randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0
    return randomState / 4294967296
  }

  function stop() {
    game.tracking = false
    player.vx = player.vy = 0
  }

  function clear() {
    stop()
    clock.reset()
    grid.fill(undefined)
    enemies.clear()
    shots.clear()
    drops.clear()
    sparks.clear()
  }

  function enemy(kind: number, x: number, y: number) {
    enemies.add(kind, x, y, kind === 3 ? 4 : kind === 1 ? 2 : 1, Math.atan2(player.x - x, y - player.y))
  }

  function stage() {
    player.x = width / 2
    player.y = height / 2
    player.angle = player.vx = player.vy = 0
    enemy(1, 72, 114)
    enemy(2, 265, 153)
    enemy(3, 245, 361)
    enemy(1, 55, 307)
    enemy(2, 202, 65)
    drops.add(5, 106, 204, 9 * hz)
    drops.add(5, 200, 302, 9 * hz)
  }

  function start() {
    if (disposed || game.phase === 'playing') {
      return
    }
    clear()
    randomState = seed
    ticks = safeUntil = 0
    spawnAt = 36
    fireAt = 1
    game.phase = 'playing'
    game.score = game.kills = 0
    game.hp = 5
    game.power = 1
    stage()
  }

  function spawn() {
    const side = Math.floor(random() * 4)
    let x = side < 2 ? side * (width + 28) - 14 : random() * width
    let y = side < 2 ? random() * height : (side - 2) * (height + 28) - 14
    // 玩家沿边移动时，避免在脚下突然刷怪。
    if ((x - player.x) ** 2 + (y - player.y) ** 2 < 95 ** 2) {
      x = width - x
      y = height - y
    }
    const roll = random()
    enemy(roll < 0.09 * game.wave ? 3 : roll < 0.45 ? 2 : 1, x, y)
    spawnAt += game.wave === 1 ? 34 : game.wave === 2 ? 23 : 16
  }

  function burst(source: Sprite, kind: number, count: number) {
    for (let i = 0; i < count; i++) {
      sparks.add(kind, source.x, source.y, 20, i * Math.PI * 2 / count + ticks, 40 + i * 6)
    }
  }

  function index(item: Sprite) {
    const col = clamp(Math.floor(item.x / cell), 0, columns - 1)
    const row = clamp(Math.floor(item.y / cell), 0, rows - 1)
    const key = row * columns + col
    item.next = grid[key]
    grid[key] = item
  }

  function hit(shot: Sprite, target: Sprite) {
    shot.life = 0
    target.life--
    burst(shot, 7, target.life ? 3 : 8)
    if (!target.life) {
      game.kills++
      game.score += target.kind === 3 ? 40 : target.kind === 1 ? 20 : 10
      if (game.kills % 4 === 0) {
        drops.add(5, clamp(target.x, 16, width - 16), clamp(target.y, 16, height - 16), 9 * hz)
      }
    }
  }

  function touch(target: Sprite) {
    if (target.kind === 5) {
      target.life = 0
      game.score += 25
      if (game.hp < 5) {
        game.hp++
      }
      else {
        game.power = Math.min(4, game.power + 1)
      }
      burst(player, 7, 10)
    }
    else if (ticks >= safeUntil) {
      target.life = 0
      safeUntil = ticks + 90
      game.hp--
      burst(player, 6, 14)
    }
  }

  // 最大接触距离为 25，小于格长；中心只入一格，查询相邻九格无需去重。
  function collide(source: Sprite) {
    const col = Math.floor(source.x / cell)
    const row = Math.floor(source.y / cell)
    for (let y = Math.max(0, row - 1); y <= Math.min(rows - 1, row + 1); y++) {
      for (let x = Math.max(0, col - 1); x <= Math.min(columns - 1, col + 1); x++) {
        for (let target = grid[y * columns + x]; target; target = target.next) {
          if (!target.life || !(masks[source.kind]! & categories[target.kind]!) || !(masks[target.kind]! & categories[source.kind]!)) {
            continue
          }
          if (distanceSquared(source, target) > (radii[source.kind]! + radii[target.kind]!) ** 2) {
            continue
          }
          if (source.kind === 4) {
            hit(source, target)
            return
          }
          touch(target)
          if (!game.hp) {
            return
          }
        }
      }
    }
  }

  function pursue(dt: number) {
    let nearest: Sprite | undefined
    let best = Infinity
    for (const item of game.enemies) {
      const dx = player.x - item.x
      const dy = player.y - item.y
      const fraction = Math.min(1, (speeds[item.kind]! + (game.wave - 1) * 9) * dt / Math.max(1, Math.hypot(dx, dy)))
      item.x += dx * fraction
      item.y += dy * fraction
      item.angle = Math.atan2(dx, -dy)
      index(item)
      if (ticks >= fireAt) {
        const distance = distanceSquared(player, item)
        if (distance < best) {
          best = distance
          nearest = item
        }
      }
    }
    if (nearest) {
      player.angle = Math.atan2(nearest.x - player.x, player.y - nearest.y)
      shots.add(4, player.x, player.y, 2 * hz, player.angle, 380)
      fireAt = ticks + 21 - game.power * 3
    }
  }

  function update(dt: number) {
    ticks++
    if (game.tracking) {
      // 每个物理步从角色当前位置重新指向触点，最后一步只走剩余距离。
      const dx = targetX - player.x
      const dy = targetY - player.y
      const distance = Math.hypot(dx, dy)
      if (distance <= 165 * dt) {
        player.x = targetX
        player.y = targetY
        player.vx = player.vy = 0
      }
      else {
        player.vx = dx * 165 / distance
        player.vy = dy * 165 / distance
        player.x += player.vx * dt
        player.y += player.vy * dt
      }
    }
    if (ticks >= spawnAt) {
      spawn()
    }
    grid.fill(undefined)
    pursue(dt)
    for (const drop of game.drops) {
      // 进入拾取范围后向玩家吸附，避免小屏上必须精确压住晶石。
      if (distanceSquared(drop, player) < 36 ** 2) {
        drop.x += (player.x - drop.x) * 0.25
        drop.y += (player.y - drop.y) * 0.25
      }
      drop.life--
      drop.angle += dt * 1.6
      drop.alpha = Math.min(1, drop.life / hz)
      index(drop)
    }
    for (let i = game.shots.length - 1; i >= 0; i--) {
      const shot = game.shots[i]!
      shot.x += shot.vx * dt
      shot.y += shot.vy * dt
      shot.life--
      collide(shot)
      if (!shot.life || shot.x < 0 || shot.x > width || shot.y < 0 || shot.y > height) {
        shots.remove(i)
      }
    }
    collide(player)
    for (let i = game.enemies.length - 1; i >= 0; i--) {
      if (!game.enemies[i]!.life) {
        enemies.remove(i)
      }
    }
    for (let i = game.drops.length - 1; i >= 0; i--) {
      if (!game.drops[i]!.life) {
        drops.remove(i)
      }
    }
    for (let i = game.sparks.length - 1; i >= 0; i--) {
      const spark = game.sparks[i]!
      spark.x += spark.vx * dt
      spark.y += spark.vy * dt
      spark.alpha = --spark.life / 20
      if (!spark.life) {
        sparks.remove(i)
      }
    }
    if (!game.hp || ticks === duration) {
      stop()
      game.phase = game.hp ? 'won' : 'lost'
      clock.reset()
    }
  }

  clock = createFixedStep(update, { step: 1 / hz, maxSteps: 5 })
  stage()
  return Object.assign(game, {
    start,
    stop,
    moveTo(x: number, y: number) {
      if (!disposed && game.phase === 'playing' && Number.isFinite(x) && Number.isFinite(y)) {
        targetX = clamp(x, 14, width - 14)
        targetY = clamp(y, 14, height - 14)
        game.tracking = true
      }
    },
    advance(seconds: number) {
      if (!disposed && game.phase === 'playing') {
        clock.advance(seconds)
      }
    },
    dispose() {
      disposed = true
      clear()
    },
  })
}
