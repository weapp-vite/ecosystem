import * as React from 'react'
import { createContext, useContext } from 'react'
import { getCurrentPages } from './utils'

/**
 * @description Taro 页面路由信息结构。
 */
export interface TaroRouterInfo<
  TParams extends Record<string, string | undefined> = Record<string, string | undefined>,
> {
  /**
   * @description 页面路径（例如 `/pages/index/index`）。
   */
  path: string
  /**
   * @description 页面查询参数。
   */
  params: TParams
  /**
   * @description 小程序启动场景值（可选）。
   */
  scene?: number
  /**
   * @description 页面实例标识（可选）。
   */
  $taroPath?: string
  /**
   * @description 预加载数据快照（可选）。
   */
  preload?: Record<string, unknown>
}

/**
 * @description 轻量级 Taro 运行时实例快照。
 */
export interface TaroCurrentInstance {
  /**
   * @description 小程序 App 实例。
   */
  app: Record<string, unknown> | null
  /**
   * @description 当前页面实例。
   */
  page: Record<string, unknown> | null
  /**
   * @description 当前页面路由信息。
   */
  router: TaroRouterInfo | null
  /**
   * @description 通过 `preload` 写入的预加载数据。
   */
  preloadData?: Record<string, unknown>
}

/**
 * @description React 路由上下文，便于 `@weapp-vite/react` 运行时按页面注入独立路由状态。
 */
export const TaroRouterContext = createContext<TaroRouterInfo | null>(null)

let activeRouter: TaroRouterInfo | null = null
let activeInstanceOverride: Partial<TaroCurrentInstance> | null = null
const preloadStore = new Map<string, unknown>()

function normalizePagePath(route: unknown): string {
  if (typeof route !== 'string' || route.length === 0) {
    return ''
  }
  return route.startsWith('/') ? route : `/${route}`
}

function getPreloadSnapshot(): Record<string, unknown> | undefined {
  if (preloadStore.size === 0) {
    return undefined
  }
  return Object.fromEntries(preloadStore.entries())
}

function resolveRouterFromCurrentPage(): TaroRouterInfo | null {
  const pages = getCurrentPages<Record<string, unknown>>()
  const currentPage = pages.at(-1)
  if (!currentPage) {
    return null
  }

  const route = currentPage.route ?? currentPage.__route__
  const rawOptions = currentPage.options
  const params: Record<string, string | undefined> = {}
  if (rawOptions && typeof rawOptions === 'object') {
    for (const [key, value] of Object.entries(rawOptions as Record<string, unknown>)) {
      params[key] = value === undefined ? undefined : String(value)
    }
  }

  const preloadData = getPreloadSnapshot()
  return {
    path: normalizePagePath(route),
    params,
    ...(preloadData ? { preload: preloadData } : {}),
  }
}

/**
 * @description 内部桥接：设置当前激活的路由信息，供 `@weapp-vite/react` 或测试环境注入。
 */
export function setCurrentRouter(router: TaroRouterInfo | null): void {
  activeRouter = router
}

/**
 * @description 内部桥接：重置当前路由状态。
 */
export function resetCurrentRouter(): void {
  activeRouter = null
  activeInstanceOverride = null
}

/**
 * @description 内部桥接：设置当前实例覆写（`app`/`page`/`router`）。
 */
export function setCurrentInstance(instance: Partial<TaroCurrentInstance> | null): void {
  activeInstanceOverride = instance
}

/**
 * @description 预加载页面跳转数据，支持 `preload(key, value)` 或 `preload(record)` 两种调用形式。
 */
export function preload(key: string | Record<string, unknown>, val?: unknown): void {
  if (typeof key === 'string') {
    preloadStore.set(key, val)
    return
  }
  if (key && typeof key === 'object') {
    for (const [entryKey, entryVal] of Object.entries(key)) {
      preloadStore.set(entryKey, entryVal)
    }
  }
}

/**
 * @description 获取当前预加载数据快照。
 */
export function getPreloadData(): Record<string, unknown> {
  return Object.fromEntries(preloadStore.entries())
}

/**
 * @description 清空预加载数据缓存。
 */
export function clearPreloadData(): void {
  preloadStore.clear()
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

function readRouterContextSafely(): TaroRouterInfo | null {
  if (!hasActiveReactDispatcher()) {
    return null
  }
  try {
    return useContext(TaroRouterContext)
  }
  catch {
    return null
  }
}

/**
 * @description 获取当前页面路由信息；优先读取 `TaroRouterContext`，其次回退到桥接状态或小程序页面栈。
 */
export function useRouter<
  TParams extends Record<string, string | undefined> = Record<string, string | undefined>,
>(): TaroRouterInfo<TParams> {
  const contextRouter = readRouterContextSafely()
  const baseRouter = contextRouter ?? activeRouter ?? resolveRouterFromCurrentPage() ?? {
    path: '',
    params: {},
  }
  const preloadData = getPreloadSnapshot()
  if (preloadData && !baseRouter.preload) {
    return {
      ...baseRouter,
      preload: preloadData,
    } as TaroRouterInfo<TParams>
  }
  return baseRouter as TaroRouterInfo<TParams>
}

/**
 * @description 获取当前轻量级运行时实例（包含 `app`、`page`、`router` 与可选 `preloadData`）。
 */
export function getCurrentInstance(): TaroCurrentInstance {
  const globalGetApp = (globalThis as Record<string, unknown>).getApp
  const detectedApp = typeof globalGetApp === 'function'
    ? ((globalGetApp as () => unknown)() as Record<string, unknown> | null) ?? null
    : null
  const pages = getCurrentPages<Record<string, unknown>>()
  const detectedPage = pages.at(-1) ?? null
  const detectedRouter = activeRouter ?? resolveRouterFromCurrentPage()
  const preloadData = getPreloadSnapshot()

  const baseRouter = activeInstanceOverride?.router !== undefined
    ? activeInstanceOverride.router
    : detectedRouter
  const router = baseRouter && preloadData && !baseRouter.preload
    ? { ...baseRouter, preload: preloadData }
    : baseRouter

  return {
    app: activeInstanceOverride?.app !== undefined ? activeInstanceOverride.app : detectedApp,
    page: activeInstanceOverride?.page !== undefined ? activeInstanceOverride.page : detectedPage,
    router,
    ...(preloadData ? { preloadData } : {}),
  }
}
