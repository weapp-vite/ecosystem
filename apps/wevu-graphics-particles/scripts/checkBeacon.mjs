import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createResourceSource } from '@wevu/pixijs/resources'
import { createBeacon } from '../benchmark/beacon/beacon.ts'
import { createResourceServer } from './resourceServer.mjs'
import { beaconRelease } from './supply.mjs'

const library = JSON.parse(readFileSync(new URL('../benchmark/beacon/ports.json', import.meta.url), 'utf8'))
function fixture() {
  const cache = new Map()
  const storage = { get: k => cache.get(k), set: (k, v) => cache.set(k, v), remove: k => cache.delete(k) }
  return { game: createBeacon(storage, library), restart: () => createBeacon(storage, library) }
}
test('切换航线不中断投递，坏包保留上一版本，回收后仍可离线重启', async () => {
  const { game, restart } = fixture()
  await game.start()
  assert.equal(game.port.name, '南风港')
  game.deliver(0)
  assert.equal(game.state.score, 0)
  game.deliver(1)
  const p = await game.preload()
  assert.equal(p.downloaded, 2)
  assert.equal(p.reused, 1)
  assert.equal(game.port.name, '南风港')
  assert.equal((await game.apply()).bytes, 0)
  assert.equal(game.port.name, '极光湾')
  assert.equal(game.state.score, 10)
  await assert.rejects(game.checkFailure(), /integrity mismatch/)
  assert.equal(game.state.version, 2)
  game.rollback()
  assert.equal(game.state.version, 1)
  assert.equal(game.state.score, 10)
  assert.equal(game.clean(), 0)
  assert.ok(game.clean(true) > 0)
  assert.equal(game.state.previous, 0)
  const cold = restart()
  await cold.start()
  assert.equal(cold.port.name, '南风港')
  for (const i of cold.port.course) {
    cold.deliver(i)
  }
  assert.equal(cold.state.score, 50)
  cold.deliver(0)
  assert.equal(cold.state.score, 50)
})
test('HTTP 只获取两份变化资源，断开服务后可切换，冷启动继续使用新版', async (t) => {
  const { game, restart } = fixture()
  await game.start()
  const server = createResourceServer({ beacon: beaconRelease() })
  t.after(async () => {
    if (server.listening) {
      await server[Symbol.asyncDispose]()
    }
  })
  const requests = []
  server.on('request', req => requests.push(req.url))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const remote = createResourceSource({ origin: `http://127.0.0.1:${server.address().port}`, channel: 'beacon' })
  const report = await game.preload(remote)
  assert.equal(report.downloaded, 2)
  assert.equal(report.reused, 1)
  assert.equal(requests.length, 3)
  assert.equal(requests[0], '/packs/beacon.json')
  const hull = library.packs[0].entries.find(e => e.id === 'ship')
  assert.equal(requests.includes(`/blobs/${hull.sha256}.bin`), false)
  await server[Symbol.asyncDispose]()
  assert.equal((await game.apply()).downloaded, 0)
  assert.equal(game.port.name, '琉璃海')
  const again = restart()
  await again.start()
  assert.equal(again.port.name, '琉璃海')
  again.rollback()
  assert.equal(again.port.name, '南风港')
})
