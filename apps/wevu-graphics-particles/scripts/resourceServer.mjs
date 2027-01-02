import { hash } from 'node:crypto'
import { closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, resolve } from 'node:path'

const identifier = /^[a-z][a-z0-9_-]{0,47}$/
const extensions = {
  '.json': 'json',
  '.bin': 'binary',
  '.png': 'image',
  '.jpg': 'image',
  '.jpeg': 'image',
  '.webp': 'image',
  '.glb': 'model',
  '.mp3': 'audio',
  '.wav': 'audio',
  '.ogg': 'audio',
}
const kinds = new Set(Object.values(extensions))
const redirect = '?_wx_redirect=manual'
const encoder = new TextEncoder()

function checkPack(version, entries) {
  if (!Number.isSafeInteger(version) || version < 1) {
    throw new RangeError('资源包版本必须是正安全整数')
  }
  if (!Array.isArray(entries) || entries.length < 1 || entries.length > 512) {
    throw new RangeError('资源包需要 1 到 512 个资源')
  }
}

function addId(ids, id) {
  if (typeof id !== 'string' || !identifier.test(id) || ids.has(id)) {
    throw new TypeError('资源标识无效或重复')
  }
  ids.add(id)
}

function checkSize(bytes) {
  if (bytes < 1 || bytes > 16777216) {
    throw new RangeError('资源大小必须在 1 字节到 16 MiB 之间')
  }
}

function readData(path) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile()) {
      throw new TypeError('只允许普通资源文件')
    }
    checkSize(stat.size)
    const data = readFileSync(fd)
    if (data.byteLength !== stat.size) {
      throw new Error('读取时资源大小发生变化')
    }
    return data
  }
  finally {
    closeSync(fd)
  }
}

/** 同步读取单层数据目录；每个文件名由唯一资源标识和允许的扩展名组成。 */
export function readResourcePack(directory, version) {
  if (typeof directory !== 'string' || !directory) {
    throw new TypeError('需要资源目录路径')
  }
  const root = resolve(directory)
  if (!lstatSync(root).isDirectory()) {
    throw new TypeError('需要非符号链接的资源目录')
  }
  const files = readdirSync(root, { withFileTypes: true })
  checkPack(version, files)
  const ids = new Set()
  const entries = files.map((file) => {
    const ext = extname(file.name)
    if (!file.isFile() || !Object.hasOwn(extensions, ext)) {
      throw new TypeError('不支持的资源文件')
    }
    const id = file.name.slice(0, -ext.length)
    addId(ids, id)
    return { id, kind: extensions[ext], data: readData(join(root, file.name)) }
  })
  entries.sort((a, b) => a.id < b.id ? -1 : 1)
  return { version, entries }
}

function indexPack(routes, channel, { version, entries }) {
  checkPack(version, entries)
  const ids = new Set()
  const manifest = { format: 'wevu-pack-v1', version, entries: [] }
  for (const { id, kind, data } of entries) {
    addId(ids, id)
    if (!kinds.has(kind) || !(data instanceof Uint8Array)) {
      throw new TypeError('资源类型或数据无效')
    }
    checkSize(data.byteLength)
    // 先脱离调用方的可变视图，确保摘要与实际发出的字节一致。
    const body = new Uint8Array(data)
    const sha256 = hash('sha256', body)
    const path = `/blobs/${sha256}.bin`
    if (!routes.has(path)) {
      routes.set(path, { type: 'application/octet-stream', body })
    }
    manifest.entries.push({ id, kind, bytes: body.byteLength, sha256 })
  }
  routes.set(`/packs/${channel}.json`, {
    type: 'application/json; charset=utf-8',
    body: encoder.encode(JSON.stringify(manifest)),
  })
}

/** 创建只读资源快照；调用方负责监听和关闭，所有频道共享按摘要寻址的数据。 */
export function createResourceServer(channels) {
  if (
    !channels
    || typeof channels !== 'object'
    || (Object.getPrototypeOf(channels) !== Object.prototype && Object.getPrototypeOf(channels) !== null)
  ) {
    throw new TypeError('需要频道与资源包的映射')
  }
  const routes = new Map()
  for (const [channel, pack] of Object.entries(channels)) {
    if (!identifier.test(channel)) {
      throw new TypeError('资源频道无效')
    }
    indexPack(routes, channel, pack)
  }
  if (!routes.size) {
    throw new TypeError('缺少资源频道')
  }

  return createServer({ headersTimeout: 5000, requestTimeout: 10000 }, (request, response) => {
    // 只剥离微信追加的一次固定标记，不解码或归一化请求路径。
    const { url } = request
    const route = routes.get(url.endsWith(redirect) ? url.slice(0, -redirect.length) : url)
    response.setHeader('Cache-Control', 'no-store')
    response.setHeader('X-Content-Type-Options', 'nosniff')
    if (!route) {
      response.writeHead(404).end()
    }
    else if (request.method !== 'GET') {
      response.writeHead(405, { Allow: 'GET' }).end()
    }
    else {
      response.writeHead(200, { 'Content-Type': route.type, 'Content-Length': route.body.byteLength })
      response.end(route.body)
    }
  })
}
