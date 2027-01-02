import type { NetChannel, NetConnector, NetFault, NetJoin, NetPlayer, NetRequest, NetResponse, NetRules, NetSnapshot } from './wire'
import { maxPending, maxRequest, maxResponse, maxSeats, roomPattern, tickMs, tokenPattern } from './wire'

type Status = 'idle' | 'connecting' | 'online' | 'retrying' | 'failed'
type Failure = NetFault | 'timeout' | 'transport'

const faults: readonly NetFault[] = ['missing', 'full', 'expired', 'invalid', 'busy', 'overload']
const retryMs = [250, 500, 1000, 2000]
const handshakeMs = 2000
const silenceMs = 3000
const pingMs = 1000
const delayTicks = 2

function counter(value: number) {
  return Number.isSafeInteger(value) && value >= 0
}

function parseSnapshot<S>(raw: NetSnapshot<unknown>, parseState: (value: unknown) => S | undefined): NetSnapshot<S> | undefined {
  if (!raw || !counter(raw.tick) || !Array.isArray(raw.players) || raw.players.length > maxSeats) {
    return
  }
  const players: NetPlayer<S>[] = []
  for (const entry of raw.players) {
    if (!entry || !counter(entry.id) || !entry.id || typeof entry.online !== 'boolean'
      || !counter(entry.ack) || entry.ack > raw.tick || players.some(p => p.id === entry.id)) {
      return
    }
    const state = parseState(entry.state)
    if (state === undefined) {
      return
    }
    players.push({ id: entry.id, online: entry.online, ack: entry.ack, state })
  }
  return { tick: raw.tick, players }
}

/**
 * 创建由 step 驱动的对战客户端。首次握手失败不重发建房或入房请求；拿到凭据后才自动续连。
 * 本机按最新确认重演未确认输入，其他玩家按服务端帧号延迟两帧插值。重连不重发旧输入。
 */
