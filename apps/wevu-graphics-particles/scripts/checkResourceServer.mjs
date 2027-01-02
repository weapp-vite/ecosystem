import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createResourceServer, readResourcePack } from './resourceServer.mjs'

const abcHash = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
const blob = `/blobs/${abcHash}.bin`
const redirect = '?_wx_redirect=manual'

async function listen(t, channels) {
  const server = createResourceServer(channels)
  t.after(() => server[Symbol.asyncDispose]())
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return `http://127.0.0.1:${server.address().port}`
}

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'wevu-pack-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  return directory
}

test('频道独立发布快照，同内容共用摘要地址，只发送视图内的原始字节', async (t) => {
  const data = Buffer.from('!abc!').subarray(1, 4)
  const first = { version: 3, entries: [{ id: 'ship', kind: 'binary', data }] }
  const other = { version: 4, entries: [{ id: 'star', kind: 'image', data: new Uint8Array(data) }] }
  const base = await listen(t, { live: first, beta: other })
  data.fill(0)
  first.entries[0].id = 'changed'
  first.version++
  other.entries[0].data.fill(1)
  for (const [channel, version, id, kind, suffix] of [
    ['live', 3, 'ship', 'binary', ''],
    ['beta', 4, 'star', 'image', redirect],
  ]) {
    const response = await fetch(`${base}/packs/${channel}.json${suffix}`)
    assert.equal(response.status, 200)
    assert.match(response.headers.get('content-type'), /^application\/json; charset=utf-8$/i)
    assert.deepEqual(await response.json(), {
      format: 'wevu-pack-v1',
      version,
      entries: [{ id, kind, bytes: 3, sha256: abcHash }],
    })
    const bytes = await fetch(base + blob + suffix)
    assert.equal(bytes.headers.get('content-type'), 'application/octet-stream')
    assert.deepEqual(await bytes.bytes(), Uint8Array.of(97, 98, 99))
  }
})

test('只接受已发布资源的精确 GET 路径和单个微信重定向标记', async (t) => {
  const pack = { version: 1, entries: [{ id: 'ship', kind: 'binary', data: Buffer.from('abc') }] }
  const base = await listen(t, { live: pack })
  const manifest = '/packs/live.json'
  for (const path of [
    '/',
    '/packs/missing.json',
    '/packs/%6cive.json',
    '/ship.bin',
    `/blobs/${'0'.repeat(64)}.bin`,
    `${manifest}/extra`,
    `${manifest}?v=1`,
    `${manifest}${redirect}&v=1`,
    `${blob}?_wx_redirect=other`,
    `${blob}${redirect}${redirect}`,
  ]) {
    const response = await fetch(base + path)
    assert.equal(response.status, 404, path)
    assert.equal(await response.text(), '')
  }
  for (const [path, method] of [[manifest, 'HEAD'], [manifest, 'POST'], [blob, 'PUT'], [blob, 'DELETE']]) {
    const response = await fetch(base + path, { method })
    assert.equal(response.status, 405)
    assert.equal(response.headers.get('allow'), 'GET')
    assert.equal(await response.text(), '')
  }
})

test('发布前拒绝不安全的频道、版本、标识、数量、类型和字节范围', () => {
  const item = { id: 'ship', kind: 'binary', data: Uint8Array.of(1) }
  const pack = { version: 1, entries: [item] }
  for (const channels of [{}, [], new Map([['live', pack]]), { '../bad': pack }, { ['a'.repeat(49)]: pack }]) {
    assert.throws(() => createResourceServer(channels), TypeError)
  }
  for (const version of [0, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => createResourceServer({ live: { version, entries: [item] } }), RangeError)
  }
  for (const entries of [[], Array.from({ length: 513 }, (_, i) => ({ ...item, id: `s${i}` }))]) {
    assert.throws(() => createResourceServer({ live: { version: 1, entries } }), RangeError)
  }
  for (const entries of [[item, item], [{ ...item, id: 'X' }], [{ ...item, kind: 'script' }], [{ ...item, data: [1] }]]) {
    assert.throws(() => createResourceServer({ live: { version: 1, entries } }), TypeError)
  }
  for (const data of [new Uint8Array(), new Uint8Array(16777217)]) {
    assert.throws(() => createResourceServer({ live: { version: 1, entries: [{ ...item, data }] } }), RangeError)
  }
})

test('读取平铺目录的各类数据，磁盘变更不会修改已读取的包', async (t) => {
  const directory = fixture(t)
  const sky = Buffer.from('{"色":"蓝"}')
  const ship = Buffer.from([0, 255, 128, 42])
  const files = [
    ['sky.json', 'json', sky],
    ['ship.bin', 'binary', ship],
    ['scene.glb', 'model', ship],
    ['icon.png', 'image', ship],
    ['cover.jpg', 'image', ship],
    ['map.webp', 'image', ship],
    ['bell.wav', 'audio', ship],
    ['pop.ogg', 'audio', ship],
    ['drum.mp3', 'audio', ship],
  ]
  for (const [name, , data] of files) {
    writeFileSync(join(directory, name), data)
  }
  const pack = readResourcePack(directory, 7)
  writeFileSync(join(directory, 'ship.bin'), 'changed')
  const base = await listen(t, { live: pack })
  const manifest = await (await fetch(`${base}/packs/live.json`)).json()
  assert.equal(manifest.version, 7)
  assert.equal(manifest.entries.length, files.length)
  for (const [name, kind, data] of files) {
    const entry = manifest.entries.find(item => item.id === name.split('.')[0])
    assert.equal(entry.kind, kind)
    assert.equal(entry.bytes, data.byteLength)
    const response = await fetch(`${base}/blobs/${entry.sha256}.bin`)
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), data)
  }
})

test('目录导入拒绝符号链接、子目录、代码、重复标识和越界文件', (t) => {
  const root = fixture(t)
  const directory = join(root, 'pack')
  mkdirSync(directory)
  const read = () => readResourcePack(directory, 1)
  assert.throws(read, RangeError)
  writeFileSync(join(directory, 'sky.json'), '{}')
  assert.throws(() => readResourcePack(directory, 0), RangeError)
  const link = join(root, 'link')
  symlinkSync(directory, link, 'dir')
  assert.throws(() => readResourcePack(link, 1), TypeError)
  for (const name of ['sky.bin', 'run.js', 'run.wasm', 'bad.name.png', 'Bad.json']) {
    const file = join(directory, name)
    writeFileSync(file, 'x')
    assert.throws(read, TypeError)
    rmSync(file)
  }
  const file = join(directory, 'ship.bin')
  symlinkSync(join(directory, 'sky.json'), file)
  assert.throws(read, TypeError)
  rmSync(file)
  mkdirSync(file)
  assert.throws(read, TypeError)
  rmSync(file, { recursive: true })
  writeFileSync(file, '')
  assert.throws(read, RangeError)
  truncateSync(file, 16777217)
  assert.throws(read, RangeError)
})
