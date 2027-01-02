import type { NetChannel, NetConnector } from '@wevu/pixijs/net'
import type { Command, Pilot } from './match.ts'
import { createNetClient, createNetRooms } from '@wevu/pixijs/net'
import { lockOn, match } from './match.ts'

/** 单机训练也跑两个独立客户端和权威房间。按方向排队模拟往返，不访问远端，不产生可用于网络的凭证。 */
export function trainingGround() {
  let serial = 0
  const rooms = createNetRooms(match, { roomCode: () => '100001', token: () => `practice_only_local_channel_${++serial}` })
  let now = 0
  let delay = 50
  let queue: { at: number, send: () => void }[] = []
  const local: NetConnector = (events) => {
    let closed = false
    let last = now
    function enqueue(send: () => void) {
      last = Math.max(last, now + delay)
      queue.push({ at: last, send })
    }
    let channel: NetChannel
    function close() {
      if (closed) {
        return
      }
      closed = true
      rooms.disconnect(channel)
      events.close()
    }
    channel = {
      send: text =>
        enqueue(() => {
          if (!closed) {
            events.message(text)
          }
        }),
      close: () => enqueue(close),
    }
    rooms.open(channel)
    enqueue(() => {
      if (!closed) {
        events.open()
      }
    })
    return {
      send: text =>
        enqueue(() => {
          if (!closed) {
            rooms.receive(channel, text)
          }
        }),
      close,
    }
  }
  const client = createNetClient<Command, Pilot>(match, local)
  const bot = createNetClient<Command, Pilot>(match, local)
  let invited = false
  let nextShot = 30
  let tick = 0
  function drain() {
    // 交付期间产生的零延迟回复排到队尾，同一时刻泵出，避免人为多加 2 帧往返。
    let remaining = 0
    for (let i = 0; i < queue.length; i++) {
      const item = queue[i]!
      if (item.at <= now) {
        item.send()
      }
      else {
        queue[remaining++] = item
      }
    }
    queue.length = remaining
  }
  client.create()
  return {
    client,
    get lag() {
      return delay * 2
    },
    setLag(ms: 0 | 100 | 200) {
      delay = ms / 2
    },
    step(ms: number) {
      now = ms
      client.step(now)
      bot.step(now)
      drain()
      if (!invited && client.status === 'online') {
        invited = true
        bot.join(client.room)
      }
      const frame = bot.view()
      if (frame && bot.status === 'online') {
        tick++
        const shoot = tick >= nextShot
        if (shoot) {
          nextShot = tick + 32
        }
        bot.input({
          x: 252 + 57 * Math.sin(tick * 0.062),
          y: 126 + 70 * Math.cos(tick * 0.086),
          shot: shoot ? lockOn(frame, bot.id) : null,
        })
      }
      drain()
      rooms.tick()
      drain()
    },
    dispose() {
      client.dispose()
      bot.dispose()
      rooms.dispose()
      queue = []
    },
  }
}
