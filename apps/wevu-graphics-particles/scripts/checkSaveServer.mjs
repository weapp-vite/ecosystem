import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createSaveServer } from './saveServer.mjs'

const empty = { revision: 0, value: null }
const value = { version: 1, data: '初始进度' }
const first = { expected: 0, value }
const saved = { revision: 1, value }

function token() {
  return randomBytes(24).toString('base64url')
}

async function request(base, key, slot, change) {
  const body = change?.constructor === Object ? JSON.stringify(change) : change
  const response = await fetch(`${base}/saves/${slot}`, {
    method: change === undefined ? 'GET' : 'PUT',
    headers: key ? { Authorization: `Bearer ${key}` } : {},
    body,
    duplex: 'half',
  })
  const text = await response.text()
  return { status: response.status, body: text ? JSON.parse(text) : null }
}

async function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'wevu-saves-'))
  const file = join(dir, 'game.sqlite')
  const accounts = { alice: token(), bob: token() }
  let server
  t.after(async () => {
    await server?.[Symbol.asyncDispose]()
    rmSync(dir, { recursive: true, force: true })
  })
  async function restart() {
    await server?.[Symbol.asyncDispose]()
    server = createSaveServer({ file, accounts })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
  }
  await restart()
  function send(key, slot, change) {
    return request(`http://127.0.0.1:${server.address().port}`, key, slot, change)
  }
  return { ...accounts, file, send, restart }
}

test('账号只由令牌决定，跨账号、跨槽独立，拒绝未授权请求和身份注入', async (t) => {
  const { alice, bob, send, file } = await fixture(t)
  assert.deepEqual(await send(alice, 'session'), { status: 200, body: { account: 'alice' } })
  assert.deepEqual(await send(bob, 'session'), { status: 200, body: { account: 'bob' } })
  assert.equal((await send(alice, 'session', first)).status, 405)
  assert.deepEqual(await send(alice, 'session?_wx_redirect=manual'), { status: 200, body: { account: 'alice' } })
  assert.deepEqual(await send(alice, 'wechat?_wx_redirect=manual', first), { status: 200, body: saved })
  assert.deepEqual(await send(alice, 'wechat'), { status: 200, body: saved })
  assert.deepEqual(await send(bob, 'wechat?_wx_redirect=manual'), { status: 200, body: empty })
  assert.deepEqual(await send(alice, 'one', first), { status: 200, body: saved })
  for (const key of [undefined, token()]) {
    assert.equal((await send(key, 'session')).status, 401)
    assert.equal((await send(key, 'one')).status, 401)
    assert.equal((await send(key, 'one', { expected: 1, value: null })).status, 401)
  }
  for (const slot of [
    'one?account=alice',
    'one?_wx_redirect=manual&account=alice',
    'one?_wx_redirect=other',
    'one/sub',
    'a'.repeat(41),
    '%6Fne',
  ]) {
    assert.equal((await send(bob, slot, first)).status, 404)
  }
  assert.equal((await send(bob, 'one', { ...first, account: 'alice' })).status, 400)
  assert.deepEqual(await send(bob, 'one'), { status: 200, body: empty })
  assert.deepEqual(await send(alice, 'two'), { status: 200, body: empty })
  const other = { version: 2, data: '另一账号' }
  assert.deepEqual(await send(bob, 'one', { expected: 0, value: other }), { status: 200, body: { revision: 1, value: other } })
  assert.deepEqual(await send(alice, 'one'), { status: 200, body: saved })
  const bytes = readFileSync(file)
  assert.equal(bytes.includes(alice) || bytes.includes(bob), false)
})

test('两台设备并发首写和覆盖都只有一方成功，冲突响应携带获胜快照', async (t) => {
  const { alice, send } = await fixture(t)
  assert.deepEqual(await send(alice, 'one', { expected: 1, value }), { status: 409, body: empty })
  for (const expected of [0, 1]) {
    const changes = ['A', 'B'].map(data => ({ expected, value: { version: 1, data: `${data}-${expected}` } }))
    const results = await Promise.all(changes.map(change => send(alice, 'one', change)))
    const winner = results.findIndex(result => result.status === 200)
    assert.notEqual(winner, -1)
    const body = { revision: expected + 1, value: changes[winner].value }
    assert.deepEqual(results[winner], { status: 200, body })
    assert.deepEqual(results[1 - winner], { status: 409, body })
    assert.deepEqual(await send(alice, 'one'), { status: 200, body })
  }
})

