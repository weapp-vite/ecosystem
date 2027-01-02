import { describe, expect, it, vi } from 'vitest'
import { connectSaveCloud } from './http'

type Request = NonNullable<Parameters<typeof connectSaveCloud>[0]['request']>
const endpoint = 'http://127.0.0.1:8123'
const token = 'save-test_'.repeat(3)
const session = { statusCode: 200, data: { account: 'Player_A' } }
const options = { endpoint, token }

function withSession() {
  return vi.fn<Request>().mockImplementationOnce(({ success }) => success(session))
}

describe('connectSaveCloud', () => {
  it('normalizes the account scope without a browser URL API and isolates the returned conflict from the host', async () => {
    const remote = { revision: 4, value: { version: 1, data: 'other device' } }
    const request = withSession()
      .mockImplementationOnce(({ success }) => success({ statusCode: 409, data: remote }))
      .mockImplementationOnce(({ success }) => success({ statusCode: 200, data: { revision: 5, value: null } }))
    vi.stubGlobal('URL', undefined)
    try {
      const cloud = await connectSaveCloud({ endpoint: 'HTTPS://LOCALHOST:443/', token, request })
      expect(cloud.scope).toBe('https://localhost#Player_A')
      const conflict = await cloud.write('slot-1', 3, { version: 2, data: 'local' })
      remote.value.data = 'mutated'
      expect(conflict).toEqual({ ok: false, record: { revision: 4, value: { version: 1, data: 'other device' } } })
      await expect(cloud.write('slot-1', 4, null)).resolves.toEqual({ ok: true, record: { revision: 5, value: null } })
      expect(request.mock.calls.map(([{ url, method, data }]) => [url, method, data && JSON.parse(data)])).toEqual([
        ['https://localhost/saves/session', 'GET', undefined],
        ['https://localhost/saves/slot-1', 'PUT', { expected: 3, value: { version: 2, data: 'local' } }],
        ['https://localhost/saves/slot-1', 'PUT', { expected: 4, value: null }],
      ])
      for (const [call] of request.mock.calls) {
        expect(call.header.Authorization).toBe(`Bearer ${token}`)
        expect(call.redirect).toBe('manual')
      }
    }
    finally {
      vi.unstubAllGlobals()
    }
  })

  it('rejects ambiguous origins and malformed credentials before sending the bearer header', async () => {
    const request = vi.fn<Request>()
    for (const invalid of [
      'http://localhost.example',
      'http://127.1',
      'http://[::1]',
      'https://127.0.0.1:65536',
      'https://localhost:0',
      'https://user@localhost',
      'https://localhost\\@example.com',
      'https://localhost/saves',
      'https://localhost?session',
      'https://localhost#session',
      'https://localhost\n',
    ]) {
      await expect(connectSaveCloud({ endpoint: invalid, token, request })).rejects.toThrow('Invalid save endpoint')
    }
    for (const invalid of [token.slice(0, 23), token.repeat(5), `${token}\r\n`]) {
      await expect(connectSaveCloud({ endpoint, token: invalid, request })).rejects.toThrow('Invalid save token')
    }
    expect(request).not.toHaveBeenCalled()
  })

  it('rejects non-account sessions and credentials echoed into a scope', async () => {
    for (const data of [{ account: token }, { account: 'a#b' }, { account: 'a'.repeat(65) }, { account: 'player', token }]) {
      await expect(connectSaveCloud({ ...options, request: ({ success }) => success({ statusCode: 200, data }) })).rejects.toThrow('Invalid save account')
    }
  })

  it('keeps invalid slot IDs and unsafe writes off the wire', async () => {
    const request = withSession()
    const cloud = await connectSaveCloud({ ...options, request })
    for (const slot of ['session', '../x', 'x?y', 'x'.repeat(41)]) {
      await expect(cloud.read(slot)).rejects.toThrow(TypeError)
      await expect(cloud.write(slot, 1, null)).rejects.toThrow(TypeError)
    }
    await expect(cloud.write('slot', Number.MAX_SAFE_INTEGER + 1, null)).rejects.toThrow(TypeError)
    await expect(cloud.write('slot', 1, { version: 1, data: '' })).rejects.toThrow(TypeError)
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('only handles conflicts on writes and rejects malformed snapshots or false acknowledgements', async () => {
    const record = { revision: 2, value: null }
    const malformed = { ...record, extra: true }
    const request = withSession()
      .mockImplementationOnce(({ success }) => success({ statusCode: 409, data: record }))
      .mockImplementationOnce(({ success }) => success({ statusCode: 200, data: malformed }))
      .mockImplementationOnce(({ success }) => success({ statusCode: 201, data: record }))
      .mockImplementationOnce(({ success }) => success({ statusCode: 409, data: malformed }))
      .mockImplementationOnce(({ success }) => success({ statusCode: 200, data: record }))
    const cloud = await connectSaveCloud({ ...options, request })
    await expect(cloud.read('slot')).rejects.toThrow('status')
    await expect(cloud.read('slot')).rejects.toThrow(TypeError)
    await expect(cloud.write('slot', 1, null)).rejects.toThrow('status')
    await expect(cloud.write('slot', 1, null)).rejects.toThrow(TypeError)
    await expect(cloud.write('slot', 1, { version: 1, data: 'local' })).rejects.toThrow('acknowledgement')
  })

  it('does not expose secrets from host exceptions or callbacks', async () => {
    const request = withSession()
      .mockImplementationOnce(() => {
        throw new Error(token)
      })
      .mockImplementationOnce(({ fail }) => fail({ errMsg: token }))
    const cloud = await connectSaveCloud({ ...options, request })
    await expect(cloud.read('slot')).rejects.toThrow(/^Save request failed$/)
    await expect(cloud.write('slot', 0, null)).rejects.toThrow(/^Save request failed$/)
  })

  it('stops a silent native task instead of leaving synchronization pending', async () => {
    vi.useFakeTimers()
    try {
      const abort = vi.fn()
      const request = withSession().mockReturnValue({ abort })
      const cloud = await connectSaveCloud({ ...options, request })
      const result = expect(cloud.read('slot')).rejects.toThrow('timed out')
      await vi.runAllTimersAsync()
      await result
      expect(abort).toHaveBeenCalledOnce()
    }
    finally {
      vi.useRealTimers()
    }
  })
})
