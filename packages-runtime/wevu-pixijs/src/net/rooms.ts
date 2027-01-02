import type { NetChannel, NetFault, NetJoin, NetPlayer, NetRequest, NetResponse, NetRules, NetSnapshot, NetTurn } from './wire'
import { maxPending, maxRequest, maxResponse, maxSeats, rewindTicks, roomPattern, tokenPattern } from './wire'

interface RoomOptions {
  roomCode: () => string
  token: () => string
  maxRooms?: number
  reserveTicks?: number
  seats?: number
}

interface Room<I, S> {
  code: string
  tick: number
  nextId: number
  seats: Seat<I, S>[]
  history: NetSnapshot<S>[]
}

interface Seat<I, S> {
  room: Room<I, S>
  token: string
  channel: NetChannel | undefined
  player: NetPlayer<S>
  pending: { seen: number, input: I }[]
  expires: number
  admitted: number
}

function unique(generate: () => string, pattern: RegExp, used: ReadonlySet<string> | ReadonlyMap<string, unknown>) {
  for (let attempt = 0; attempt < 16; attempt++) {
    const value = generate()
    if (typeof value === 'string' && pattern.test(value) && !used.has(value)) {
      return value
    }
  }
}

function parseRequest(text: string): NetRequest<unknown> | undefined {
  if (typeof text !== 'string' || text.length > maxRequest) {
    return
  }
  let request: NetRequest<unknown>
  try {
    request = JSON.parse(text)
  }
  catch {
    return
  }
  if (!request || typeof request !== 'object') {
    return
  }
  const size = Object.keys(request).length
  switch (request.type) {
    case 'create':
    case 'leave':
      return size === 1 ? request : undefined
    case 'join':
      return size === 2 && typeof request.room === 'string' && roomPattern.test(request.room) ? request : undefined
    case 'resume':
      return size === 3 && typeof request.room === 'string' && roomPattern.test(request.room)
        && typeof request.token === 'string' && tokenPattern.test(request.token)
        ? request
        : undefined
    case 'ping':
      return size === 2 && Number.isFinite(request.sent) && request.sent >= 0 ? request : undefined
    case 'input':
      return size === 4 && Number.isSafeInteger(request.seq) && request.seq > 0
        && Number.isSafeInteger(request.seen) && request.seen >= 0 && 'input' in request
        ? request
        : undefined
  }
}

function record<I, S>(room: Room<I, S>): NetSnapshot<S> {
  const snapshot = { tick: room.tick, players: room.seats.map(seat => seat.player) }
  room.history[room.tick % rewindTicks] = snapshot
  return snapshot
}

function close(channel: NetChannel) {
  try {
    channel.close()
  }
  catch {
    // 对端可能已经关闭，不能中断其他连接的清理。
  }
}

/**
 * 创建权威房间集合。宿主限制连接数，每 50 ms 调用一次 tick，并为每条连接提供独立的通道对象。
 * 默认最多 128 个房间，每房 4 席，断线保留 300 帧。宿主须生成不可猜测的私有重连令牌。
 */
