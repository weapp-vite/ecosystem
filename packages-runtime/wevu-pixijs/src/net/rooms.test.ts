import type { NetChannel, NetResponse, NetRules } from './wire'
import { expect, it } from 'vitest'
import { createNetRooms } from './rooms'
import { maxPending, maxRequest, maxResponse, maxSeats, rewindTicks } from './wire'

const rules: NetRules<number, number> = {
  spawn: () => 0,
  parseInput: value => typeof value === 'number' && Number.isSafeInteger(value) ? value : undefined,
  parseState: value => typeof value === 'number' ? value : undefined,
  advance: (_, turns) => turns.map(({ player, input }) => player.state + (input ?? 0)),
  predict: (state, input) => state + input,
  interpolate: (a, b, ratio) => a + (b - a) * ratio,
}

function setup(options: Partial<Parameters<typeof createNetRooms>[1]> = {}, game = rules) {
  let code = 100000
  let secret = 0
  const rooms = createNetRooms(game, {
    roomCode: () => String(++code),
    token: () => String(++secret).padStart(24, 't'),
    ...options,
  })
  function open() {
    const messages: NetResponse<number>[] = []
    let closes = 0
    const channel: NetChannel = {
      send: text => messages.push(JSON.parse(text)),
      close: () => closes++,
    }
    rooms.open(channel)
    function request(value: unknown) {
      rooms.receive(channel, JSON.stringify(value))
    }
    function last<T extends NetResponse<number>['type']>(type: T) {
      const message = messages.at(-1)
      expect(message?.type).toBe(type)
      return message as Extract<NetResponse<number>, { type: T }>
    }
    return {
      channel,
      messages,
      request,
      get closes() { return closes },
      welcome(value: unknown = { type: 'create' }) {
        request(value)
        return last('welcome')
      },
      input(seq: number, input: number, seen = 0) {
        request({ type: 'input', seq, seen, input })
      },
      snapshot: () => last('snapshot').snapshot,
    }
  }
  return { rooms, open }
}

it('isolates rooms, seats and credentials and starts each room at its own tick zero', () => {
  const { rooms, open } = setup({ seats: 2, maxRooms: 2 })
  const host = open()
  const first = host.welcome()
  rooms.tick()
  const second = open().welcome()
  expect(second.snapshot.tick).toBe(0)
  const guest = open()
  const joined = guest.welcome({ type: 'join', room: first.room })
  expect(joined.id).not.toBe(first.id)
  expect(joined.snapshot.tick).toBe(1)
  expect(JSON.stringify(joined)).not.toContain(first.token)
  for (const [request, code] of [
    [{ type: 'create' }, 'busy'],
    [{ type: 'join', room: '999999' }, 'missing'],
    [{ type: 'join', room: first.room }, 'full'],
    [{ type: 'resume', room: first.room, token: second.token }, 'expired'],
  ] as const) {
    const peer = open()
    peer.request(request)
    expect(peer.messages).toEqual([{ type: 'error', code }])
    expect(peer.closes).toBe(1)
  }
  host.input(1, 4)
  rooms.tick()
  expect(guest.snapshot()).toEqual({
    tick: 2,
    players: [{ id: first.id, state: 4, online: true, ack: 1 }, { id: joined.id, state: 0, online: true, ack: 0 }],
  })
  expect(host.messages.at(-1)).toEqual(guest.messages.at(-1))
  expect(rooms.roomCount).toBe(2)
})

it('takes over a half-open channel, discards unacknowledged inputs and ignores late packets and disconnects', () => {
  const { rooms, open } = setup({ seats: 1 })
  const old = open()
  const { id, room, token } = old.welcome()
  old.input(1, 7)
  old.input(2, 100)
  rooms.tick()
  const live = open()
  expect(live.welcome({ type: 'resume', room, token })).toEqual({
    type: 'welcome',
    id,
    room,
    token,
    snapshot: { tick: 1, players: [{ id, ack: 1, state: 7, online: true }] },
  })
  old.input(2, 999)
  old.request({ type: 'ping', sent: 1 })
  old.request({ type: 'leave' })
  rooms.disconnect(old.channel)
  live.request({ type: 'ping', sent: 14.25 })
  expect(live.messages.at(-1)).toEqual({ type: 'pong', sent: 14.25 })
  live.input(2, 3)
  rooms.tick()
  expect(live.snapshot().players).toEqual([{ id, ack: 2, state: 10, online: true }])
  expect(old.closes).toBe(1)
  expect(old.messages).toHaveLength(2)
})