test('重启保留存档及删除版本，离线旧写不能复活已删除存档', async (t) => {
  const { alice, send, restart } = await fixture(t)
  assert.equal((await send(alice, 'one', first)).status, 200)
  assert.equal((await send(alice, 'two', first)).status, 200)
  const deleted = { revision: 2, value: null }
  assert.deepEqual(await send(alice, 'one', { expected: 1, value: null }), { status: 200, body: deleted })
  await restart()
  assert.deepEqual(await send(alice, 'two'), { status: 200, body: saved })
  for (const expected of [0, 1]) {
    assert.deepEqual(await send(alice, 'one', { expected, value }), { status: 409, body: deleted })
  }
  assert.deepEqual(await send(alice, 'one'), { status: 200, body: deleted })
  assert.deepEqual(await send(alice, 'one', { expected: 2, value }), { status: 200, body: { revision: 3, value } })
})

test('拒绝损坏、越界和过大的请求，保留原值；按 UTF-16 码元接受合法上限', async (t) => {
  const { alice, send } = await fixture(t)
  assert.equal((await send(alice, 'one', first)).status, 200)
  for (const change of [
    '{',
    'null',
    Buffer.from('{"expected":1,"value":{"version":1,"data":"\xFF"}}', 'latin1'),
    { expected: 1 },
    { expected: -1, value },
    { expected: 1.25, value },
    { expected: Number.MAX_SAFE_INTEGER + 1, value },
    { expected: 1, value: { ...value, extra: true } },
    { expected: 1, value: { version: 0, data: 'x' } },
    { expected: 1, value: { version: 2147483648, data: 'x' } },
    { expected: 1, value: { version: 1, data: '' } },
  ]) {
    assert.equal((await send(alice, 'one', change)).status, 400)
  }
  const large = { version: 2147483647, data: `${'\0'.repeat(119998)}𠮷` }
  assert.equal((await send(alice, 'one', { expected: 1, value: { version: 1, data: 'x'.repeat(120001) } })).status, 413)
  const padded = `${' '.repeat(800000)}${JSON.stringify({ expected: 1, value: null })}`
  assert.equal((await send(alice, 'one', padded)).status, 413)
  assert.equal((await send(alice, 'one', new Blob([padded]).stream())).status, 413)
  assert.deepEqual(await send(alice, 'one'), { status: 200, body: saved })
  assert.equal((await send(alice, 'one', { expected: 1, value: large })).status, 200)
  assert.deepEqual(await send(alice, 'one'), { status: 200, body: { revision: 2, value: large } })
})

test('SQLite 提交被其他连接阻塞时不确认写入，解除锁后仍能按原版本续写', async (t) => {
  const { alice, send, file } = await fixture(t)
  assert.equal((await send(alice, 'one', first)).status, 200)
  const reader = new DatabaseSync(file)
  try {
    reader.exec('BEGIN; SELECT name FROM sqlite_schema;')
    assert.equal((await send(alice, 'one', { expected: 1, value: null })).status, 503)
  }
  finally {
    reader.close()
  }
  assert.deepEqual(await send(alice, 'one'), { status: 200, body: saved })
  assert.deepEqual(await send(alice, 'one', { expected: 1, value: null }), { status: 200, body: { revision: 2, value: null } })
})

test('启动拒绝空账号、重复令牌和非持久配置，CLI 只监听回环且不打印令牌', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'wevu-save-cli-'))
  const file = join(dir, 'cli.sqlite')
  const key = token()
  const accounts = { player: key }
  const script = fileURLToPath(new URL('./saveServer.mjs', import.meta.url))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  for (const invalid of [{}, [key], { player: 'short' }, { 'bad id': key }, { player: key, other: key }]) {
    assert.throws(() => createSaveServer({ file, accounts: invalid }), TypeError)
  }
  assert.throws(() => createSaveServer({ file: ':memory:', accounts }), TypeError)
  const env = { WEVU_SAVE_FILE: file, WEVU_SAVE_ACCOUNTS: JSON.stringify(accounts), PORT: '0' }
  const invalid = spawnSync(process.execPath, [script], {
    env: { ...env, WEVU_SAVE_ACCOUNTS: `${key}{` },
    encoding: 'utf8',
    timeout: 3000,
  })
  assert.equal(invalid.status, 1)
  assert.equal((invalid.stdout + invalid.stderr).includes(key), false)
  const child = spawn(process.execPath, [script], { env, timeout: 3000 })
  const closed = once(child, 'close')
  let output = ''
  child.stderr.on('data', chunk => (output += chunk))
  try {
    const [line] = await once(child.stdout, 'data', { signal: AbortSignal.timeout(2500) })
    output += line
    const url = /http:\/\/127\.0\.0\.1:\d+/.exec(line)?.[0]
    assert.ok(url)
    assert.deepEqual(await request(url, key, 'session'), { status: 200, body: { account: 'player' } })
  }
  finally {
    child.kill()
    await closed
  }
  assert.equal(output.includes(key), false)
})
