import { createServer } from 'node:http'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'

const maxData = 120000
// 一个 UTF-16 码元在 JSON 中最多占六个转义字节，另留出信封空间。
const maxBody = maxData * 6 + 1024
const accountId = /^[\w-]{1,64}$/
const credential = /^[\w-]{24,128}$/
// 微信会为 redirect: 'manual' 追加此标记。账号仍只从授权头解析。
const route = /^\/saves\/([\w-]{1,40})(?:\?_wx_redirect=manual)?$/

function indexAccounts(accounts) {
  if (
    !accounts
    || typeof accounts !== 'object'
    || (Object.getPrototypeOf(accounts) !== Object.prototype && Object.getPrototypeOf(accounts) !== null)
  ) {
    throw new TypeError('需要账号与令牌的映射')
  }
  const identities = new Map()
  for (const [id, token] of Object.entries(accounts)) {
    if (!accountId.test(id) || typeof token !== 'string' || !credential.test(token) || Object.hasOwn(accounts, token)) {
      throw new TypeError('账号或令牌无效')
    }
    const header = `Bearer ${token}`
    if (identities.has(header)) {
      throw new TypeError('令牌不可重复使用')
    }
    identities.set(header, id)
  }
  if (!identities.size) {
    throw new TypeError('缺少存档账号')
  }
  return identities
}

async function readChange(request) {
  if (Number(request.headers['content-length']) > maxBody) {
    return 413
  }
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let bytes = 0
  let text = ''
  let change
  try {
    for await (const chunk of request.iterator({ destroyOnReturn: false })) {
      bytes += chunk.length
      if (bytes > maxBody) {
        return 413
      }
      text += decoder.decode(chunk, { stream: true })
    }
    change = JSON.parse(text + decoder.decode())
  }
  catch {
    return 400
  }
  if (!Number.isSafeInteger(change?.expected) || change.expected < 0 || Object.keys(change).length !== 2) {
    return 400
  }
  const { value } = change
  if (value !== null) {
    if (
      !Number.isInteger(value?.version)
      || value.version < 1
      || value.version > 2147483647
      || typeof value.data !== 'string'
      || !value.data.length
      || Object.keys(value).length !== 2
    ) {
      return 400
    }
    if (value.data.length > maxData) {
      return 413
    }
  }
  return change
}

function reply(response, status, body) {
  response.statusCode = status
  if (body === undefined) {
    // 可能在上传中途拒绝请求。丢弃剩余字节，不提前断开连接让客户端收到 EPIPE 而非 413。
    response.req.resume()
    response.setHeader('Content-Length', 0)
    response.end()
    return
  }
  response.setHeader('Content-Type', 'application/json; charset=utf-8')
  response.end(JSON.stringify(body))
}

function saveHandler(db, identities) {
  db.exec(`
    PRAGMA synchronous = FULL;
    CREATE TABLE IF NOT EXISTS saves (
      account TEXT NOT NULL, slot TEXT NOT NULL,
      revision INTEGER NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
      value TEXT NOT NULL,
      PRIMARY KEY (account, slot)
    ) STRICT, WITHOUT ROWID;
  `)
  const read = db.prepare('SELECT revision, value FROM saves WHERE account = ? AND slot = ?')
  // 创建和覆盖各由一条语句完成版本比较与提交。删除也保留该行，防止旧设备重新创建。
  const insert = db.prepare(
    'INSERT INTO saves (account, slot, revision, value) VALUES (?, ?, 1, ?) ON CONFLICT (account, slot) DO NOTHING',
  )
  const update = db.prepare('UPDATE saves SET revision = revision + 1, value = ? WHERE account = ? AND slot = ? AND revision = ?')

  return async (request, response) => {
    response.setHeader('Cache-Control', 'no-store')
    const auth = request.headersDistinct.authorization
    const account = auth?.length === 1 && identities.get(auth[0])
    if (!account) {
      response.setHeader('WWW-Authenticate', 'Bearer')
      return reply(response, 401)
    }
    const slot = route.exec(request.url)?.[1]
    if (!slot) {
      return reply(response, 404)
    }
    if (request.method !== 'GET' && (request.method !== 'PUT' || slot === 'session')) {
      response.setHeader('Allow', slot === 'session' ? 'GET' : 'GET, PUT')
      return reply(response, 405)
    }
    if (slot === 'session') {
      return reply(response, 200, { account })
    }
    const change = request.method === 'PUT' ? await readChange(request) : null
    if (typeof change === 'number') {
      return reply(response, change)
    }
    try {
      if (change) {
        const { expected, value } = change
        const encoded = JSON.stringify(value)
        const result = expected === 0 ? insert.run(account, slot, encoded) : update.run(encoded, account, slot, expected)
        if (result.changes === 1) {
          return reply(response, 200, { revision: expected + 1, value })
        }
      }
      const row = read.get(account, slot)
      const snapshot = row ? { revision: row.revision, value: JSON.parse(row.value) } : { revision: 0, value: null }
      return reply(response, change ? 409 : 200, snapshot)
    }
    catch {
      return reply(response, 503)
    }
  }
}

/** 由服务端配置绑定稳定账号；只把账号和存档写入 SQLite，关闭服务时释放数据库。 */
export function createSaveServer({ file, accounts }) {
  if (typeof file !== 'string' || !file.trim() || file === ':memory:' || file.startsWith('file:')) {
    throw new TypeError('需要持久化存档文件路径')
  }
  const identities = indexAccounts(accounts)
  const db = new DatabaseSync(file)
  try {
    const server = createServer({ headersTimeout: 5000, requestTimeout: 10000 }, saveHandler(db, identities))
    server.maxConnections = 64
    server.once('close', () => db.close())
    return server
  }
  catch (error) {
    db.close()
    throw error
  }
}

if (import.meta.main) {
  let server
  function fail() {
    server?.close()
    process.stderr.write('存档服务启动失败，请检查 WEVU_SAVE_ACCOUNTS、WEVU_SAVE_FILE 和 PORT。\n')
    process.exitCode = 1
  }
  try {
    const port = process.env.PORT ?? '8787'
    if (!/^\d{1,5}$/.test(port) || Number(port) > 65535) {
      throw new RangeError('端口无效')
    }
    server = createSaveServer({ file: process.env.WEVU_SAVE_FILE, accounts: JSON.parse(process.env.WEVU_SAVE_ACCOUNTS) })
    server.once('error', fail)
    server.listen(Number(port), '127.0.0.1', () => {
      process.stdout.write(`存档服务 http://127.0.0.1:${server.address().port}\n`)
    })
    process.once('SIGINT', () => server.close())
    process.once('SIGTERM', () => server.close())
  }
  catch {
    fail()
  }
}
