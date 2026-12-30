import type { MiniProgramPageLifetime } from 'wevu'
import {
  onAddToFavorites,
  onError,
  onHide,
  onLaunch,
  onLoad,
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
} from 'wevu'

/**
 * uni-app `onBackPress` 回调参数类型（仅 App / H5 平台生效，小程序端为兼容占位）。
 */
export interface UniBackPressOptions {
  /**
   * 触发返回行为的来源：`'backbutton'` 或 `'navigateBack'`。
   */
  from: 'backbutton' | 'navigateBack' | string
}

/**
 * uni-app `onNavigationBarButtonTap` 回调参数类型（仅 App / H5 平台生效，小程序端为兼容占位）。
 */
export interface UniNavigationBarButtonTapOptions {
  /**
   * 原生标题栏按钮索引。
   */
  index: number
  [key: string]: any
}

/**
 * uni-app 原生标题栏搜索框事件参数类型（仅 App / H5 平台生效，小程序端为兼容占位）。
 */
export interface UniNavigationBarSearchInputEvent {
  /**
   * 搜索框当前输入文本。
   */
  text: string
}

const warnedUnsupportedHooks = new Set<string>()

function warnUnsupportedUniHook(hookName: string, reason: string): void {
  if (warnedUnsupportedHooks.has(hookName)) {
    return
  }
  warnedUnsupportedHooks.add(hookName)
  // eslint-disable-next-line no-console
  console.warn(`[@weapp-vite/compat/uni] ${hookName}() ${reason}，在当前小程序运行时中将作为空操作忽略。`)
}

/**
 * 重置 uni-app 独占生命周期的降级告警记录（主要用于单元测试）。
 */
export function resetUniLifecycleWarnings(): void {
  warnedUnsupportedHooks.clear()
}

/**
 * 监听页面初始化（uni-app `onInit`）。
 *
 * 除百度小程序外，其余小程序宿主无独立 `onInit` 生命周期，此处转发至 `wevu` 的 `onLoad` 以确保页面查询参数回调正常执行。
 */
export function onInit(handler: MiniProgramPageLifetime['onLoad']): void {
  onLoad(handler)
}

/**
 * 监听页面返回事件（uni-app App / H5 独占生命周期）。
 *
 * 小程序宿主不支持拦截物理返回键，此处提供安全空操作降级并输出一次性告警，避免第三方组合式函数抛错。
 */
export function onBackPress(_handler: (options: UniBackPressOptions) => boolean | void): void {
  warnUnsupportedUniHook('onBackPress', '仅在 App / H5 平台受支持')
}

/**
 * 监听原生标题栏按钮点击事件（uni-app App / H5 独占生命周期）。
 *
 * 小程序宿主无原生自定义标题栏按钮事件，此处提供安全空操作降级并输出一次性告警。
 */
export function onNavigationBarButtonTap(_handler: (options: UniNavigationBarButtonTapOptions) => void): void {
  warnUnsupportedUniHook('onNavigationBarButtonTap', '仅在 App / H5 平台受支持')
}

/**
 * 监听原生标题栏搜索输入框输入内容变化事件（uni-app App / H5 独占生命周期）。
 */
export function onNavigationBarSearchInputChanged(_handler: (options: UniNavigationBarSearchInputEvent) => void): void {
  warnUnsupportedUniHook('onNavigationBarSearchInputChanged', '仅在 App / H5 平台受支持')
}

/**
 * 监听原生标题栏搜索输入框搜索事件（uni-app App / H5 独占生命周期）。
 */
export function onNavigationBarSearchInputConfirmed(_handler: (options: UniNavigationBarSearchInputEvent) => void): void {
  warnUnsupportedUniHook('onNavigationBarSearchInputConfirmed', '仅在 App / H5 平台受支持')
}

/**
 * 监听原生标题栏搜索输入框点击事件（uni-app App / H5 独占生命周期）。
 */
export function onNavigationBarSearchInputClicked(_handler: () => void): void {
  warnUnsupportedUniHook('onNavigationBarSearchInputClicked', '仅在 App / H5 平台受支持')
}

/**
 * 监听应用退出事件（uni-app App 独占生命周期）。
 */
export function onExit(_handler: () => void): void {
  warnUnsupportedUniHook('onExit', '仅在 App 平台受支持')
}

export {
  onAddToFavorites,
  onError,
  onHide,
  onLaunch,
  onLoad,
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
}
