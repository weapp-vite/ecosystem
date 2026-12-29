import * as React from 'react'
import { createContext, useContext, useEffect, useRef } from 'react'

/**
 * @description 支持的 Taro 生命周期事件名集合。
 */
export type TaroLifecycleName
  = | 'onLaunch'
    | 'onLoad'
    | 'onReady'
    | 'onShow'
    | 'onHide'
    | 'onUnload'
    | 'onPullDownRefresh'
    | 'onReachBottom'
    | 'onPageScroll'
    | 'onShareAppMessage'
    | 'onShareTimeline'

/**
 * @description 通用生命周期回调函数类型。
 */
export type TaroLifecycleCallback<TArgs extends unknown[] = any[], TResult = any> = (
  ...args: TArgs
) => TResult

/**
 * @description 页面滚动事件对象。
 */
export interface PageScrollObject {
  scrollTop: number
}

/**
 * @description 转发分享事件参数。
 */
export interface ShareAppMessageObject {
  from: 'button' | 'menu' | string
  target?: Record<string, unknown>
  webViewUrl?: string
}

/**
 * @description 转发分享返回配置。
 */
export interface ShareAppMessageReturn {
  title?: string
  path?: string
  imageUrl?: string
  promise?: Promise<ShareAppMessageReturn>
}

/**
 * @description 分享到朋友圈返回配置。
 */
export interface ShareTimelineReturn {
  title?: string
  query?: string
  imageUrl?: string
}

/**
 * @description 生命周期注册表适配器，便于与 `@weapp-vite/react` 页面/应用生命周期桥接。
 */
export interface TaroLifecycleRegistry {
  /**
   * @description 注册指定生命周期回调，返回取消注册函数。
   */
  register: (name: TaroLifecycleName, callback: TaroLifecycleCallback) => () => void
  /**
   * @description 触发指定生命周期回调并返回结果数组。
   */
  trigger: (name: TaroLifecycleName, ...args: unknown[]) => unknown[]
  /**
   * @description 读取指定生命周期当前已注册的回调列表。
   */
  getHandlers: (name: TaroLifecycleName) => readonly TaroLifecycleCallback[]
  /**
   * @description 清空指定或全部生命周期回调。
   */
  clear: (name?: TaroLifecycleName) => void
}

/**
 * @description 创建一个独立的 Taro 生命周期注册表实例。
 */
export function createTaroLifecycleRegistry(): TaroLifecycleRegistry {
  const store = new Map<TaroLifecycleName, Set<TaroLifecycleCallback>>()

  const register = (name: TaroLifecycleName, callback: TaroLifecycleCallback) => {
    const handlers = store.get(name) ?? new Set<TaroLifecycleCallback>()
    handlers.add(callback)
    store.set(name, handlers)
    return () => {
      handlers.delete(callback)
      if (handlers.size === 0) {
        store.delete(name)
      }
    }
  }

  const trigger = (name: TaroLifecycleName, ...args: unknown[]): unknown[] => {
    const handlers = store.get(name)
    if (!handlers || handlers.size === 0) {
      return []
    }
    const results: unknown[] = []
    for (const handler of Array.from(handlers)) {
      results.push(handler(...args))
    }
    return results
  }

  const getHandlers = (name: TaroLifecycleName): readonly TaroLifecycleCallback[] => {
    const handlers = store.get(name)
    return handlers ? Array.from(handlers) : []
  }

  const clear = (name?: TaroLifecycleName) => {
    if (name === undefined) {
      store.clear()
      return
    }
    store.delete(name)
  }

  return {
    register,
    trigger,
    getHandlers,
    clear,
  }
}

/**
 * @description React 生命周期注册表上下文，便于 `@weapp-vite/react` 按页面作用域注入。
 */
export const TaroLifecycleContext = createContext<TaroLifecycleRegistry | null>(null)

const defaultLifecycleRegistry = createTaroLifecycleRegistry()
let activeLifecycleRegistry: TaroLifecycleRegistry = defaultLifecycleRegistry

/**
 * @description 获取当前激活的生命周期注册表（上下文缺失时的回退目标）。
 */
