import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { createNetClient, wechatConnector } from '@wevu/pixijs/net'
import { WebSocket } from 'ws'
import { createSession } from '../benchmark/arena/connection.ts'
import { lockOn, match } from '../benchmark/arena/match.ts'
import { startArena } from './arenaServer.mjs'

function onlineArena(url) {
  const client = createNetClient(match, (events) => {
    const socket = new WebSocket(url)
    socket.on('open', events.open)
    socket.on('message', data => events.message(data.toString()))
    socket.on('error', () => socket.terminate())
    socket.on('close', events.close)
    return { send: text => socket.send(text), close: () => socket.close() }
  })
  return client
}

test('独立 WebSocket 对局：预测与确认、命中广播、断线接管、满房和主动离席', async (t) => {
  const server = await startArena(0)
  const clients = Array.from({ length: 5 }, () => onlineArena(server.url))
  t.after(async () => {
    for (const c of clients) {
      c.dispose()
    }
    await server.close()
  })
  const [a, b, c, d, full] = clients
  async function until(condition) {
    const deadline = Date.now() + 3000
    while (Date.now() < deadline) {
      for (const client of clients) {
        client.step(Date.now())
      }
      if (condition()) {
        return
      }
      await delay(8)
    }
    assert.fail(JSON.stringify(clients.map(c => [c.status, c.error, c.id, c.pending, c.view()?.tick])))
  }
  a.create()
  await until(() => a.status === 'online')
  b.join(a.room)
  await until(() => a.view()?.players.length === 2 && b.status === 'online')
  const id = a.id
  const mine = client => client.view()?.players.find(p => p.id === id)
  const before = mine(a).state.x
  assert.ok(a.input({ x: 200, y: 126, shot: lockOn(a.view(), a.id) }))
  assert.equal(mine(a).state.x, before + 5)
  assert.equal(a.pending, 1)
  await until(() => a.pending === 0 && mine(b)?.state.score === 1)
  assert.equal(mine(a).state.score, 1)
  assert.equal(mine(b).state.x, before + 5)
  a.interrupt()
  await until(() => mine(b)?.online === false)
  await until(() => a.status === 'online' && a.reconnects === 1 && mine(b)?.online === true)
  assert.equal(a.id, id)
  assert.equal(mine(a).state.score, 1)
  assert.equal(mine(a).ack, 1)
  assert.ok(a.input({ x: 200, y: 126, shot: null }))
  await until(() => mine(b)?.ack === 2)
  c.join(a.room)
  d.join(a.room)
  await until(() => a.view()?.players.length === 4)
  full.join(a.room)
  await until(() => full.status === 'failed')
  assert.equal(full.error, 'full')
  for (const client of clients) {
    client.leave()
  }
  await until(() => server.roomCount === 0)
})

test('命中只服从权威回看位置，不能注入客户端分数或瞬移', () => {
  const a = { id: 1, state: match.spawn(1, []), online: true, ack: 0 }
  const b = { id: 2, state: match.spawn(2, [a]), online: true, ack: 0 }
  const old = { tick: 8, players: [a, b] }
  const moved = { ...b, state: { ...b.state, y: b.state.y + 24 } }
  const input = match.parseInput({ x: 310, y: 126, shot: { x: b.state.x, y: b.state.y }, score: 900 })
  const step = seen =>
    match.advance(12, [
      { player: a, input, seen },
      { player: moved, seen },
    ])
  const [scored, hit] = step(old)
  assert.equal(scored.score, 1)
  assert.equal(scored.x, a.state.x + 5)
  assert.equal(hit.shield, 10)
  assert.equal(step({ tick: 11, players: [a, moved] })[0].score, 0)
  assert.equal(match.parseInput({ x: 5000, y: 3, shot: null }), undefined)
  assert.equal(match.parseInput({ x: 1, y: 3, shot: { x: 4, y: Infinity } }), undefined)
})

test('同帧决胜不依赖顺序；赛后重开清除输入效果', () => {
  const a = { id: 1, state: { ...match.spawn(1, []), score: 6 }, online: true, ack: 0 }
  const b = { id: 2, state: { ...match.spawn(2, [a]), score: 6 }, online: true, ack: 0 }
  const seen = { tick: 99, players: [a, b] }
  const turns = seen.players.map(player => ({ player, seen, input: { ...player.state, shot: lockOn(seen, player.id) } }))
  const result = match.advance(100, turns)
  assert.deepEqual(
    result.map(x => x.score),
    [7, 7],
  )
  assert.deepEqual(
    result.map(x => x.intermission),
    [60, 60],
  )
  const reset = match.advance(
    160,
    turns.map((turn, i) => ({ ...turn, player: { ...turn.player, state: { ...result[i], intermission: 1 } } })),
  )
  assert.deepEqual(
    reset.map(p => [p.score, p.pulse, p.shield]),
    [
      [0, null, 0],
      [0, null, 0],
    ],
  )
})

test('微信连接的迟到事件、错误和二进制帧只关闭当前任务一次', () => {
  const events = {}
  const log = []
  const connect = wechatConnector(() => ({
    onOpen: fn => (events.open = fn),
    onMessage: fn => (events.message = fn),
    onClose: fn => (events.close = fn),
    onError: fn => (events.error = fn),
    close: () => log.push('closed'),
    send: ({ data }) => log.push(data),
  }))
  const channel = connect({ open: () => log.push('ready'), message: text => log.push(text), close: () => log.push('lost') })
  events.open()
  channel.send('hello')
  events.message({ data: 'ok' })
  events.message({ data: new ArrayBuffer(2) })
  events.error()
  events.close()
  events.message({ data: 'late' })
  channel.close()
  assert.deepEqual(log, ['ready', 'hello', 'ok', 'lost', 'closed'])
})

test('低帧率下相同模拟时间产生相同移动，重连不串房', () => {
  function run(interval) {
    const game = createSession()
    game.start('practice', '', '')
    for (let t = 1000; t <= 2000; t += 50) {
      game.update(t)
    }
    assert.equal(game.report().online, true)
    game.move({ x: 245, y: 126 })
    for (let t = 2000 + interval; t <= 2800; t += interval) {
      game.update(t)
    }
    const result = game.frame.players.find(p => p.id === game.id).state.x
    game.interrupt()
    for (let t = 2850; t <= 3800; t += 50) {
      game.update(t)
    }
    assert.match(game.report().stats, /重连 1/)
    game.leave()
    return result
  }
  assert.equal(run(25), 146)
  assert.equal(run(100), 146)
})

test('微信连接尚未建立就离开时回收迟到的 open，已断开的任务不再请求 close', () => {
  const calls = []
  const channels = []
  const connect = wechatConnector(() => {
    const socket = {
      readyState: 0,
      onOpen(fn) { this.open = fn },
      onMessage(fn) { this.message = fn },
      onClose(fn) { this.end = fn },
      onError(fn) { this.error = fn },
      close() { calls.push(['close', this.readyState]) },
    }
    channels.push(socket)
    return socket
  })
  const events = { open: () => calls.push('open'), close: () => calls.push('lost') }
  const first = connect(events)
  first.close()
  channels[0].readyState = 1
  channels[0].open()
  const second = connect(events)
  channels[1].readyState = 1
  channels[1].open()
  channels[1].readyState = 3
  channels[1].error()
  channels[1].end()
  second.close()
  assert.deepEqual(calls, ['lost', ['close', 1], 'open', 'lost'])
})
