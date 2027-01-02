import type { ResourceEntry } from './manifest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createResourceSource } from './http'

type Request = NonNullable<Parameters<typeof createResourceSource>[0]['request']>
const options = { origin: 'https://ASSETS.example:443/', channel: 'level_1' }
const entry: ResourceEntry = { id: 'level', kind: 'binary', bytes: 3, sha256: 'af'.repeat(32) }
const manifest = { format: 'wevu-pack-v1', version: 1, entries: [entry] }
const payload = new Uint8Array([0, 255, 128])

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('createResourceSource', () => {
  it('keeps ambiguous origins, route injection and invalid byte budgets off the wire', async () => {
    const request = vi.fn<Request>()
    for (const origin of ['http://assets.example', 'http://127.1', 'https://user@assets.example', 'https://assets.example/x']) {
      expect(() => createResourceSource({ ...options, origin, request })).toThrow('origin')
    }
    for (const channel of ['../private', 'level?x', 'Level', 'a'.repeat(49)]) {
      expect(() => createResourceSource({ ...options, channel, request })).toThrow('channel')
    }
    const source = createResourceSource({ ...options, request })
    for (const sha256 of [entry.sha256.toUpperCase(), `../${entry.sha256}`, entry.sha256.slice(1)]) {
      await expect(source.load({ ...entry, sha256 })).rejects.toThrow(TypeError)
    }
    for (const bytes of [0, 1.5, 16777217]) {
      await expect(source.load({ ...entry, bytes })).rejects.toThrow(TypeError)
    }
    expect(request).not.toHaveBeenCalled()
  })

  it('reads a fresh pack and assembles exact byte ranges from an uncredentialed web stream', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json(manifest))
      .mockResolvedValueOnce(new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(payload.subarray(0, 1))
          controller.enqueue(payload.subarray(1))
          controller.close()
        },
      })))
    vi.stubGlobal('fetch', fetch)
    const source = createResourceSource(options)
    await expect(source.manifest()).resolves.toEqual(manifest)
    await expect(source.load(entry)).resolves.toEqual(payload)
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      'https://assets.example/packs/level_1.json',
      `https://assets.example/blobs/${entry.sha256}.bin`,
    ])
    for (const [, init] of fetch.mock.calls) {
      expect(init).toMatchObject({ method: 'GET', credentials: 'omit', cache: 'no-store', redirect: 'manual' })
    }
  })

  it('rejects redirects, truncation and overflow even when the announced length is smaller', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 302 }))
      .mockResolvedValueOnce(new Response(payload.slice(1)))
      .mockResolvedValueOnce(new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(payload)
          controller.enqueue(new Uint8Array([1]))
        },
      }), { headers: { 'Content-Length': '3' } }))
    vi.stubGlobal('fetch', fetch)
    const source = createResourceSource(options)
    await expect(source.manifest()).rejects.toThrow('status')
    await expect(source.load(entry)).rejects.toThrow('size')
    await expect(source.load(entry)).rejects.toThrow('too large')
    expect(fetch.mock.calls[2][1]?.signal?.aborted).toBe(true)
  })

  it('uses raw wx bytes without URL or TextDecoder and leaves schema validation to the manager', async () => {
    const json = { name: '关卡%20' }
    const request = vi.fn<Request>()
      .mockImplementationOnce(({ success }) => success({ statusCode: 200, data: new TextEncoder().encode(JSON.stringify(json)).buffer }))
      .mockImplementationOnce(({ success }) => success({ statusCode: 200, data: payload.buffer }))
    vi.stubGlobal('URL', undefined)
    vi.stubGlobal('TextDecoder', undefined)
    const source = createResourceSource({ ...options, origin: 'http://127.0.0.1:8123/', request })
    await expect(source.manifest()).resolves.toEqual(json)
    await expect(source.load(entry)).resolves.toEqual(payload)
    expect(request.mock.calls.map(([{ url }]) => url)).toEqual([
      'http://127.0.0.1:8123/packs/level_1.json',
      `http://127.0.0.1:8123/blobs/${entry.sha256}.bin`,
    ])
    for (const [call] of request.mock.calls) {
      expect(call).toMatchObject({ method: 'GET', redirect: 'manual', responseType: 'arraybuffer' })
    }
  })

  it('rejects oversized or malformed wx manifests before exposing any host data', async () => {
    const padded = new TextEncoder().encode(`{}${' '.repeat(256 * 1024)}`)
    const request = vi.fn<Request>()
      .mockImplementationOnce(({ success }) => success({ statusCode: 200, data: padded.buffer }))
      .mockImplementationOnce(({ success }) => success({ statusCode: 200, data: new Uint8Array([34, 255, 34]).buffer }))
      .mockImplementationOnce(({ success }) => success({ statusCode: 200, data: new TextEncoder().encode('private body').buffer }))
      .mockImplementationOnce(({ success }) => success({ statusCode: 206, data: payload.buffer }))
      .mockImplementationOnce(({ fail }) => fail(new Error('private error')))
    const source = createResourceSource({ ...options, request })
    await expect(source.manifest()).rejects.toThrow('size')
    await expect(source.manifest()).rejects.toThrow('Invalid resource manifest JSON')
    await expect(source.manifest()).rejects.toThrow(/^Invalid resource manifest JSON$/)
    await expect(source.load(entry)).rejects.toThrow('status')
    await expect(source.load(entry)).rejects.toThrow(/^Resource request failed$/)
  })

  it('aborts oversized wx downloads from headers before the host delivers a body', async () => {
    const abort = vi.fn()
    const source = createResourceSource({
      ...options,
      request: () => ({ abort, onHeadersReceived: listener => listener({ header: { 'content-length': '4' } }) }),
    })
    await expect(source.load(entry)).rejects.toThrow('too large')
    expect(abort).toHaveBeenCalledOnce()
  })

  it('ends both a silent wx request and a stalled web response body at the deadline', async () => {
    vi.useFakeTimers()
    const abort = vi.fn()
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response(new ReadableStream()))
    vi.stubGlobal('fetch', fetch)
    const native = createResourceSource({ ...options, request: () => ({ abort }) })
    const web = createResourceSource(options)
    const nativeResult = expect(native.manifest()).rejects.toThrow('timed out')
    const webResult = expect(web.load(entry)).rejects.toThrow('timed out')
    await vi.runAllTimersAsync()
    await Promise.all([nativeResult, webResult])
    expect(abort).toHaveBeenCalledOnce()
    expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(true)
  })
})
