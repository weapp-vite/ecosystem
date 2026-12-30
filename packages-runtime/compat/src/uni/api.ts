import { createWeapi } from '@weapp-core/api'

const UNI_COMPAT_MARKER = Symbol.for('weapp-vite.compat.uni')

/**
 * 标记当前 `@weapp-vite/compat/uni` 处于 Phase 0 实验兼容阶段；
 * 完整的 uni-app 生命周期与组件运行时适配将基于 `wevu` 持续完善。
 */
export const UNI_COMPAT_EXPERIMENTAL = true as const

/**
 * `uni.$on` / `uni.$once` / `uni.$off` / `uni.$emit` 事件回调签名。
 */
export type UniEventHandler = (...args: any[]) => void

/**
 * uni-app 安全区域坐标信息。
 */
export interface UniSafeArea {
  bottom?: number
  left?: number
  right?: number
  top?: number
}

/**
 * uni-app 兼容层附加的 `uni.*` 扩展方法集合（补齐微信等原生小程序宿主缺失的 uni 专属能力）。
 */
export interface UniCompatExtensions {
  /**
   * 监听全局自定义事件。
   */
  $on: (eventName: string, handler: UniEventHandler) => void
  /**
   * 移除全局自定义事件监听；不传参数时清空全部监听。
   */
  $off: (eventName?: string, handler?: UniEventHandler) => void
  /**
   * 监听全局自定义事件，但只触发一次。
   */
  $once: (eventName: string, handler: UniEventHandler) => void
  /**
   * 触发全局自定义事件。
   */
  $emit: (eventName: string, ...args: any[]) => void
  /**
   * 将 `upx` / `rpx` 单位按当前屏幕宽度换算为 `px`（基准设计稿宽度 750）。
   */
  upx2px: (value: number) => number
  /**
   * `upx2px` 的别名，将 `rpx` 换算为 `px`。
   */
  rpx2px: (value: number) => number
  /**
   * 获取当前标准化语言区域标识（如 `zh-Hans`、`zh-Hant`、`en`）。
   */
  getLocale: () => string
}

/**
 * uni-app 兼容 API 实例类型（基于 `@weapp-core/api` 的多端小程序适配层 + uni 专属扩展）。
 */
export type UniCompatApi = ReturnType<typeof createWeapi> & UniCompatExtensions

/**
 * `installUniGlobal()` 配置项。
 */
export interface InstallUniGlobalOptions {
  /**
   * 目标全局对象，默认使用 `globalThis`。
   */
  target?: Record<string, any>
  /**
   * 要挂载的 `uni` 实例，默认使用模块导出的 `uni` 单例。
   */
  instance?: UniCompatApi
  /**
   * 当目标全局对象上已存在 `uni` 时是否强制覆盖，默认 `false`。
   */
  force?: boolean
}

interface UniEventListener {
  handler: UniEventHandler
  original: UniEventHandler
}

interface UniSystemInfoLike {
  language?: string
  safeArea?: UniSafeArea
  safeAreaInsets?: UniSafeArea
  screenHeight?: number
  screenWidth?: number
  windowHeight?: number
  windowWidth?: number
  [key: string]: any
}

const WEAPI_INTERNAL_KEYS = new Set<PropertyKey>([
  'setAdapter',
  'getAdapter',
  'platform',
  'raw',
  'resolveTarget',
  'supports',
])

function normalizeDimension(value: unknown, fallback = 0): number {
  const num = Number(value)
  return Number.isFinite(num) && num >= 0 ? num : fallback
}

function normalizeLocale(locale: unknown): string {
  const normalized = String(locale || 'en').trim().replace('_', '-').toLowerCase()
  if (
    normalized === 'zh-tw'
    || normalized === 'zh-hk'
    || normalized === 'zh-mo'
    || normalized.startsWith('zh-hant')
  ) {
    return 'zh-Hant'
  }
  if (normalized.startsWith('zh')) {
    return 'zh-Hans'
  }
  return normalized.split('-')[0] || 'en'
}

