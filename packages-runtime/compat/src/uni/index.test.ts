import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as wevu from 'wevu'
import uniDefault, {
  createUniApi,
  installUniGlobal,
  onAddToFavorites,
  onBackPress,
  onError,
  onExit,
  onHide,
  onInit,
  onLaunch,
  onLoad,
  onNavigationBarButtonTap,
  onNavigationBarSearchInputChanged,
  onNavigationBarSearchInputClicked,
  onNavigationBarSearchInputConfirmed,
  onPageNotFound,
  onPageScroll,
  onPullDownRefresh,
  onReachBottom,
  onReady,
  onResize,
  onSaveExitState,
  onShareAppMessage,
  onShareTimeline,
  onShow,
  onTabItemTap,
  onThemeChange,
  onUnhandledRejection,
  onUnload,
  resetUniLifecycleWarnings,
  uni,
  UNI_COMPAT_EXPERIMENTAL,
} from './index'

describe('@weapp-vite/compat/uni', () => {
  beforeEach(() => {
    resetUniLifecycleWarnings()
  })

  afterEach(() => {
    wevu.setCurrentInstance(undefined)
    vi.restoreAllMocks()
  })

  it('exposes experimental flag, default uni singleton, and factory', () => {
    expect(UNI_COMPAT_EXPERIMENTAL).toBe(true)
    expect(uniDefault).toBe(uni)
    expect(typeof createUniApi).toBe('function')
    expect(typeof installUniGlobal).toBe('function')
  })

  describe('lifecycle hooks', () => {
    it('re-exports native wevu lifecycle hooks directly', () => {
      expect(onLaunch).toBe(wevu.onLaunch)
      expect(onShow).toBe(wevu.onShow)
      expect(onHide).toBe(wevu.onHide)
      expect(onError).toBe(wevu.onError)
      expect(onPageNotFound).toBe(wevu.onPageNotFound)
      expect(onUnhandledRejection).toBe(wevu.onUnhandledRejection)
      expect(onThemeChange).toBe(wevu.onThemeChange)
      expect(onLoad).toBe(wevu.onLoad)
      expect(onReady).toBe(wevu.onReady)
      expect(onUnload).toBe(wevu.onUnload)
      expect(onPullDownRefresh).toBe(wevu.onPullDownRefresh)
      expect(onReachBottom).toBe(wevu.onReachBottom)
      expect(onPageScroll).toBe(wevu.onPageScroll)
      expect(onShareAppMessage).toBe(wevu.onShareAppMessage)
      expect(onShareTimeline).toBe(wevu.onShareTimeline)
      expect(onResize).toBe(wevu.onResize)
      expect(onTabItemTap).toBe(wevu.onTabItemTap)
      expect(onAddToFavorites).toBe(wevu.onAddToFavorites)
      expect(onSaveExitState).toBe(wevu.onSaveExitState)
    })

    it('registers and dispatches page/app hooks and forwards onInit to onLoad inside wevu setup', () => {
      const instance = {} as any
      wevu.setCurrentInstance(instance)

      const calls: Array<[string, any]> = []
      onLaunch(opt => calls.push(['onLaunch', opt]))
      onInit((query) => {
        calls.push(['onInit', query])
      })
      onLoad((query) => {
        calls.push(['onLoad', query])
      })
      onShow(() => calls.push(['onShow', undefined]))
      onReady(() => calls.push(['onReady', undefined]))
      onHide(() => calls.push(['onHide', undefined]))
      onUnload(() => calls.push(['onUnload', undefined]))
      onPullDownRefresh(() => {
        calls.push(['onPullDownRefresh', undefined])
      })
      onReachBottom(() => {
        calls.push(['onReachBottom', undefined])
      })
      onPageScroll(opt => calls.push(['onPageScroll', opt]))
      onResize(opt => calls.push(['onResize', opt]))
      onTabItemTap(opt => calls.push(['onTabItemTap', opt]))
      onError(err => calls.push(['onError', err]))
      onPageNotFound(opt => calls.push(['onPageNotFound', opt]))
      onShareAppMessage(() => ({ title: 'uni share' }))
      onShareTimeline(() => ({ title: 'uni timeline' }))
      onAddToFavorites(() => ({ title: 'uni fav' }))

      wevu.callHookList(instance, 'onLaunch', [{ scene: 1001 }])
      wevu.callHookList(instance, 'onLoad', [{ id: '42' }])
      wevu.callHookList(instance, 'onShow')
      wevu.callHookList(instance, 'onReady')
      wevu.callHookList(instance, 'onPageScroll', [{ scrollTop: 120 }])
      wevu.callHookList(instance, 'onPullDownRefresh')
      wevu.callHookList(instance, 'onReachBottom')
      wevu.callHookList(instance, 'onResize', [{ size: { windowWidth: 375, windowHeight: 667 } }])
      wevu.callHookList(instance, 'onTabItemTap', [{ index: 0, pagePath: 'pages/index/index', text: '首页' }])
      wevu.callHookList(instance, 'onError', ['boom'])
      wevu.callHookList(instance, 'onPageNotFound', [{ path: 'pages/missing' }])
      wevu.callHookList(instance, 'onHide')
      wevu.callHookList(instance, 'onUnload')

      expect(calls).toEqual([
        ['onLaunch', { scene: 1001 }],
        ['onInit', { id: '42' }],
        ['onLoad', { id: '42' }],
        ['onShow', undefined],
        ['onReady', undefined],
        ['onPageScroll', { scrollTop: 120 }],
        ['onPullDownRefresh', undefined],
        ['onReachBottom', undefined],
        ['onResize', { size: { windowWidth: 375, windowHeight: 667 } }],
        ['onTabItemTap', { index: 0, pagePath: 'pages/index/index', text: '首页' }],
        ['onError', 'boom'],
        ['onPageNotFound', { path: 'pages/missing' }],
        ['onHide', undefined],
        ['onUnload', undefined],
      ])
      expect(wevu.callHookReturn(instance, 'onShareAppMessage', [{ from: 'button' }])).toEqual({ title: 'uni share' })
      expect(wevu.callHookReturn(instance, 'onShareTimeline')).toEqual({ title: 'uni timeline' })
      expect(wevu.callHookReturn(instance, 'onAddToFavorites', [{ webviewUrl: '' }])).toEqual({ title: 'uni fav' })
    })

    it('provides safe no-op fallback and one-time warning for uni-only hooks', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

      expect(() => {
        onBackPress(() => true)
        onBackPress(() => false)
        onNavigationBarButtonTap(() => {})
        onNavigationBarSearchInputChanged(() => {})
        onNavigationBarSearchInputConfirmed(() => {})
        onNavigationBarSearchInputClicked(() => {})
        onExit(() => {})
      }).not.toThrow()

      expect(warnSpy).toHaveBeenCalledTimes(6)
      expect(warnSpy.mock.calls[0]?.[0]).toContain('onBackPress')
      expect(warnSpy.mock.calls[1]?.[0]).toContain('onNavigationBarButtonTap')

      resetUniLifecycleWarnings()
      onBackPress(() => true)
      expect(warnSpy).toHaveBeenCalledTimes(7)
    })
  })

  describe('createUniApi and uni extensions', () => {
    it('delegates Promise and callback async mini-program API calls through @weapp-core/api', async () => {
      const showToast = vi.fn((options?: { title?: string, success?: (res: { errMsg: string }) => void }) => {
        options?.success?.({ errMsg: 'showToast:ok' })
      })
      const request = vi.fn((options?: { url: string, success?: (res: { statusCode: number, data: any }) => void }) => {
        options?.success?.({ statusCode: 200, data: { url: options.url } })
        return { abort: vi.fn() }
      })
      const navigateTo = vi.fn((options?: { url: string, success?: (res: { errMsg: string }) => void }) => {
        options?.success?.({ errMsg: 'navigateTo:ok' })
      })

      const api = createUniApi({
        adapter: {
          showToast,
          request,
          navigateTo,
        },
        platform: 'weapp',
      })

      const toastRes = await api.showToast({ title: 'hello uni' })
      expect(showToast).toHaveBeenCalledTimes(1)
      expect(toastRes).toEqual({ errMsg: 'showToast:ok' })

      const reqRes = await api.request({ url: 'https://example.com/api' })
      expect(request).toHaveBeenCalledTimes(1)
      expect(reqRes).toEqual({ statusCode: 200, data: { url: 'https://example.com/api' } })

      const cbSuccess = vi.fn()
      api.navigateTo({ url: '/pages/detail/index', success: cbSuccess })
      expect(navigateTo).toHaveBeenCalledTimes(1)
      expect(cbSuccess).toHaveBeenCalledWith({ errMsg: 'navigateTo:ok' })
    })

    it('supports sync APIs, createSelectorQuery, safeAreaInsets enrichment, upx2px, and getLocale', () => {
      const storage = new Map<string, any>()
      const selectorQuery = { select: vi.fn(), exec: vi.fn() }
      const api = createUniApi({
        adapter: {
          getSystemInfoSync: () => ({
            windowWidth: 375,
            windowHeight: 812,
            screenWidth: 375,
            screenHeight: 812,
            language: 'zh_CN',
            safeArea: { top: 44, bottom: 778, left: 0, right: 375 },
          }),
          createSelectorQuery: () => selectorQuery,
          setStorageSync: (key: string, value: any) => storage.set(key, value),
          getStorageSync: (key: string) => storage.get(key),
        },
        platform: 'weapp',
      })

      const sysInfo = api.getSystemInfoSync() as any
      expect(sysInfo.windowWidth).toBe(375)
      expect(sysInfo.safeAreaInsets).toEqual({
        top: 44,
        bottom: 34,
        left: 0,
        right: 0,
      })

      const winInfo = api.getWindowInfo() as any
      expect(winInfo.safeAreaInsets).toEqual({
        top: 44,
        bottom: 34,
        left: 0,
        right: 0,
      })

      expect(api.upx2px(750)).toBe(375)
      expect(api.rpx2px(100)).toBe(50)
      expect(api.getLocale()).toBe('zh-Hans')
      expect(api.createSelectorQuery()).toBe(selectorQuery)

      api.setStorageSync('token', 'abc')
      expect(api.getStorageSync('token')).toBe('abc')
    })

    it('supports uni.$on / $once / $off / $emit event bus in isolation per instance', () => {
      const apiA = createUniApi({ adapter: {}, platform: 'weapp' })
      const apiB = createUniApi({ adapter: {}, platform: 'weapp' })

      const onHandler = vi.fn()
      const onceHandler = vi.fn()
      const otherHandler = vi.fn()

      apiA.$on('refresh', onHandler)
      apiA.$once('refresh', onceHandler)
      apiB.$on('refresh', otherHandler)

      apiA.$emit('refresh', 1, 'a')
      apiA.$emit('refresh', 2, 'b')

      expect(onHandler).toHaveBeenCalledTimes(2)
      expect(onHandler).toHaveBeenNthCalledWith(1, 1, 'a')
      expect(onHandler).toHaveBeenNthCalledWith(2, 2, 'b')
      expect(onceHandler).toHaveBeenCalledTimes(1)
      expect(otherHandler).not.toHaveBeenCalled()

      apiA.$off('refresh', onHandler)
      apiA.$emit('refresh', 3)
      expect(onHandler).toHaveBeenCalledTimes(2)

      apiA.$on('a', onHandler)
      apiA.$on('b', onHandler)
      apiA.$off()
      apiA.$emit('a')
      apiA.$emit('b')
      expect(onHandler).toHaveBeenCalledTimes(2)
    })

    it('normalizes locale variants and delegates native upx2px when available', () => {
      const apiHant = createUniApi({
        adapter: {
          getAppBaseInfo: () => ({ language: 'zh_TW' }),
          upx2px: (v: number) => v * 2,
        },
        platform: 'weapp',
      })
      expect(apiHant.getLocale()).toBe('zh-Hant')
      expect(apiHant.upx2px(10)).toBe(20)

      const apiEn = createUniApi({
        adapter: {
          getLocale: () => 'en_US',
        },
        platform: 'weapp',
      })
      expect(apiEn.getLocale()).toBe('en')
    })
  })

  describe('installUniGlobal', () => {
    it('attaches uni onto target object when missing and preserves existing uni unless forced', () => {
      const target: Record<string, any> = {}
      const installed = installUniGlobal({ target })
      expect(installed).toBe(uni)
      expect(target.uni).toBe(uni)

      const custom = createUniApi({ adapter: {}, platform: 'weapp' })
      const kept = installUniGlobal({ target, instance: custom })
      expect(kept).toBe(uni)
      expect(target.uni).toBe(uni)

      const replaced = installUniGlobal({ target, instance: custom, force: true })
      expect(replaced).toBe(custom)
      expect(target.uni).toBe(custom)
    })

    it('avoids self-recursion when globalThis.uni is installed without an underlying wx host, and resolves wx once present', async () => {
      const g = globalThis as Record<string, any>
      const prevUni = g.uni
      const prevWx = g.wx
      try {
        delete g.uni
        delete g.wx

        const localUni = createUniApi()
        installUniGlobal({ instance: localUni })
        expect(g.uni).toBe(localUni)

        await expect(localUni.showToast({ title: 'no host' })).rejects.toThrow('未检测到小程序宿主 API')

        const failCb = vi.fn()
        const completeCb = vi.fn()
        localUni.showToast({ title: 'cb', fail: failCb, complete: completeCb })
        expect(failCb).toHaveBeenCalledTimes(1)
        expect(completeCb).toHaveBeenCalledTimes(1)

        const showToast = vi.fn((opt?: { success?: (res: { errMsg: string }) => void }) => {
          opt?.success?.({ errMsg: 'showToast:ok' })
        })
        g.wx = { showToast }

        const res = await localUni.showToast({ title: 'now wx exists' })
        expect(showToast).toHaveBeenCalledTimes(1)
        expect(res).toEqual({ errMsg: 'showToast:ok' })
      }
      finally {
        if (prevUni === undefined) {
          delete g.uni
        }
        else {
          g.uni = prevUni
        }
        if (prevWx === undefined) {
          delete g.wx
        }
        else {
          g.wx = prevWx
        }
      }
    })
  })
})
