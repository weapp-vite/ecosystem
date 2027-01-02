import type { SaveCloud, SaveSnapshot, SaveValue } from './types'
import { httpOrigin } from '../httpOrigin'
import { readSaveSnapshot, readValue, validSlot } from './types'

interface Reply {
  statusCode: number
  data: unknown
}

interface RequestTask {
  abort: () => void
}

/** 只依赖微信请求的回调与取消能力，不向游戏包传递宿主类型。 */
type SaveRequest = (options: {
  url: string
  method: 'GET' | 'PUT'
  header: Record<string, string>
  data?: string
  dataType: 'json'
  redirect: 'manual'
  timeout: number
  success: (reply: Reply) => void
  fail: (error: unknown) => void
}) => RequestTask | void

const timeoutMs = 10000
const tokenPattern = /^[\w-]{24,128}$/
const accountPattern = /^[\w-]{1,64}$/

/** 先用凭据确认账号，再按服务来源和账号隔离存档。微信传入绑定后的 wx.request，网页默认使用 fetch。 */
export async function connectSaveCloud({ endpoint, token, request }: {
  endpoint: string
  token: string
  request?: SaveRequest
}): Promise<SaveCloud> {
  const origin = httpOrigin(endpoint, 'Invalid save endpoint')
  if (typeof token !== 'string' || !tokenPattern.test(token)) {
    throw new TypeError('Invalid save token')
  }

  async function send(path: string, data?: string): Promise<Reply> {
    const url = `${origin}/saves/${path}`
    const method = data === undefined ? 'GET' : 'PUT'
    const header = { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' }
    let timer: ReturnType<typeof setTimeout>
    const deadline = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, timeoutMs)
    })
    let reply: Reply | void
    try {
      let pending: Promise<Reply>
      let task: RequestTask | void | undefined
      if (request) {
        pending = new Promise((resolve, reject) => {
          task = request({ url, method, header, data, dataType: 'json', redirect: 'manual', timeout: timeoutMs, success: resolve, fail: reject })
        })
      }
      else {
        const web = globalThis
        const controller = new web.AbortController()
        task = controller
        pending = web.fetch(url, {
          method,
          headers: header,
          body: data,
          cache: 'no-store',
          credentials: 'omit',
          redirect: 'error',
          signal: controller.signal,
        }).then(async response => ({ statusCode: response.status, data: await response.json() }))
      }
      reply = await Promise.race([pending, deadline])
      if (!reply) {
        task?.abort()
      }
    }
    catch {
      // 宿主异常或 JSON 解码错误可能含有请求头、响应正文，不能透传。
      throw new Error('Save request failed')
    }
    finally {
      clearTimeout(timer!)
    }
    if (!reply) {
      throw new Error('Save request timed out')
    }
    if (reply.statusCode !== 200 && !(method === 'PUT' && reply.statusCode === 409)) {
      throw new Error('Unexpected save response status')
    }
    return reply
  }

  const { data } = await send('session')
  if (
    !data || typeof data !== 'object' || !('account' in data) || Object.keys(data).length !== 1
    || typeof data.account !== 'string' || !accountPattern.test(data.account) || data.account.includes(token)
  ) {
    throw new TypeError('Invalid save account')
  }
  return {
    scope: `${origin}#${data.account}`,
    async read(slot: string): Promise<SaveSnapshot> {
      if (!validSlot(slot)) {
        throw new TypeError('Invalid save slot')
      }
      return readSaveSnapshot((await send(slot)).data)
    },
    async write(slot: string, expected: number, value: SaveValue | null) {
      if (!validSlot(slot) || !Number.isSafeInteger(expected) || expected < 0) {
        throw new TypeError('Invalid save write')
      }
      const next = value === null ? null : readValue(value)
      const reply = await send(slot, JSON.stringify({ expected, value: next }))
      const record = readSaveSnapshot(reply.data)
      const ok = reply.statusCode === 200
      if (
        ok
          ? record.revision !== expected + 1 || record.value?.version !== next?.version || record.value?.data !== next?.data
          : record.revision === expected
      ) {
        throw new Error('Invalid save acknowledgement')
      }
      return { ok, record }
    },
  }
}
