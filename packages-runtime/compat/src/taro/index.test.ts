import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Taro, {
  canIUse,
  canvasToTempFilePath,
  clearPreloadData,
  createOffscreenCanvas,
  createSelectorQuery,
  createTaroLifecycleRegistry,
  ENV_TYPE,
  eventCenter,
  Events,
  getActiveLifecycleRegistry,
  getCurrentInstance,
  getCurrentPages,
  getEnv,
  getPreloadData,
  getStorageSync,
  getSystemInfoSync,
  navigateTo,
  nextTick,
  preload,
  pxTransform,
  request,
  resetActiveLifecycleRegistry,
  resetCurrentRouter,
  setActiveLifecycleRegistry,
  setCurrentInstance,
  setCurrentRouter,
  showToast,
  taroApi,
  TaroLifecycleContext,
  TaroRouterContext,
  useDidHide,
  useDidShow,
  useLaunch,
  useLoad,
  usePageScroll,
  usePullDownRefresh,
  useReachBottom,
  useReady,
  useRouter,
  useShareAppMessage,
  useShareTimeline,
  useUnload,
} from './index'

const MANAGED_GLOBALS = [
  'wx',
  'swan',
  'my',
  'tt',
  'qq',
  'jd',
  'xhs',
  'window',
  'document',
  'getCurrentPages',
  'getApp',
  '__WEAPP_TARO_PLATFORM__',
  '__WEAPP_TARO_DESIGN_WIDTH__',
] as const

const savedGlobals = new Map<string, { existed: boolean, value: unknown }>()

function clearManagedGlobals() {
  const globalRecord = globalThis as Record<string, unknown>
  for (const key of MANAGED_GLOBALS) {
    delete globalRecord[key]
  }
}

beforeEach(() => {
  const globalRecord = globalThis as Record<string, unknown>
  for (const key of MANAGED_GLOBALS) {
    savedGlobals.set(key, {
      existed: Object.prototype.hasOwnProperty.call(globalRecord, key),
      value: globalRecord[key],
    })
  }
  clearManagedGlobals()
  taroApi.setAdapter(undefined)
  eventCenter.off()
  resetCurrentRouter()
  clearPreloadData()
  resetActiveLifecycleRegistry()
})

afterEach(() => {
  const globalRecord = globalThis as Record<string, unknown>
  for (const key of MANAGED_GLOBALS) {
    const saved = savedGlobals.get(key)
    if (saved?.existed) {
      globalRecord[key] = saved.value
    }
    else {
      delete globalRecord[key]
    }
  }
  taroApi.setAdapter(undefined)
  eventCenter.off()
  resetCurrentRouter()
  clearPreloadData()
  resetActiveLifecycleRegistry()
})

describe('env (ENV_TYPE & getEnv)', () => {
  it('detects all supported mini-program runtime globals', () => {
    const globalRecord = globalThis as Record<string, unknown>
    const cases: Array<[string, string]> = [
      ['wx', ENV_TYPE.WEAPP],
      ['swan', ENV_TYPE.SWAN],
      ['my', ENV_TYPE.ALIPAY],
      ['tt', ENV_TYPE.TT],
      ['qq', ENV_TYPE.QQ],
      ['jd', ENV_TYPE.JD],
      ['xhs', ENV_TYPE.XHS],
    ]

    for (const [globalKey, expectedEnv] of cases) {
      clearManagedGlobals()
      globalRecord[globalKey] = {}
      expect(getEnv()).toBe(expectedEnv)
      expect(Taro.getEnv()).toBe(expectedEnv)
    }
  })

  it('detects WEB when window and document exist without mini-program globals', () => {
    const globalRecord = globalThis as Record<string, unknown>
    globalRecord.window = {}
    globalRecord.document = {}
    expect(getEnv()).toBe(ENV_TYPE.WEB)
  })

  it('prioritizes __WEAPP_TARO_PLATFORM__ override over detected globals', () => {
    const globalRecord = globalThis as Record<string, unknown>
    globalRecord.wx = {}
    globalRecord.__WEAPP_TARO_PLATFORM__ = 'alipay'
    expect(getEnv()).toBe(ENV_TYPE.ALIPAY)

    globalRecord.__WEAPP_TARO_PLATFORM__ = 'WEB'
    expect(getEnv()).toBe(ENV_TYPE.WEB)

    globalRecord.__WEAPP_TARO_PLATFORM__ = 'harmony'
    expect(getEnv()).toBe(ENV_TYPE.HARMONY)

    globalRecord.__WEAPP_TARO_PLATFORM__ = 'rn'
    expect(getEnv()).toBe(ENV_TYPE.RN)
  })

  it('falls back to WEAPP when no runtime global is present', () => {
    expect(getEnv()).toBe(ENV_TYPE.WEAPP)
  })
})

