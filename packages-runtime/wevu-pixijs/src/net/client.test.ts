import type { NetEvents, NetRequest, NetRules, NetSnapshot } from './wire'
import { describe, expect, it } from 'vitest'
import { createNetClient } from './client'
import { maxPending, maxResponse } from './wire'

const room = '135790'
const token = 'private-seat-token-000001'
const rules: NetRules<number, number> = {
  spawn: () => 0,
  parseInput: value => typeof value === 'number' && Number.isFinite(value) ? value : undefined,
  parseState: value => typeof value === 'number' && Number.isFinite(value) ? value : undefined,
  advance: (_, turns) => turns.map(({ player, input }) => player.state + (input ?? 0)),
  predict: (state, input) => state + input,
  interpolate: (a, b, ratio) => a + (b - a) * ratio,
}

function snapshot(tick: number, ack = 0, state = 20): NetSnapshot<number> {
  return {
    tick,
    players: [
      { id: 1, online: true, ack, state },
      { id: 2, online: true, ack: 0, state: tick * 10 },
    ],
  }
}
const welcome = { type: 'welcome', room, token, id: 1, snapshot: snapshot(10) }

class Link {
  sent: NetRequest<number>[] = []
  closed = false
  broken = false

  constructor(readonly events: NetEvents) {}

  receive(packet: unknown) {
    this.events.message(JSON.stringify(packet))
  }

  send(text: string) {
    if (this.broken) {
      throw new Error('send failed')
    }
    this.sent.push(JSON.parse(text))
  }

  close() {
    this.closed = true
  }
}

function setup() {
  const links: Link[] = []
  const transport = { unavailable: false }
  const client = createNetClient(rules, (events) => {
    if (transport.unavailable) {
      throw new Error('connect failed')
    }
    const link = new Link(events)
    links.push(link)
    return link
  })
  return { client, links, transport }
}

function online() {
  const session = setup()
  session.client.step(0)
  session.client.create()
  const link = session.links[0]
  link.events.open()
  link.receive(welcome)
  return { ...session, link }
}