export function createNetClient<I, S>(rules: NetRules<I, S>, connect: NetConnector) {
  let status: Status = 'idle'
  let error: Failure | undefined
  let room = ''
  let token = ''
  let id = 0
  let rtt = 0
  let reconnects = 0
  let disposed = false
  let channel: NetChannel | undefined
  let generation = 0
  let opened = false
  let attempts = 0
  let now: number | undefined
  let since: number | undefined
  let snapshotAt: number | undefined
  let pingAt: number | undefined
  let awaitingPong = false

  const pending: I[] = []
  const history: NetSnapshot<S>[] = []
  let visible = 0
  let self: NetPlayer<S> | undefined

  function detach(leave: boolean) {
    const old = channel
    channel = undefined
    generation++
    if (old) {
      if (leave && opened) {
        try {
          old.send(JSON.stringify({ type: 'leave' } satisfies NetRequest<I>))
        }
        catch {
          // 断开的传输无法送达离房请求，服务端会回收席位。
        }
      }
      try {
        old.close()
      }
      catch {
        // 旧连接的回调已失效，关闭失败不影响下一次连接。
      }
    }
    opened = false
  }

  function finish(reason?: Failure) {
    detach(!reason)
    status = reason ? 'failed' : 'idle'
    error = reason
    room = token = ''
    id = rtt = reconnects = attempts = 0
    history.length = pending.length = 0
    self = undefined
  }

  function lost(reason: 'timeout' | 'transport') {
    if (!token || attempts === retryMs.length) {
      finish(reason)
      return
    }
    detach(false)
    status = 'retrying'
    error = reason
    since = now
  }

  function send(text: string) {
    try {
      channel!.send(text)
      return true
    }
    catch {
      lost('transport')
      return false
    }
  }

  // 只保留可见时刻的左端点及之后的帧。即使补帧成批到达，也不会倒放或外推。
  function advanceView(elapsed: number) {
    const latest = history[history.length - 1].tick
    visible = Math.max(visible, Math.min(latest, latest - delayTicks + elapsed / tickMs))
    while (history.length > 1 && history[1].tick <= visible) {
      history.shift()
    }
  }

  function receive(text: string) {
    if (!opened || typeof text !== 'string' || text.length > maxResponse) {
      return finish('invalid')
    }
    let packet: NetResponse<unknown>
    let snapshot: NetSnapshot<S> | undefined
    try {
      packet = JSON.parse(text)
      if (packet?.type === 'snapshot' || packet?.type === 'welcome') {
        snapshot = parseSnapshot(packet.snapshot, rules.parseState)
      }
    }
    catch {
      return finish('invalid')
    }
    if (packet?.type === 'error') {
      return finish(faults.includes(packet.code) ? packet.code : 'invalid')
    }
    if (packet?.type === 'pong' && status === 'online') {
      if (!counter(packet.sent)) {
        return finish('invalid')
      }
      if (awaitingPong && pingAt !== undefined && packet.sent === pingAt) {
        rtt = now! - pingAt
        awaitingPong = false
        since = now
      }
      return
    }
    if (!snapshot || packet.type !== (status === 'online' ? 'snapshot' : 'welcome')) {
      return finish('invalid')
    }
    const latest = history[history.length - 1]
    if (packet.type === 'snapshot' && snapshot.tick <= latest.tick) {
      return
    }
    const playerId = packet.type === 'welcome' ? packet.id : id
    const player = snapshot.players.find(p => p.id === playerId)
    if (!player?.online) {
      return finish('invalid')
    }
    const count = player.ack - (self?.ack ?? 0)
    if (token && (count < 0 || count > pending.length || count > snapshot.tick - latest.tick)) {
      return finish('invalid')
    }
    if (packet.type === 'welcome') {
      if (typeof packet.room !== 'string' || !roomPattern.test(packet.room) || (room && packet.room !== room)
        || typeof packet.token !== 'string' || !tokenPattern.test(packet.token)
        || (token && (token !== packet.token || id !== packet.id))) {
        return finish('invalid')
      }
      if (token) {
        reconnects++
      }
      room = packet.room
      token = packet.token
      id = player.id
      history.length = pending.length = 0
      visible = snapshot.tick
      status = 'online'
      error = undefined
      attempts = rtt = 0
      pingAt = now
      awaitingPong = false
    }
    else if (count) {
      pending.splice(0, count)
    }
    self = player
    if (pending.length) {
      let state = player.state
      for (const input of pending) {
        state = rules.predict(state, input)
      }
      self = { ...player, state }
    }
    history.push(snapshot)
    since = snapshotAt = now
    advanceView(0)
  }

  function dial(request: NetJoin) {
    since = now
    const current = generation
    try {
      channel = connect({
        open() {
          if (generation === current && !opened) {
            opened = true
            send(JSON.stringify(request))
          }
        },
        message(text) {
          if (generation === current) {
            receive(text)
          }
        },
        close() {
          if (generation === current) {
            channel = undefined
            lost('transport')
          }
        },
      })
    }
    catch {
      lost('transport')
    }
  }

  /** 每帧传入单调递增的本机毫秒数，包括等待握手和重连期间。首次调用建立时钟原点。 */
  function step(nowMs: number) {
    if (!Number.isFinite(nowMs) || nowMs < (now ?? 0)) {
      return
    }
    now = Math.floor(nowMs)
    const elapsed = now - (since ??= now)
    if (status === 'online') {
      pingAt ??= now
      advanceView(now - (snapshotAt ??= now))
      if (elapsed >= silenceMs) {
        lost('timeout')
      }
      else if (!awaitingPong && now - pingAt >= pingMs) {
        awaitingPong = true
        pingAt = now
        send(JSON.stringify({ type: 'ping', sent: now } satisfies NetRequest<I>))
      }
    }
    else if (channel && elapsed >= handshakeMs) {
      lost('timeout')
    }
    else if (!channel && status === 'retrying' && elapsed >= retryMs[attempts]) {
      attempts++
      dial({ type: 'resume', room, token })
    }
  }

  /** 每个固定步提交一次；离线、输入无效或未确认队列已满时不消耗序号。 */
  function input(value: I): boolean {
    if (status !== 'online' || !self || pending.length >= maxPending) {
      return false
    }
    const seq = self.ack + pending.length + 1
    let command: I | undefined
    let text: string
    try {
      command = rules.parseInput(value)
      if (command === undefined || !Number.isSafeInteger(seq)) {
        return false
      }
      text = JSON.stringify({ type: 'input', seq, seen: Math.floor(visible), input: command } satisfies NetRequest<I>)
    }
    catch {
      return false
    }
    if (text.length > maxRequest || !send(text)) {
      return false
    }
    pending.push(command)
    self = { ...self, state: rules.predict(self.state, command) }
    return true
  }

  /** tick 与下一次输入的 seen 一致；断线重试期间冻结最后一帧。 */
  function view(): NetSnapshot<S> | undefined {
    const local = self
    if (!local) {
      return
    }
    const [older, newer] = history
    if (!newer && !pending.length) {
      return older
    }
    const ratio = newer ? (visible - older.tick) / (newer.tick - older.tick) : 0
    const players = older.players.map((player) => {
      if (player.id === id) {
        return local
      }
      const next = ratio && newer.players.find(p => p.id === player.id)
      return next ? { ...player, state: rules.interpolate(player.state, next.state, ratio) } : player
    })
    return { tick: Math.floor(visible), players }
  }

  return {
    create() {
      if (!disposed) {
        finish()
        status = 'connecting'
        dial({ type: 'create' })
      }
    },
    join(code: string) {
      if (!disposed) {
        finish()
        if (typeof code !== 'string' || !roomPattern.test(code)) {
          return finish('invalid')
        }
        status = 'connecting'
        room = code
        dial({ type: 'join', room })
      }
    },
    leave() {
      finish()
    },
    dispose() {
      disposed = true
      finish()
    },
    /** 主动断开当前传输，保留席位凭据并进入正常重连流程。 */
    interrupt() {
      if (channel) {
        lost('transport')
      }
    },
    step,
    input,
    view,
    get status(): Status { return status },
    get room() { return room },
    get id() { return id },
    get error(): Failure | undefined { return error },
    get rtt() { return rtt },
    get pending() { return pending.length },
    get reconnects() { return reconnects },
  }
}