describe('events (Events & eventCenter)', () => {
  it('supports on, trigger, context binding, and space-separated event names', () => {
    const bus = new Events()
    const received: Array<{ ctx: unknown, args: unknown[] }> = []
    const ctx = { id: 'ctx-1' }

    function handler(this: unknown, ...args: unknown[]) {
      received.push({ ctx: this, args })
    }

    bus.on('foo bar', handler, ctx)
    expect(bus.trigger('foo', 1, 'a')).toBe(true)
    expect(bus.trigger('bar', 2)).toBe(true)
    expect(bus.trigger('unknown')).toBe(false)

    expect(received).toEqual([
      { ctx, args: [1, 'a'] },
      { ctx, args: [2] },
    ])
  })

  it('supports once and off (by listener, by event, and clear all)', () => {
    const onceSpy = vi.fn()
    const onSpy = vi.fn()

    eventCenter.once('notify', onceSpy)
    eventCenter.on('notify', onSpy)

    expect(eventCenter.trigger('notify', 'first')).toBe(true)
    expect(eventCenter.trigger('notify', 'second')).toBe(true)

    expect(onceSpy).toHaveBeenCalledTimes(1)
    expect(onceSpy).toHaveBeenCalledWith('first')
    expect(onSpy).toHaveBeenCalledTimes(2)

    // 支持在触发前移除 once 监听器
    const removedBeforeTrigger = vi.fn()
    eventCenter.once('cancel-me', removedBeforeTrigger)
    eventCenter.off('cancel-me', removedBeforeTrigger)
    expect(eventCenter.trigger('cancel-me')).toBe(false)
    expect(removedBeforeTrigger).not.toHaveBeenCalled()

    // 移除全部监听器
    eventCenter.off()
    expect(eventCenter.trigger('notify', 'third')).toBe(false)
    expect(Taro.eventCenter).toBe(eventCenter)
  })
})

describe('utils (pxTransform, nextTick, getCurrentPages)', () => {
  it('converts px to rpx with default 750 and NutUI 375 designWidth', () => {
    expect(pxTransform(100)).toBe('100rpx')
    expect(pxTransform(100, 375)).toBe('200rpx')
    expect(pxTransform(18.75, 375)).toBe('37.5rpx')
    expect(Taro.pxTransform(50, 375)).toBe('100rpx')
  })

  it('reads __WEAPP_TARO_DESIGN_WIDTH__ and handles WEB boundary', () => {
    const globalRecord = globalThis as Record<string, unknown>
    globalRecord.__WEAPP_TARO_DESIGN_WIDTH__ = 375
    expect(pxTransform(100)).toBe('200rpx')

    globalRecord.__WEAPP_TARO_PLATFORM__ = 'web'
    expect(pxTransform(100)).toBe('100px')
  })

  it('executes nextTick via microtask fallback and wx.nextTick when available', async () => {
    const order: string[] = []
    const pending = nextTick(() => {
      order.push('microtask')
    })
    order.push('sync')
    await pending
    expect(order).toEqual(['sync', 'microtask'])

    const wxNextTick = vi.fn((cb: () => void) => cb())
    ;(globalThis as Record<string, unknown>).wx = { nextTick: wxNextTick }
    const cb = vi.fn()
    await Taro.nextTick(cb)
    expect(wxNextTick).toHaveBeenCalledTimes(1)
    expect(cb).toHaveBeenCalledTimes(1)
  })

  it('safely wraps global getCurrentPages', () => {
    expect(getCurrentPages()).toEqual([])

    const mockPages = [{ route: 'pages/index/index' }]
    ;(globalThis as Record<string, unknown>).getCurrentPages = () => mockPages
    expect(getCurrentPages()).toBe(mockPages)
    expect(Taro.getCurrentPages()).toBe(mockPages)
  })
})

