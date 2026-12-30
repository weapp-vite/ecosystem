import { describe, expect, it, vi } from 'vitest'
import uniDefault, { createUniApi, uni, UNI_COMPAT_EXPERIMENTAL } from './index'

describe('@weapp-vite/compat/uni', () => {
  it('exposes experimental flag and default uni api singleton', () => {
    expect(UNI_COMPAT_EXPERIMENTAL).toBe(true)
    expect(uniDefault).toBe(uni)
    expect(typeof createUniApi).toBe('function')
  })

  it('delegates mini-program API calls through @weapp-core/api adapter', async () => {
    const showToast = vi.fn((options?: { title?: string, success?: (res: { errMsg: string }) => void }) => {
      options?.success?.({ errMsg: 'showToast:ok' })
    })
    const api = createUniApi({
      adapter: {
        showToast,
      },
      platform: 'weapp',
    })

    const result = await api.showToast({ title: 'hello uni' })
    expect(showToast).toHaveBeenCalledTimes(1)
    expect(result).toEqual({ errMsg: 'showToast:ok' })
  })
})