describe('createNetClient', () => {
  it('corrects local prediction from the latest authority and replays only the unacknowledged suffix', () => {
    const { client, link } = online()
    expect(link.sent).toEqual([{ type: 'create' }])
    expect(client.input(Number.NaN)).toBe(false)
    expect(client.input(4)).toBe(true)
    expect(client.input(6)).toBe(true)
    expect(client.view()?.players[0].state).toBe(30)
    link.receive({ type: 'snapshot', snapshot: snapshot(11, 1, 19) })
    expect(client.pending).toBe(1)
    expect(client.view()?.players[0]).toMatchObject({ ack: 1, state: 25 })
    link.receive({ type: 'snapshot', snapshot: snapshot(11, 0, 90) })
    link.receive({ type: 'snapshot', snapshot: snapshot(10, 0, 10) })
    expect(client.view()?.players[0].state).toBe(25)
    link.receive({ type: 'snapshot', snapshot: snapshot(12, 2, 24) })
    expect(client.view()?.players[0].state).toBe(24)
    expect(client.pending).toBe(0)
    expect(link.sent.slice(1)).toEqual([
      { type: 'input', seq: 1, seen: 10, input: 4 },
      { type: 'input', seq: 2, seen: 10, input: 6 },
    ])
  })

  it('does not consume sequence numbers or predict commands rejected by backpressure', () => {
    const { client, link } = online()
    for (let i = 0; i < maxPending; i++) {
      client.input(1)
    }
    expect(client.input(50)).toBe(false)
    expect(client.view()?.players[0].state).toBe(20 + maxPending)
    link.receive({ type: 'snapshot', snapshot: snapshot(11, 1) })
    expect(client.input(2)).toBe(true)
    expect(link.sent.at(-1)).toMatchObject({ seq: maxPending + 1, input: 2 })
  })

  it('interpolates by id across gaps, stamps seen with the displayed tick and never rewinds or extrapolates', () => {
    const { client, link } = online()
    client.step(50)
    link.receive({ type: 'snapshot', snapshot: { tick: 13, players: [...snapshot(13, 0, 31).players].reverse() } })
    client.step(75)
    expect(client.view()).toMatchObject({ tick: 11, players: [{ id: 1, state: 31 }, { id: 2, state: 115 }] })
    client.input(1)
    expect(link.sent.at(-1)).toMatchObject({ seen: 11 })
    client.step(400)
    expect(client.view()).toMatchObject({ tick: 13, players: [{ id: 2, state: 130 }, { id: 1, state: 32 }] })
    link.receive({ type: 'snapshot', snapshot: snapshot(14, 1) })
    expect(client.view()?.tick).toBe(13)
    client.step(550)
    expect(client.view()?.players[1].state).toBe(140)
  })

  it('resumes privately at welcome ack + 1, discarding old predictions, history and callbacks', () => {
    const { client, links, link } = online()
    client.input(4)
    client.input(6)
    client.interrupt()
    expect(client.status).toBe('retrying')
    expect(client.input(8)).toBe(false)
    expect(link.closed).toBe(true)
    expect(link.sent.at(-1)?.type).toBe('input')
    client.step(249)
    expect(links).toHaveLength(1)
    client.step(250)
    const resumed = links[1]
    resumed.events.open()
    link.events.open()
    link.receive({ type: 'error', code: 'busy' })
    expect(resumed.sent).toEqual([{ type: 'resume', room, token }])
    resumed.receive({ ...welcome, snapshot: snapshot(17, 1, 44) })
    link.events.close()
    link.receive({ type: 'snapshot', snapshot: snapshot(18, 2, 99) })
    expect(client).toMatchObject({ status: 'online', room, id: 1, reconnects: 1, pending: 0, error: undefined })
    expect(client.view()).toEqual(snapshot(17, 1, 44))
    client.input(3)
    expect(resumed.sent.slice(1)).toEqual([{ type: 'input', input: 3, seq: 2, seen: 17 }])
  })

  it('uses the first step as clock origin, measures only matched echoes and detects silence', () => {
    const { client, links } = setup()
    client.join(room)
    const link = links[0]
    link.events.open()
    link.receive(welcome)
    const start = 1_700_000_000_000
    client.step(start)
    client.step(start + 999)
    expect(link.sent).toEqual([{ type: 'join', room }])
    client.step(start + 1000)
    expect(link.sent.at(-1)).toEqual({ type: 'ping', sent: start + 1000 })
    client.step(start + 1045)
    link.receive({ type: 'pong', sent: start + 1000 })
    expect(client.rtt).toBe(45)
    client.step(start + 2000)
    link.receive({ type: 'pong', sent: start + 1000 })
    client.step(start + 4044)
    expect(client).toMatchObject({ status: 'online', rtt: 45 })
    client.step(start + 4045)
    expect(client).toMatchObject({ status: 'retrying', error: 'timeout' })
    expect(link.closed).toBe(true)
  })

  it('bounds retries even when dial, send and the handshake fail at different stages', () => {
    const { client, link, links, transport } = online()
    link.broken = true
    expect(client.input(10)).toBe(false)
    expect(client).toMatchObject({ status: 'retrying', error: 'transport', pending: 0 })
    transport.unavailable = true
    client.step(250)
    transport.unavailable = false
    client.step(749)
    expect(links).toHaveLength(1)
    client.step(750)
    links[1].broken = true
    links[1].events.open()
    client.step(1749)
    expect(links).toHaveLength(2)
    client.step(1750)
    links[2].events.open()
    client.step(3749)
    expect(links[2].closed).toBe(false)
    client.step(3750)
    expect(links[2].closed).toBe(true)
    client.step(5749)
    expect(links).toHaveLength(3)
    client.step(5750)
    links[3].events.close()
    client.step(20_000)
    expect(client).toMatchObject({ status: 'failed', error: 'transport' })
    expect(links).toHaveLength(4)
  })

  it('does not repeat a non-idempotent initial handshake or retry server rejections', () => {
    const { client, links, transport } = setup()
    client.join('000000')
    expect(client.error).toBe('invalid')
    expect(links).toHaveLength(0)
    transport.unavailable = true
    client.create()
    expect(client).toMatchObject({ status: 'failed', error: 'transport' })
    transport.unavailable = false
    client.step(100)
    client.join(room)
    client.step(2100)
    expect(client).toMatchObject({ status: 'failed', error: 'timeout' })
    expect(links[0].closed).toBe(true)
    client.join(room)
    links[1].events.open()
    links[1].receive({ type: 'error', code: 'full' })
    client.step(40_000)
    expect(client).toMatchObject({ status: 'failed', error: 'full' })
    expect(links).toHaveLength(2)
  })

  it.each([
    { room: '246801' },
    { token: 'another-private-token-001' },
    { id: 2 },
    { snapshot: snapshot(9) },
  ])('rejects a resume welcome for a different session: %o', (change) => {
    const { client, links, link } = online()
    link.events.close()
    client.step(250)
    links[1].events.open()
    links[1].receive({ ...welcome, ...change })
    client.step(5000)
    expect(client).toMatchObject({ status: 'failed', error: 'invalid' })
    expect(client.view()).toBeUndefined()
    expect(links).toHaveLength(2)
  })

  it.each([
    ['malformed JSON', '{'],
    ['oversized frame', ' '.repeat(maxResponse) + JSON.stringify(welcome)],
    ['unknown fault', JSON.stringify({ type: 'error', code: 'constructor' })],
    ['missing welcome', JSON.stringify({ type: 'snapshot', snapshot: snapshot(10) })],
    ['wrong room', JSON.stringify({ ...welcome, room: '246801' })],
    ['invalid token', JSON.stringify({ ...welcome, token: 'short' })],
    ['missing self', JSON.stringify({ ...welcome, id: 3 })],
    ['fractional tick', JSON.stringify({ ...welcome, snapshot: snapshot(1.5) })],
  ])('rejects %s before publishing any state', (_, text) => {
    const { client, links } = setup()
    client.join(room)
    links[0].events.open()
    links[0].events.message(text)
    expect(client).toMatchObject({ status: 'failed', error: 'invalid', id: 0 })
    expect(client.view()).toBeUndefined()
    expect(links[0].closed).toBe(true)
  })

  it.each([
    ['offline self', [{ ...welcome.snapshot.players[0], online: false }]],
    ['duplicate id', [welcome.snapshot.players[0], welcome.snapshot.players[0]]],
    ['malformed remote state', [welcome.snapshot.players[0], { ...welcome.snapshot.players[1], state: 'bad' }]],
    ['too many seats', Array.from({ length: 5 }, (_, i) => ({ ...welcome.snapshot.players[0], id: i + 1 }))],
    ['unsent ack', snapshot(11, 1).players],
  ] as const)('rejects %s in an online snapshot', (_, players) => {
    const { client, link } = online()
    link.receive({ type: 'snapshot', snapshot: { tick: 11, players } })
    expect(client).toMatchObject({ status: 'failed', error: 'invalid' })
    expect(client.view()).toBeUndefined()
  })

  it('does not fall back to a fresh join or further retries after a seat expires', () => {
    const { client, links, link } = online()
    link.events.close()
    client.step(250)
    links[1].events.open()
    links[1].receive({ type: 'error', code: 'expired' })
    links[1].events.close()
    client.step(30_000)
    expect(links).toHaveLength(2)
    expect(client).toMatchObject({ status: 'failed', error: 'expired', id: 0, room: '' })
    expect(client.view()).toBeUndefined()
  })

  it('distinguishes a regressing acknowledgement in a fresh tick from an old snapshot', () => {
    const { client, link } = online()
    client.input(3)
    link.receive({ type: 'snapshot', snapshot: snapshot(11, 1) })
    link.receive({ type: 'snapshot', snapshot: snapshot(12, 0) })
    expect(client).toMatchObject({ status: 'failed', error: 'invalid' })
  })

  it('cancels retries on leave and permanently detaches the final channel on dispose', () => {
    const { client, links } = online()
    client.interrupt()
    client.leave()
    client.step(5000)
    expect(links).toHaveLength(1)
    expect(client.view()).toBeUndefined()
    client.join(room)
    links[1].events.open()
    links[1].receive(welcome)
    client.dispose()
    links[1].events.close()
    client.create()
    client.step(10_000)
    expect(links[1].sent.at(-1)).toEqual({ type: 'leave' })
    expect(links[1].closed).toBe(true)
    expect(links).toHaveLength(2)
    expect(client).toMatchObject({ status: 'idle', room: '', id: 0, pending: 0, error: undefined })
  })
})

it.each([[10, 1], [12, 2]])('rejects impossible resumed counters at tick %i with ack %i', (tick, ack) => {
  const { client, links } = online()
  client.input(8)
  client.interrupt()
  client.step(250)
  links[1].events.open()
  links[1].receive({ ...welcome, snapshot: snapshot(tick, ack) })
  expect(client.status).toBe('failed')
  expect(client.error).toBe('invalid')
  expect(client.view()).toBeUndefined()
})