it('consumes at most one consecutive command per player per tick and ignores both queued and acknowledged duplicates', () => {
  const { rooms, open } = setup()
  const a = open()
  const b = open()
  const { room } = a.welcome()
  b.welcome({ type: 'join', room })
  a.input(1, 2)
  a.input(1, 200)
  a.input(2, 3)
  b.input(1, 8)
  rooms.tick()
  expect(a.snapshot().players).toMatchObject([{ state: 2, ack: 1 }, { state: 8, ack: 1 }])
  a.input(1, 900)
  rooms.tick()
  expect(b.snapshot().players).toMatchObject([{ state: 5, ack: 2 }, { state: 8, ack: 1 }])
  rooms.tick()
  expect(a.snapshot().players).toMatchObject([{ state: 5, ack: 2 }, { state: 8, ack: 1 }])
  a.input(4, 9)
  expect(a.messages.at(-1)).toEqual({ type: 'error', code: 'invalid' })
  expect(a.closes).toBe(1)
})

it('rejects overflow without acknowledging or applying a pending command after reconnection', () => {
  const { rooms, open } = setup()
  const a = open()
  const { room, token } = a.welcome()
  for (let seq = 1; seq <= maxPending; seq++) {
    a.input(seq, 2)
  }
  a.input(maxPending, 1)
  expect(a.closes).toBe(0)
  a.input(maxPending + 1, 1)
  expect(a.messages.at(-1)).toEqual({ type: 'error', code: 'overload' })
  expect(a.closes).toBe(1)
  rooms.tick()
  const resumed = open().welcome({ type: 'resume', room, token })
  expect(resumed.snapshot.players).toMatchObject([{ state: 0, ack: 0 }])
})

it('resolves hits against a requested prior position only inside the rewind window, never against departed ids', () => {
  const { rooms, open } = setup({}, {
    ...rules,
    advance: (tick, turns) => turns.map(({ player, input, seen }) => {
      if (player.id !== 1) {
        return tick
      }
      const hit = seen.players.some(p => p.id !== player.id && p.state === input)
      return player.state + Number(hit)
    }),
  })
  const shooter = open()
  const target = open()
  const { room } = shooter.welcome()
  const { id } = target.welcome({ type: 'join', room })
  for (let i = 0; i < rewindTicks; i++) {
    rooms.tick()
  }
  shooter.input(1, 2, 2)
  shooter.input(2, 0, 0)
  shooter.input(3, 3, 0)
  rooms.tick()
  expect(shooter.snapshot().players[0].state).toBe(1)
  rooms.tick()
  expect(shooter.snapshot().players[0].state).toBe(1)
  rooms.tick()
  expect(shooter.snapshot().players[0].state).toBe(2)
  const seen = shooter.snapshot().tick - 1
  target.request({ type: 'leave' })
  expect(target.closes).toBe(1)
  const next = open().welcome({ type: 'join', room })
  expect(next.id).not.toBe(id)
  shooter.input(4, seen, seen)
  rooms.tick()
  expect(shooter.snapshot().players[0].state).toBe(2)
})

it('reserves disconnected seats, resumes before expiry and reclaims the last empty room on the deadline', () => {
  const { rooms, open } = setup({ reserveTicks: 2, seats: 2 })
  const a = open()
  const b = open()
  const { room, token, id } = a.welcome()
  b.welcome({ type: 'join', room })
  rooms.disconnect(a.channel)
  rooms.tick()
  expect(b.snapshot().players[0]).toMatchObject({ id, online: false })
  const waiting = open()
  waiting.request({ type: 'join', room })
  expect(waiting.messages).toEqual([{ type: 'error', code: 'full' }])
  const live = open()
  expect(live.welcome({ type: 'resume', room, token }).id).toBe(id)
  rooms.tick()
  expect(b.snapshot().players[0]).toMatchObject({ id, online: true })
  rooms.disconnect(live.channel)
  rooms.tick()
  rooms.tick()
  const expired = open()
  expired.request({ type: 'resume', room, token })
  expect(expired.messages).toEqual([{ type: 'error', code: 'expired' }])
  expect(b.snapshot().players.map(p => p.id)).not.toContain(id)
  rooms.disconnect(b.channel)
  rooms.tick()
  expect(rooms.roomCount).toBe(1)
  rooms.tick()
  expect(rooms.roomCount).toBe(0)
})