describe('router (useRouter, getCurrentInstance, preload)', () => {
  it('resolves router from setCurrentRouter bridge and preload data', () => {
    setCurrentRouter({
      path: '/pages/detail/index',
      params: { id: '42' },
      scene: 1001,
    })
    preload('item', { title: 'Demo' })
    preload({ source: 'home' })

    const router = useRouter<{ id?: string }>()
    expect(router.path).toBe('/pages/detail/index')
    expect(router.params).toEqual({ id: '42' })
    expect(router.scene).toBe(1001)
    expect(router.preload).toEqual({
      item: { title: 'Demo' },
      source: 'home',
    })
    expect(getPreloadData()).toEqual({
      item: { title: 'Demo' },
      source: 'home',
    })
    expect(TaroRouterContext).toBeDefined()
  })

  it('derives router and instance from global getApp and getCurrentPages', () => {
    const mockApp = { globalData: { token: 'abc' } }
    const mockPage = { route: 'pages/home/index', options: { tab: 'hot', count: 3 } }
    const globalRecord = globalThis as Record<string, unknown>
    globalRecord.getApp = () => mockApp
    globalRecord.getCurrentPages = () => [mockPage]

    preload('from', 'banner')
    const instance = getCurrentInstance()
    expect(instance.app).toBe(mockApp)
    expect(instance.page).toBe(mockPage)
    expect(instance.router).toEqual({
      path: '/pages/home/index',
      params: { tab: 'hot', count: '3' },
      preload: { from: 'banner' },
    })
    expect(instance.preloadData).toEqual({ from: 'banner' })

    // 验证 setCurrentInstance 覆写能力
    setCurrentInstance({ page: { custom: true } })
    expect(Taro.getCurrentInstance().page).toEqual({ custom: true })
  })
})

describe('hooks (Taro lifecycle registration)', () => {
  it('registers and triggers all Taro lifecycle hooks via registry', () => {
    const registry = createTaroLifecycleRegistry()
    setActiveLifecycleRegistry(registry)
    expect(getActiveLifecycleRegistry()).toBe(registry)
    expect(TaroLifecycleContext).toBeDefined()

    const launchSpy = vi.fn()
    const loadSpy = vi.fn()
    const readySpy = vi.fn()
    const showSpy = vi.fn()
    const hideSpy = vi.fn()
    const unloadSpy = vi.fn()
    const pullDownSpy = vi.fn()
    const reachBottomSpy = vi.fn()
    const pageScrollSpy = vi.fn()
    const shareAppSpy = vi.fn(() => ({ title: 'Share Title', path: '/pages/index/index' }))
    const shareTimelineSpy = vi.fn(() => ({ title: 'Timeline Title', query: 'a=1' }))

    useLaunch(launchSpy)
    useLoad(loadSpy)
    useReady(readySpy)
    useDidShow(showSpy)
    useDidHide(hideSpy)
    useUnload(unloadSpy)
    usePullDownRefresh(pullDownSpy)
    useReachBottom(reachBottomSpy)
    usePageScroll(pageScrollSpy)
    useShareAppMessage(shareAppSpy)
    useShareTimeline(shareTimelineSpy)

    registry.trigger('onLaunch', { scene: 1001 })
    registry.trigger('onLoad', { id: '99' })
    registry.trigger('onReady')
    registry.trigger('onShow')
    registry.trigger('onHide')
    registry.trigger('onUnload')
    registry.trigger('onPullDownRefresh')
    registry.trigger('onReachBottom')
    registry.trigger('onPageScroll', { scrollTop: 120 })
    const shareAppRes = registry.trigger('onShareAppMessage', { from: 'menu' })
    const shareTimelineRes = registry.trigger('onShareTimeline')

    expect(launchSpy).toHaveBeenCalledWith({ scene: 1001 })
    expect(loadSpy).toHaveBeenCalledWith({ id: '99' })
    expect(readySpy).toHaveBeenCalledTimes(1)
    expect(showSpy).toHaveBeenCalledTimes(1)
    expect(hideSpy).toHaveBeenCalledTimes(1)
    expect(unloadSpy).toHaveBeenCalledTimes(1)
    expect(pullDownSpy).toHaveBeenCalledTimes(1)
    expect(reachBottomSpy).toHaveBeenCalledTimes(1)
    expect(pageScrollSpy).toHaveBeenCalledWith({ scrollTop: 120 })
    expect(shareAppRes).toEqual([{ title: 'Share Title', path: '/pages/index/index' }])
    expect(shareTimelineRes).toEqual([{ title: 'Timeline Title', query: 'a=1' }])
  })
})