export function createNetRooms<I, S>(rules: NetRules<I, S>, options: RoomOptions) {
  const { maxRooms = 128, reserveTicks = 300, seats = maxSeats } = options
  if (!Number.isSafeInteger(maxRooms) || maxRooms < 1 || !Number.isSafeInteger(reserveTicks) || reserveTicks < 0
    || !Number.isSafeInteger(seats) || seats < 1 || seats > maxSeats) {
    throw new RangeError('房间数、保留帧数或席位数越界')
  }
  const rooms = new Map<string, Room<I, S>>()
  const tokens = new Set<string>()
  // null 表示尚未握手；不在表中的连接（包括被接管的旧连接）无权发起任何请求。
  const channels = new Map<NetChannel, Seat<I, S> | null>()
  let disposed = false

  function release(seat: Seat<I, S>) {
    const { room, player } = seat
    tokens.delete(seat.token)
    room.seats.splice(room.seats.indexOf(seat), 1)
    if (!room.seats.length) {
      rooms.delete(room.code)
      return
    }
    // 仍在回看窗口内的其他玩家保留原位置，但不能再命中已离席的玩家。
    room.history = room.history.map(frame => ({ tick: frame.tick, players: frame.players.filter(p => p.id !== player.id) }))
  }

  function detach(channel: NetChannel, leave: boolean) {
    const seat = channels.get(channel)
    channels.delete(channel)
    if (!seat) {
      return
    }
    if (leave || !reserveTicks) {
      release(seat)
      return
    }
    seat.pending.length = 0
    seat.channel = undefined
    seat.player = { ...seat.player, online: false }
    seat.expires = seat.room.tick + reserveTicks
    record(seat.room)
  }

  function reject(channel: NetChannel, code: NetFault, leave = false) {
    detach(channel, leave)
    try {
      channel.send(JSON.stringify({ type: 'error', code }))
    }
    catch {
      // 写失败也必须关闭连接，不能再向失败的通道发送错误。
    }
    close(channel)
  }

  function send(channel: NetChannel, text: string, fresh = false) {
    if (text.length > maxResponse) {
      return reject(channel, 'overload', fresh)
    }
    try {
      channel.send(text)
    }
    catch {
      // 新席位尚未交付令牌，发送失败时直接释放；重连失败仍保留原席位。
      detach(channel, fresh)
      close(channel)
    }
  }

  function handshake(channel: NetChannel, request: NetJoin) {
    let room: Room<I, S>
    if (request.type === 'create') {
      if (rooms.size >= maxRooms) {
        return reject(channel, 'busy')
      }
      const code = unique(options.roomCode, roomPattern, rooms)
      if (!code) {
        return reject(channel, 'busy')
      }
      room = { code, tick: 0, nextId: 1, seats: [], history: [] }
    }
    else {
      const existing = rooms.get(request.room)
      if (!existing) {
        return reject(channel, 'missing')
      }
      room = existing
    }

    let seat: Seat<I, S>
    if (request.type === 'resume') {
      const reserved = room.seats.find(candidate => candidate.token === request.token)
      if (!reserved) {
        return reject(channel, 'expired')
      }
      seat = reserved
      const previous = seat.channel
      if (previous) {
        channels.delete(previous)
        close(previous)
      }
      seat.channel = channel
      seat.admitted = room.tick
      seat.player = { ...seat.player, online: true }
      seat.pending.length = 0
    }
    else {
      if (room.seats.length >= seats) {
        return reject(channel, 'full')
      }
      const token = unique(options.token, tokenPattern, tokens)
      if (!token) {
        return reject(channel, 'busy')
      }
      const id = room.nextId++
      const state = rules.spawn(id, room.seats.map(other => other.player))
      seat = { room, channel, token, admitted: room.tick, player: { id, online: true, ack: 0, state }, pending: [], expires: 0 }
      room.seats.push(seat)
      tokens.add(token)
      rooms.set(room.code, room)
    }
    channels.set(channel, seat)
    const welcome: NetResponse<S> = { type: 'welcome', room: room.code, id: seat.player.id, token: seat.token, snapshot: record(room) }
    send(channel, JSON.stringify(welcome), request.type !== 'resume')
  }

  function receive(channel: NetChannel, text: string) {
    const seat = channels.get(channel)
    if (seat === undefined) {
      return
    }
    const request = parseRequest(text)
    if (!request) {
      return reject(channel, 'invalid')
    }
    if (request.type === 'create' || request.type === 'join' || request.type === 'resume') {
      return seat ? reject(channel, 'invalid') : handshake(channel, request)
    }
    if (!seat) {
      return reject(channel, 'invalid')
    }
    if (request.type === 'leave') {
      detach(channel, true)
      return close(channel)
    }
    if (request.type === 'ping') {
      return send(channel, JSON.stringify({ type: 'pong', sent: request.sent }))
    }
    const input = rules.parseInput(request.input)
    if (input === undefined) {
      return reject(channel, 'invalid')
    }
    const last = seat.player.ack + seat.pending.length
    if (request.seq <= last) {
      return
    }
    if (request.seq !== last + 1) {
      return reject(channel, 'invalid')
    }
    if (seat.pending.length >= maxPending) {
      return reject(channel, 'overload')
    }
    seat.pending.push({ input, seen: Math.max(seat.admitted, Math.min(request.seen, seat.room.tick)) })
  }

  function step(room: Room<I, S>) {
    const { seats, history } = room
    const current = history[room.tick % rewindTicks]
    const oldest = Math.max(0, room.tick + 1 - rewindTicks)
    const turns: NetTurn<I, S>[] = seats.map(({ player, pending }) => {
      const command = pending.shift()
      const seen = command ? history[Math.max(oldest, command.seen) % rewindTicks] : current
      return { player, input: command?.input, seen }
    })
    const states = rules.advance(++room.tick, turns)
    let online = false
    for (let i = 0; i < seats.length; i++) {
      const seat = seats[i]
      const { player } = seat
      const ack = player.ack + (turns[i].input === undefined ? 0 : 1)
      if (ack !== player.ack || states[i] !== player.state) {
        seat.player = { id: player.id, online: player.online, ack, state: states[i] }
      }
      online ||= player.online
    }
    const snapshot = record(room)
    if (online) {
      const response: NetResponse<S> = { type: 'snapshot', snapshot }
      const text = JSON.stringify(response)
      // 保留期为零时，发送失败会立即删除当前席位。
      for (let i = seats.length - 1; i >= 0; i--) {
        const channel = seats[i].channel
        if (channel) {
          send(channel, text)
        }
      }
    }
  }

  return {
    get roomCount() {
      return rooms.size
    },
    open(channel: NetChannel) {
      if (disposed) {
        return close(channel)
      }
      if (!channels.has(channel)) {
        channels.set(channel, null)
      }
    },
    receive,
    disconnect(channel: NetChannel) {
      detach(channel, false)
    },
    tick() {
      for (const room of rooms.values()) {
        for (let i = room.seats.length - 1; i >= 0; i--) {
          const seat = room.seats[i]
          if (!seat.channel && seat.expires <= room.tick + 1) {
            release(seat)
          }
        }
        if (room.seats.length) {
          step(room)
        }
      }
    },
    dispose() {
      disposed = true
      rooms.clear()
      tokens.clear()
      for (const channel of channels.keys()) {
        channels.delete(channel)
        close(channel)
      }
    },
  }
}
