import type { NetPlayer, NetRules, NetSnapshot } from '@wevu/pixijs/net'

export const width = 360
export const height = 252
export const target = 7
export const cooldownTicks = 16
export const fleet = ['青曜', '珊瑚', '琥珀', '紫电']
export const colors = ['#55f4da', '#ff758a', '#ffce70', '#bd9bff']
const docks = [
  [66, 126],
  [294, 126],
  [180, 50],
  [180, 202],
] as const

export interface Point {
  x: number
  y: number
}
export interface Command extends Point {
  shot: Point | null
}
export interface Pilot extends Point {
  slot: number
  score: number
  cooldown: number
  shield: number
  pulse: Point | null
  hit: boolean
  intermission: number
}
export type Fleet = NetSnapshot<Pilot>

function coord(x: unknown, limit: number): x is number {
  return typeof x === 'number' && x >= 0 && x <= limit
}
function point(value: unknown): value is Point {
  const p = value as Point
  return coord(p?.x, width) && coord(p.y, height)
}
function counter(n: number, limit: number) {
  return Number.isInteger(n) && n >= 0 && n <= limit
}
function spawn(slot: number): Pilot {
  const [x, y] = docks[slot]!
  return { slot, x, y, score: 0, cooldown: 0, shield: 0, pulse: null, hit: false, intermission: 0 }
}
function move(s: Pilot, aim: Point): Pilot {
  const x = Math.max(16, Math.min(width - 16, aim.x)) - s.x
  const y = Math.max(16, Math.min(height - 16, aim.y)) - s.y
  const scale = 5 / Math.max(5, Math.hypot(x, y))
  return { ...s, x: s.x + x * scale, y: s.y + y * scale }
}

/** 自动锁定当前画面中距离最近的对手，报文只带瞄点，不允许客户端指定命中对象。 */
export function lockOn(frame: Fleet, self: number): Point | null {
  const pilot = frame.players.find(p => p.id === self)
  if (!pilot?.online) {
    return null
  }
  let closest = Infinity
  let best: Point | null = null
  for (const p of frame.players) {
    if (p.id === self || !p.online) {
      continue
    }
    const d = Math.hypot(p.state.x - pilot.state.x, p.state.y - pilot.state.y)
    if (d < closest) {
      closest = d
      best = { x: p.state.x, y: p.state.y }
    }
  }
  return best
}

/** 回看命中时只接受当时与现在都在场的 id。实时护盾优先，不能通过回看来重复计分。 */
function hitTest(players: readonly NetPlayer<Pilot>[], self: number, aim: Point) {
  let nearest = 17
  let id: number | undefined
  for (const p of players) {
    if (!p.online || p.id === self || p.state.intermission) {
      continue
    }
    const distance = Math.hypot(aim.x - p.state.x, aim.y - p.state.y)
    if (distance < nearest) {
      id = p.id
      nearest = distance
    }
  }
  return id
}
export const match: NetRules<Command, Pilot> = {
  spawn(_id, players) {
    const state = spawn(docks.findIndex((_, slot) => !players.some(p => p.state.slot === slot)))
    state.intermission = players[0]?.state.intermission ?? 0
    return state
  },
  parseInput(raw) {
    const v = raw as Command
    if (!point(v) || !(v.shot === null || point(v.shot))) {
      return
    }
    return { x: v.x, y: v.y, shot: v.shot && { x: v.shot.x, y: v.shot.y } }
  },
  parseState(raw) {
    const s = raw as Pilot
    if (
      point(s)
      && counter(s.slot, 3)
      && counter(s.score, target)
      && counter(s.cooldown, cooldownTicks)
      && counter(s.shield, 10)
      && typeof s.hit === 'boolean'
      && counter(s.intermission, 60)
      && (s.pulse === null || point(s.pulse))
    ) {
      return s
    }
  },
  predict(s, input) {
    return s.intermission ? s : move(s, input)
  },
  interpolate(a, b, t) {
    if (a.intermission && !b.intermission) {
      return a
    }
    return { ...a, x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
  },
  advance(_tick, turns) {
    const rest = turns[0]?.player.state.intermission ?? 0
    if (rest) {
      return turns.map(({ player: { state: s } }) => (rest === 1 ? spawn(s.slot) : { ...s, intermission: rest - 1 }))
    }
    const next = turns.map(({ player, input }) => {
      const s = player.state
      const updated = player.online && input ? move(s, input) : { ...s }
      updated.shield = Math.max(0, s.shield - 1)
      updated.cooldown = Math.max(0, s.cooldown - 1)
      if (updated.cooldown <= cooldownTicks - 4) {
        updated.pulse = null
        updated.hit = false
      }
      return updated
    })
    for (const [i, { player, input, seen }] of turns.entries()) {
      const aim = input?.shot
      const shooter = next[i]!
      if (!player.online || !aim || shooter.cooldown) {
        continue
      }
      shooter.cooldown = cooldownTicks
      shooter.pulse = aim
      const victim = hitTest(seen.players, player.id, aim)
      const k = turns.findIndex(t => t.player.id === victim && t.player.online)
      if (k >= 0 && !next[k]!.shield) {
        shooter.score++
        shooter.hit = true
        next[k]!.shield = 10
      }
    }
    if (next.some(s => s.score >= target)) {
      for (const s of next) {
        s.intermission = 60
      }
    }
    return next
  },
}