export function getActiveLifecycleRegistry(): TaroLifecycleRegistry {
  return activeLifecycleRegistry
}

/**
 * @description 设置当前激活的生命周期注册表；传入 `null` 恢复默认注册表。
 */
export function setActiveLifecycleRegistry(registry: TaroLifecycleRegistry | null): void {
  activeLifecycleRegistry = registry ?? defaultLifecycleRegistry
}

/**
 * @description 重置并清空默认生命周期注册表（常用于测试清理）。
 */
export function resetActiveLifecycleRegistry(): void {
  defaultLifecycleRegistry.clear()
  activeLifecycleRegistry = defaultLifecycleRegistry
}

function hasActiveReactDispatcher(): boolean {
  const reactRecord = React as Record<string, unknown>
  const clientInternals = reactRecord.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE as
    | { H?: unknown }
    | undefined
  if (clientInternals && 'H' in clientInternals) {
    return clientInternals.H != null
  }
  return false
}

function registerLifecycleHook(name: TaroLifecycleName, callback: TaroLifecycleCallback): void {
  if (hasActiveReactDispatcher()) {
    const contextRegistry = useContext(TaroLifecycleContext)
    const callbackRef = useRef<TaroLifecycleCallback>(callback)
    callbackRef.current = callback
    const registry = contextRegistry ?? activeLifecycleRegistry

    useEffect(() => {
      const wrapped: TaroLifecycleCallback = (...args: unknown[]) => callbackRef.current(...args)
      return registry.register(name, wrapped)
    }, [registry, name])
    return
  }

  activeLifecycleRegistry.register(name, callback)
}

/**
 * @description 对应小程序 App 的 `onLaunch` 生命周期。
 */
export function useLaunch(callback: (options?: Record<string, unknown>) => void): void {
  registerLifecycleHook('onLaunch', callback)
}

/**
 * @description 对应小程序页面的 `onLoad` 生命周期。
 */
export function useLoad(callback: (options: Record<string, string | undefined>) => void): void {
  registerLifecycleHook('onLoad', callback)
}

/**
 * @description 对应小程序页面的 `onReady` 生命周期。
 */
export function useReady(callback: () => void): void {
  registerLifecycleHook('onReady', callback)
}

/**
 * @description 对应小程序页面或应用的 `onShow` 生命周期。
 */
export function useDidShow(callback: (options?: Record<string, unknown>) => void): void {
  registerLifecycleHook('onShow', callback)
}

/**
 * @description 对应小程序页面或应用的 `onHide` 生命周期。
 */
export function useDidHide(callback: () => void): void {
  registerLifecycleHook('onHide', callback)
}

/**
 * @description 对应小程序页面的 `onUnload` 生命周期。
 */
export function useUnload(callback: () => void): void {
  registerLifecycleHook('onUnload', callback)
}

/**
 * @description 监听用户下拉刷新事件（`onPullDownRefresh`）。
 */
export function usePullDownRefresh(callback: () => void): void {
  registerLifecycleHook('onPullDownRefresh', callback)
}

/**
 * @description 监听页面上拉触底事件（`onReachBottom`）。
 */
export function useReachBottom(callback: () => void): void {
  registerLifecycleHook('onReachBottom', callback)
}

/**
 * @description 监听页面滚动事件（`onPageScroll`）。
 */
export function usePageScroll(callback: (payload: PageScrollObject) => void): void {
  registerLifecycleHook('onPageScroll', callback)
}

/**
 * @description 监听用户点击页面内转发按钮或右上角转发菜单（`onShareAppMessage`）。
 */
export function useShareAppMessage(
  callback: (payload: ShareAppMessageObject) => ShareAppMessageReturn | void,
): void {
  registerLifecycleHook('onShareAppMessage', callback)
}

/**
 * @description 监听右上角菜单“分享到朋友圈”按钮的行为（`onShareTimeline`）。
 */
export function useShareTimeline(callback: () => ShareTimelineReturn | void): void {
  registerLifecycleHook('onShareTimeline', callback)
}
