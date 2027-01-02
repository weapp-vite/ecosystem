import type { ResourceEntry, ResourceSource } from './manifest'
import { httpOrigin } from '../httpOrigin'
import { resourceText } from './manifest'

interface RequestTask {
  abort: () => void
  onHeadersReceived?: (listener: (reply: { statusCode?: number, header: Record<string, unknown> }) => void) => void
}

/** 微信统一按二进制接收，在解析 JSON 前检查字节数，不依赖宿主自动转换。 */
type ResourceRequest = (options: {
  url: string
  method: 'GET'
  dataType: 'text'
  responseType: 'arraybuffer'
  redirect: 'manual'
  timeout: number
  success: (reply: { statusCode: number, data: unknown }) => void
  fail: (error: unknown) => void
}) => RequestTask | void

const timeoutMs = 10000
const manifestLimit = 256 * 1024
const channelPattern = /^[a-z][a-z0-9_-]{0,47}$/
const hashPattern = /^[a-f\d]{64}$/

class ResourceRequestError extends Error {}

async function webBytes(response: Response, limit: number) {
  if (response.status !== 200 || response.redirected || !response.body) {
    throw new ResourceRequestError('Unexpected resource response status')
  }
  // 按解压后的实际字节计数；单块响应直接复用，多块才分配合并缓冲区。
  const reader = response.body.getReader()
  let bytes: Uint8Array | undefined
  let size = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) {
      if (!bytes) {
        throw new ResourceRequestError('Empty resource response')
      }
      return bytes.byteLength === size ? bytes : bytes.subarray(0, size)
    }
    if (size + value.byteLength > limit) {
      throw new ResourceRequestError('Resource response too large')
    }
    if (!bytes) {
      bytes = value
    }
    else {
      if (bytes.byteLength < limit) {
        const joined = new Uint8Array(limit)
        joined.set(bytes)
        bytes = joined
      }
      bytes.set(value, size)
    }
    size += value.byteLength
  }
}

async function get(url: string, limit: number, request?: ResourceRequest): Promise<Uint8Array> {
  let task: RequestTask | void | undefined
  let timer: ReturnType<typeof setTimeout>
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new ResourceRequestError('Resource request timed out')), timeoutMs)
  })
  try {
    let pending: Promise<Uint8Array>
    if (request) {
      pending = new Promise((resolve, reject) => {
        task = request({
          url,
          method: 'GET',
          dataType: 'text',
          responseType: 'arraybuffer',
          redirect: 'manual',
          timeout: timeoutMs,
          success({ statusCode, data }) {
            if (statusCode !== 200) {
              reject(new ResourceRequestError('Unexpected resource response status'))
            }
            else if (!(data instanceof ArrayBuffer) || data.byteLength > limit) {
              reject(new ResourceRequestError('Invalid resource response size or type'))
            }
            else {
              resolve(new Uint8Array(data))
            }
          },
          fail: reject,
        })
        // 微信原生请求通常一次性交付完整响应；可取得头部时提前终止超限下载。
        task?.onHeadersReceived?.(({ statusCode, header }) => {
          if (statusCode !== undefined && statusCode !== 200) {
            reject(new ResourceRequestError('Unexpected resource response status'))
          }
          else if (
            Number(header['Content-Length'] ?? header['content-length']) > limit
            && !(header['Content-Encoding'] ?? header['content-encoding'])
          ) {
            reject(new ResourceRequestError('Resource response too large'))
          }
        })
      })
    }
    else {
      const web = globalThis
      const controller = new web.AbortController()
      task = controller
      pending = web
        .fetch(url, {
          method: 'GET',
          cache: 'no-store',
          credentials: 'omit',
          redirect: 'manual',
          signal: controller.signal,
        })
        .then(response => webBytes(response, limit))
    }
    return await Promise.race([pending, deadline])
  }
  catch (error) {
    try {
      task?.abort()
    }
    catch {
      // 宿主取消失败时仍保留原始失败原因，不暴露宿主异常。
    }
    throw error instanceof ResourceRequestError ? error : new Error('Resource request failed')
  }
  finally {
    clearTimeout(timer!)
  }
}

/** 只读资源源：微信传入绑定后的 wx.request，网页默认使用 fetch。清单结构和内容摘要由资源管理器校验。 */
export function createResourceSource({
  origin,
  channel,
  request,
}: {
  origin: string
  channel: string
  request?: ResourceRequest
}): ResourceSource {
  const base = httpOrigin(origin, 'Invalid resource origin')
  if (typeof channel !== 'string' || !channelPattern.test(channel)) {
    throw new TypeError('Invalid resource channel')
  }
  return {
    async manifest(): Promise<unknown> {
      const bytes = await get(`${base}/packs/${channel}.json`, manifestLimit, request)
      try {
        return JSON.parse(resourceText(bytes))
      }
      catch {
        throw new TypeError('Invalid resource manifest JSON')
      }
    },
    async load({ sha256, bytes }: ResourceEntry) {
      if (typeof sha256 !== 'string' || !hashPattern.test(sha256) || !Number.isInteger(bytes) || bytes < 1 || bytes > 16_777_216) {
        throw new TypeError('Invalid resource hash or size')
      }
      const data = await get(`${base}/blobs/${sha256}.bin`, bytes, request)
      if (data.byteLength !== bytes) {
        throw new Error('Unexpected resource response size')
      }
      return data
    },
  }
}
