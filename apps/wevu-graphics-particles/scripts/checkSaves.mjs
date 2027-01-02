import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { connectSaveCloud } from '@wevu/pixijs/save'
import { createExpedition } from '../benchmark/forge/expedition.ts'
import { createArchive } from '../benchmark/forge/saves.ts'
import { createSaveServer } from './saveServer.mjs'

const template = await readFile(new URL('../benchmark/duel/ember.json', import.meta.url), 'utf8')
const guild = await readFile(new URL('../benchmark/forge/guild.json', import.meta.url), 'utf8')
function device(mem = new Map()) {
  const game = createExpedition(guild, template)
  const archive = createArchive(game, guild, { get: k => mem.get(k), set: (k, v) => mem.set(k, v), remove: k => mem.delete(k) })
  archive.start()
  return { archive, game, mem }
}
function play(d) {
  assert.equal(d.game.start(0), '')
  d.game.advance(30000)
  assert.equal(d.game.trade('claim'), '')
  d.archive.save()
}
async function connect(t) {
  const dir = await mkdtemp(join(tmpdir(), 'wevu-save-test-'))
  const token = randomBytes(24).toString('hex')
  const server = createSaveServer({ file: join(dir, 'player.db'), accounts: { captain: token } })
  t.after(async () => {
    await new Promise(done => server.close(done))
    await rm(dir, { recursive: true, force: true })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const endpoint = `http://127.0.0.1:${server.address().port}`
  return () => connectSaveCloud({ endpoint, token })
}
test('旧版远征角色保留强度、回执及天赋，切到空槽不会复制角色，重开后恢复选中槽', () => {
  const a = device()
  play(a)
  a.game.trade('learn', 0)
  const snapshot = a.game.save()
  const b = device(new Map([['wevu.forge.v1', snapshot]]))
  assert.equal(b.game.save(), snapshot)
  b.archive.use(1)
  assert.equal(b.game.report().level, 1)
  play(b)
  assert.equal(b.game.trade('buy', 0, 2), '')
  b.archive.save()
  const c = device(b.mem)
  assert.equal(c.archive.info().selected, 1)
  assert.equal(c.game.report().gold, 45)
  c.archive.use(0)
  assert.equal(c.game.save(), snapshot)
  assert.equal(c.mem.get('wevu.forge.v1'), snapshot)
  assert.throws(() => c.archive.restore('{'))
  assert.equal(c.game.save(), snapshot)
  c.archive.use(2)
  c.archive.restore(b.archive.export())
  assert.equal(c.game.save(), b.game.save())
})
test('独立设备经实际 HTTP 续玩、离线分叉另存、清空同步和过期设备显式确认', async (t) => {
  const session = await connect(t)
  const a = device()
  const b = device()
  a.archive.connect(await session())
  b.archive.connect(await session())
  play(a)
  await a.archive.sync()
  await b.archive.sync()
  assert.equal(b.game.save(), a.game.save())
  b.archive.connect()
  b.game.trade('buy', 0, 2)
  b.archive.save()
  a.game.trade('learn', 0)
  a.archive.save()
  await a.archive.sync()
  const offline = device(b.mem)
  offline.archive.connect(await session())
  await offline.archive.sync()
  assert.equal(offline.archive.info().conflict.copy, 1)
  assert.equal(offline.game.report().gold, 45)
  await offline.archive.sync({ copyTo: 'dusk' })
  assert.equal(offline.game.save(), a.game.save())
  offline.archive.use(1)
  assert.equal(offline.game.save(), b.game.save())
  offline.archive.use(0)
  a.archive.clear()
  await a.archive.sync()
  offline.game.trade('sell', 0)
  offline.archive.save()
  await offline.archive.sync()
  assert.equal(offline.archive.info().conflict.cloud, '空档')
  await offline.archive.sync('local')
  await a.archive.sync()
  assert.equal(a.game.save(), offline.game.save())
  assert.equal(a.game.report().gold, 57)
  offline.archive.clear()
  await offline.archive.sync()
  await a.archive.sync()
  assert.equal(a.game.report().wins, 0)
})
test('同时首传只有一方写入，另一方可明确采用云端版本', async (t) => {
  const session = await connect(t)
  const a = device()
  const b = device()
  play(a)
  b.archive.save()
  a.archive.connect(await session())
  b.archive.connect(await session())
  await Promise.all([a.archive.sync(), b.archive.sync()])
  const losers = [a, b].filter(d => d.archive.info().conflict)
  assert.equal(losers.length, 1)
  await losers[0].archive.sync('cloud')
  assert.equal(a.game.save(), b.game.save())
})

test('等待领奖期间变卖物品已结算，但未领的奖励不进入重开后的进度', () => {
  const d = device()
  d.game.start(0)
  d.game.advance(30000)
  assert.equal(d.game.phase, 'victory')
  assert.equal(d.game.trade('sell', 0), '')
  d.archive.save()
  const next = device(d.mem)
  assert.equal(next.game.report().wins, 0)
  assert.equal(next.game.report().gold, 27)
  assert.equal(next.game.report().xp, 0)
  assert.equal(next.game.town().items[0].count, 0)
})