function withSafeAreaInsets<T extends UniSystemInfoLike>(info: T | undefined): T | undefined {
  if (!info || typeof info !== 'object') {
    return info
  }
  if (info.safeAreaInsets) {
    return info
  }
  const windowWidth = normalizeDimension(info.windowWidth, normalizeDimension(info.screenWidth))
  const windowHeight = normalizeDimension(info.windowHeight, normalizeDimension(info.screenHeight))
  const screenWidth = normalizeDimension(info.screenWidth, windowWidth)
  const screenHeight = normalizeDimension(info.screenHeight, windowHeight)
  const safeArea: UniSafeArea = info.safeArea ?? {
    bottom: windowHeight,
    left: 0,
    right: windowWidth,
    top: 0,
  }
  return {
    ...info,
    safeArea,
    safeAreaInsets: {
      bottom: Math.max(0, screenHeight - normalizeDimension(safeArea.bottom, windowHeight)),
      left: normalizeDimension(safeArea.left),
      right: Math.max(0, screenWidth - normalizeDimension(safeArea.right, windowWidth)),
      top: normalizeDimension(safeArea.top),
    },
  }
}

function createUniEventBus() {
  const eventListeners = new Map<string, Set<UniEventListener>>()

  const $on = (eventName: string, handler: UniEventHandler) => {
    if (typeof eventName !== 'string' || typeof handler !== 'function') {
      return
    }
    const listeners = eventListeners.get(eventName) ?? new Set<UniEventListener>()
    listeners.add({ handler, original: handler })
    eventListeners.set(eventName, listeners)
  }

  const $off = (eventName?: string, handler?: UniEventHandler) => {
    if (eventName === undefined) {
      eventListeners.clear()
      return
    }
    if (typeof eventName !== 'string') {
      return
    }
    if (typeof handler !== 'function') {
      eventListeners.delete(eventName)
      return
    }
    const listeners = eventListeners.get(eventName)
    if (!listeners) {
      return
    }
    for (const listener of listeners) {
      if (listener.original === handler || listener.handler === handler) {
        listeners.delete(listener)
      }
    }
    if (listeners.size === 0) {
      eventListeners.delete(eventName)
    }
  }

  const $once = (eventName: string, handler: UniEventHandler) => {
    if (typeof eventName !== 'string' || typeof handler !== 'function') {
      return
    }
    const onceHandler: UniEventHandler = (...args) => {
      $off(eventName, handler)
      handler(...args)
    }
    const listeners = eventListeners.get(eventName) ?? new Set<UniEventListener>()
    listeners.add({ handler: onceHandler, original: handler })
    eventListeners.set(eventName, listeners)
  }

  const $emit = (eventName: string, ...args: any[]) => {
    const listeners = eventListeners.get(eventName)
    if (!listeners) {
      return
    }
    for (const { handler } of [...listeners]) {
      handler(...args)
    }
  }

  return { $on, $off, $once, $emit }
}

function isCallbackOptions(value: unknown): value is { fail?: (err: Error) => void, complete?: (err: Error) => void } {
  if (!value || typeof value !== 'object') {
    return false
  }
  const candidate = value as Record<string, unknown>
  return typeof candidate.success === 'function'
    || typeof candidate.fail === 'function'
    || typeof candidate.complete === 'function'
}

function handleMissingHostApi(methodName: string, args: unknown[]) {
  const error = new Error(`[@weapp-vite/compat/uni] 当前运行环境未检测到小程序宿主 API：uni.${methodName}`)
  const lastArg = args.length > 0 ? args[args.length - 1] : undefined
  if (isCallbackOptions(lastArg)) {
    lastArg.fail?.(error)
    lastArg.complete?.(error)
    return undefined
  }
  return Promise.reject(error)
}

/**
 * 创建基于 `@weapp-core/api` 的 `uni` API 代理实例。
 *
 * - 自动解析当前运行宿主（微信 `wx`、支付宝 `my`、抖音 `tt`、百度 `swan` 等）小程序全局对象；
 * - 补齐原生小程序宿主缺失的 `$on` / `$off` / `$once` / `$emit`、`upx2px` / `rpx2px`、`getLocale` 及 `safeAreaInsets`；
 * - 防止在通过 `installUniGlobal()` 挂载全局 `uni` 且无底层宿主全局对象时发生自递归。
 */