it('rejects malformed frames, extra authority fields and repeated handshakes terminally', () => {
  const { rooms, open } = setup({ reserveTicks: 0 })
  const command = { type: 'input', seq: 1, seen: 0, input: 1 }
  for (const text of [
    '{',
    'null',
    '[]',
    JSON.stringify({ type: 'leave' }).padEnd(maxRequest + 1),
    ...[
      { type: 'create' },
      { type: 'ping', sent: '1' },
      { ...command, seq: 0 },
      { ...command, seq: 1.5 },
      { ...command, seen: -1 },
      { ...command, input: { score: 4 } },
      { ...command, state: 999 },
    ].map(value => JSON.stringify(value)),
  ]) {
    const peer = open()
    peer.welcome()
    rooms.receive(peer.channel, text)
    peer.request({ type: 'create' })
    expect(peer.messages.slice(1)).toEqual([{ type: 'error', code: 'invalid' }])
    expect(peer.closes).toBe(1)
    expect(rooms.roomCount).toBe(0)
  }
  for (const value of [command, { type: 'join', room: 123456 }, { type: 'resume', room: '123456', token: 'short' }]) {
    const peer = open()
    peer.request(value)
    expect(peer.messages).toEqual([{ type: 'error', code: 'invalid' }])
    expect(peer.closes).toBe(1)
  }
})

it('bounds allocation on repeated code or token collisions without overwriting a live seat', () => {
  expect(() => setup({ seats: maxSeats + 1 })).toThrow(RangeError)
  const { rooms, open } = setup({ roomCode: () => '123456', token: () => 'a'.repeat(24) })
  const a = open()
  const { room } = a.welcome()
  for (const request of [{ type: 'create' }, { type: 'join', room }]) {
    const peer = open()
    peer.request(request)
    expect(peer.messages).toEqual([{ type: 'error', code: 'busy' }])
  }
  a.input(1, 3)
  rooms.tick()
  expect(a.snapshot().players).toMatchObject([{ state: 3 }])
  a.request({ type: 'leave' })
  expect(rooms.roomCount).toBe(0)
})

it('cleans up undelivered welcomes and isolates failed broadcasts from remaining peers', () => {
  const { rooms, open } = setup({ seats: 2, reserveTicks: 0 })
  function fail() {
    throw new Error('closed')
  }
  const broken = open()
  broken.channel.send = fail
  broken.request({ type: 'create' })
  expect(broken.closes).toBe(1)
  expect(rooms.roomCount).toBe(0)
  const a = open()
  const { room } = a.welcome()
  const b = open()
  b.welcome({ type: 'join', room })
  b.channel.send = fail
  b.channel.close = fail
  rooms.tick()
  expect(a.snapshot().tick).toBe(1)
  rooms.tick()
  expect(a.snapshot().players).toHaveLength(1)
  const pending = open()
  rooms.dispose()
  rooms.dispose()
  a.request({ type: 'ping', sent: 1 })
  expect(a.closes).toBe(1)
  expect(a.snapshot().tick).toBe(2)
  expect(pending.closes).toBe(1)
  expect(open().closes).toBe(1)
  expect(rooms.roomCount).toBe(0)
})

it('does not publish an oversized welcome or reserve an unreachable seat', () => {
  const rooms = createNetRooms<number, string>({
    spawn: () => 'z'.repeat(maxResponse),
    parseInput: rules.parseInput,
    parseState: value => typeof value === 'string' ? value : undefined,
    advance: (_, turns) => turns.map(turn => turn.player.state),
    predict: state => state,
    interpolate: (_, newer) => newer,
  }, { roomCode: () => '123456', token: () => 'a'.repeat(24) })
  const messages: string[] = []
  let closed = false
  const channel = {
    send: (text: string) => messages.push(text),
    close() {
      closed = true
    },
  }
  rooms.open(channel)
  rooms.receive(channel, JSON.stringify({ type: 'create' }))
  expect(messages.map(text => JSON.parse(text))).toEqual([{ type: 'error', code: 'overload' }])
  expect(closed).toBe(true)
  expect(rooms.roomCount).toBe(0)
})

it('does not rewind before the current admission or recovery of a seat', () => {
  const { rooms, open } = setup({}, {
    ...rules,
    advance: (_, turns) => turns.map(({ player, input, seen }) => input === undefined ? player.state : seen.tick),
  })
  const first = open().welcome()
  rooms.tick()
  rooms.tick()
  const player = open()
  const welcome = player.welcome({ type: 'join', room: first.room })
  player.input(1, 1, 0)
  rooms.tick()
  expect(player.snapshot().players[1].state).toBe(2)
  rooms.disconnect(player.channel)
  rooms.tick()
  const resumed = open()
  resumed.welcome({ type: 'resume', room: first.room, token: welcome.token })
  resumed.input(2, 1, 0)
  rooms.tick()
  expect(resumed.snapshot().players[1].state).toBe(4)
})