describe('api (createWeapi-backed multi-platform APIs & default Taro proxy)', () => {
  it('supports Promise and callback styles on mocked wx global', async () => {
    const mockRequest = vi.fn((options: { url: string, success?: (res: any) => void, complete?: (res: any) => void }) => {
      const res = { statusCode: 200, data: { ok: true, url: options.url } }
      options.success?.(res)
      options.complete?.(res)
    })
    const mockShowToast = vi.fn((options: { title: string, success?: (res: any) => void, complete?: (res: any) => void }) => {
      const res = { errMsg: 'showToast:ok' }
      options.success?.(res)
      options.complete?.(res)
    })
    const mockNavigateTo = vi.fn((options: { url: string, success?: (res: any) => void }) => {
      options.success?.({ errMsg: 'navigateTo:ok' })
    })
    const mockGetStorageSync = vi.fn((key: string) => `val:${key}`)
    const mockGetSystemInfoSync = vi.fn(() => ({ windowWidth: 375, windowHeight: 667 }))
    const mockCanIUse = vi.fn((schema: string) => schema === 'button.open-type.share')
    const mockSelectorQuery = { select: vi.fn() }
    const mockCreateSelectorQuery = vi.fn(() => mockSelectorQuery)
    const mockOffscreenCanvas = { width: 300, height: 150, getContext: vi.fn() }
    const mockCreateOffscreenCanvas = vi.fn(() => mockOffscreenCanvas)
    const mockCanvasToTempFilePath = vi.fn((options: { canvasId?: string, success?: (res: any) => void }) => {
      options.success?.({ tempFilePath: '/tmp/canvas.png', errMsg: 'canvasToTempFilePath:ok' })
    })

    ;(globalThis as Record<string, unknown>).wx = {
      request: mockRequest,
      showToast: mockShowToast,
      navigateTo: mockNavigateTo,
      getStorageSync: mockGetStorageSync,
      getSystemInfoSync: mockGetSystemInfoSync,
      canIUse: mockCanIUse,
      createSelectorQuery: mockCreateSelectorQuery,
      createOffscreenCanvas: mockCreateOffscreenCanvas,
      canvasToTempFilePath: mockCanvasToTempFilePath,
    }

    // Promise 风格（命名导出）
    const res = await request({ url: 'https://example.com/api' })
    expect(res).toEqual({ statusCode: 200, data: { ok: true, url: 'https://example.com/api' } })

    // Callback 风格（default Taro 代理）
    const onRequestSuccess = vi.fn()
    Taro.request({
      url: 'https://example.com/cb',
      success: onRequestSuccess,
    })
    expect(onRequestSuccess).toHaveBeenCalledWith({ statusCode: 200, data: { ok: true, url: 'https://example.com/cb' } })

    const onToastSuccess = vi.fn()
    const onToastComplete = vi.fn()
    Taro.showToast({
      title: 'Callback',
      success: onToastSuccess,
      complete: onToastComplete,
    })
    expect(onToastSuccess).toHaveBeenCalledWith({ errMsg: 'showToast:ok' })
    expect(onToastComplete).toHaveBeenCalledWith({ errMsg: 'showToast:ok' })

    await expect(showToast({ title: 'Saved' })).resolves.toEqual({ errMsg: 'showToast:ok' })
    await expect(navigateTo({ url: '/pages/detail/index' })).resolves.toEqual({ errMsg: 'navigateTo:ok' })

    // 同步 API 与节点查询 / Canvas
    expect(getStorageSync('token')).toBe('val:token')
    expect(getSystemInfoSync()).toEqual({ windowWidth: 375, windowHeight: 667 })
    expect(canIUse('button.open-type.share')).toBe(true)
    expect(createSelectorQuery()).toBe(mockSelectorQuery)
    expect(createOffscreenCanvas({ type: '2d', width: 300, height: 150 })).toBe(mockOffscreenCanvas)
    await expect(canvasToTempFilePath({ canvasId: 'sig' })).resolves.toEqual({
      tempFilePath: '/tmp/canvas.png',
      errMsg: 'canvasToTempFilePath:ok',
    })
    expect((Taro as unknown as { then?: unknown }).then).toBeUndefined()
  })

  it('auto-detects non-wx mini-program globals (e.g. tt) via createWeapi', async () => {
    const mockShowToast = vi.fn((options: { title: string, success?: (res: any) => void }) => {
      options.success?.({ errMsg: 'tt:showToast:ok' })
    })
    ;(globalThis as Record<string, unknown>).tt = {
      showToast: mockShowToast,
    }

    const res = await Taro.showToast({ title: 'Hello TT' })
    expect(mockShowToast).toHaveBeenCalledTimes(1)
    expect(res).toEqual({ errMsg: 'tt:showToast:ok' })
    expect(taroApi.platform).toBe('tt')
  })
})