export function createUniApi(options?: Parameters<typeof createWeapi>[0]): UniCompatApi {
  const weapi = createWeapi(options)
  const weapiRecord = weapi as unknown as Record<PropertyKey, any>
  const { $on, $off, $once, $emit } = createUniEventBus()

  const isSelfCompatAdapter = (candidate: unknown): boolean => {
    if (!candidate || (typeof candidate !== 'object' && typeof candidate !== 'function')) {
      return false
    }
    return Boolean((candidate as Record<PropertyKey, unknown>)[UNI_COMPAT_MARKER])
  }

  const getSafeRawAdapter = (): Record<string, any> | undefined => {
    const raw = weapi.getAdapter()
    if (isSelfCompatAdapter(raw)) {
      weapi.setAdapter(undefined, undefined)
      return undefined
    }
    return raw as Record<string, any> | undefined
  }

  const getSystemInfoSnapshot = (): UniSystemInfoLike => {
    const raw = getSafeRawAdapter()
    const info = typeof raw?.getSystemInfoSync === 'function'
      ? raw.getSystemInfoSync()
      : undefined
    return withSafeAreaInsets(info ?? {}) ?? {}
  }

  const upx2px = (value: number): number => {
    const raw = getSafeRawAdapter()
    if (typeof raw?.upx2px === 'function') {
      return raw.upx2px(value)
    }
    if (typeof raw?.rpx2px === 'function') {
      return raw.rpx2px(value)
    }
    const width = normalizeDimension(getSystemInfoSnapshot().windowWidth, 375)
    return Number.isFinite(value) && width > 0 ? value * width / 750 : 0
  }

  const getLocale = (): string => {
    const raw = getSafeRawAdapter()
    if (typeof raw?.getLocale === 'function') {
      return normalizeLocale(raw.getLocale())
    }
    const language = (typeof raw?.getAppBaseInfo === 'function' ? raw.getAppBaseInfo()?.language : undefined)
      ?? getSystemInfoSnapshot().language
    return normalizeLocale(language)
  }

  const extensions: Record<PropertyKey, any> = {
    $on,
    $off,
    $once,
    $emit,
    upx2px,
    rpx2px: upx2px,
    getLocale,
    getSystemInfoSync: () => {
      const raw = getSafeRawAdapter()
      if (typeof raw?.getSystemInfoSync === 'function') {
        return withSafeAreaInsets(raw.getSystemInfoSync())
      }
      return undefined
    },
    getWindowInfo: () => {
      const raw = getSafeRawAdapter()
      if (typeof raw?.getWindowInfo === 'function') {
        return withSafeAreaInsets(raw.getWindowInfo())
      }
      if (typeof raw?.getSystemInfoSync === 'function') {
        return withSafeAreaInsets(raw.getSystemInfoSync())
      }
      return undefined
    },
  }

  const proxy: UniCompatApi = new Proxy({} as UniCompatApi, {
    get(_target, prop) {
      if (prop === UNI_COMPAT_MARKER) {
        return true
      }
      if (prop === Symbol.toStringTag) {
        return 'UniCompatApi'
      }
      if (prop === 'then') {
        return undefined
      }
      if (Object.prototype.hasOwnProperty.call(extensions, prop)) {
        return extensions[prop]
      }
      if (WEAPI_INTERNAL_KEYS.has(prop)) {
        if (prop === 'raw') {
          return getSafeRawAdapter()
        }
        if (prop === 'getAdapter') {
          return getSafeRawAdapter
        }
        return weapiRecord[prop]
      }

      const raw = getSafeRawAdapter()
      if (!raw) {
        if (typeof prop !== 'string') {
          return undefined
        }
        return (...args: unknown[]) => handleMissingHostApi(prop, args)
      }

      return weapiRecord[prop]
    },
    has(_target, prop) {
      if (prop === UNI_COMPAT_MARKER || Object.prototype.hasOwnProperty.call(extensions, prop)) {
        return true
      }
      return prop in weapiRecord
    },
  })

  return proxy
}

/**
 * 默认 `uni` 兼容 API 单例，复用 `@weapp-core/api` 多端适配器并补齐 uni-app 专属扩展。
 */
export const uni: UniCompatApi = createUniApi()

/**
 * 在全局对象（默认 `globalThis`）上安全挂载 `uni` 实例。
 *
 * 适用于运行依赖全局 `uni.getSystemInfoSync()`、`uni.request()`、`uni.navigateTo()`、
 * `uni.createSelectorQuery()`、`uni.showToast()` 等调用的第三方 uni-app 组件库与工具库。
 * 当全局已存在 `uni` 且未设置 `force: true` 时保持原有实现不变。
 */
export function installUniGlobal(options: InstallUniGlobalOptions = {}): UniCompatApi {
  const instance = options.instance ?? uni
  const target = options.target ?? (typeof globalThis !== 'undefined' ? globalThis as Record<string, any> : undefined)
  if (!target) {
    return instance
  }
  if (!options.force && target.uni !== undefined) {
    return target.uni as UniCompatApi
  }
  target.uni = instance
  return instance
}
