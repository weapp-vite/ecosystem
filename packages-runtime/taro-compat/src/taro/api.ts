import type {
  CreateWeapiOptions,
  WeapiAdapter,
  WeapiCrossPlatformRawAdapter,
  WeapiInstance,
} from '@weapp-core/api'
import { createWeapi } from '@weapp-core/api'

/**
 * @description Taro 兼容层底层跨平台 API 实例类型。
 */
export type TaroApiInstance<
  TAdapter extends WeapiAdapter = WeapiCrossPlatformRawAdapter,
> = WeapiInstance<TAdapter>

/**
 * @description 创建基于 `@weapp-core/api` 的 Taro 跨平台 API 实例。
 */
export function createTaroApi<
  TAdapter extends WeapiAdapter = WeapiCrossPlatformRawAdapter,
>(options: CreateWeapiOptions<TAdapter> = {}): TaroApiInstance<TAdapter> {
  return createWeapi<TAdapter>(options)
}

/**
 * @description 默认跨平台小程序 API 实例，由 `@weapp-core/api` 自动探测宿主全局适配器并同时支持 Promise 与 `success/fail/complete` 回调。
 */
export const taroApi: TaroApiInstance = createTaroApi()

function bindWeapiMethod<K extends keyof TaroApiInstance>(methodName: K): TaroApiInstance[K] {
  return ((...args: unknown[]) => {
    const fn = (taroApi as unknown as Record<PropertyKey, unknown>)[methodName]
    if (typeof fn === 'function') {
      return (fn as (...callArgs: unknown[]) => unknown)(...args)
    }
    throw new TypeError(`[taro-compat] API "${String(methodName)}" 在当前运行时适配器上不可调用。`)
  }) as TaroApiInstance[K]
}

// 网络请求与文件传输
export const request = bindWeapiMethod('request')
export const uploadFile = bindWeapiMethod('uploadFile')
export const downloadFile = bindWeapiMethod('downloadFile')

// 路由导航
export const navigateTo = bindWeapiMethod('navigateTo')
export const redirectTo = bindWeapiMethod('redirectTo')
export const switchTab = bindWeapiMethod('switchTab')
export const navigateBack = bindWeapiMethod('navigateBack')
export const reLaunch = bindWeapiMethod('reLaunch')

// 交互反馈与导航栏
export const showToast = bindWeapiMethod('showToast')
export const hideToast = bindWeapiMethod('hideToast')
export const showLoading = bindWeapiMethod('showLoading')
export const hideLoading = bindWeapiMethod('hideLoading')
export const showModal = bindWeapiMethod('showModal')
export const showActionSheet = bindWeapiMethod('showActionSheet')
export const setNavigationBarTitle = bindWeapiMethod('setNavigationBarTitle')
export const setNavigationBarColor = bindWeapiMethod('setNavigationBarColor')

// 数据缓存
export const getStorage = bindWeapiMethod('getStorage')
export const getStorageSync = bindWeapiMethod('getStorageSync')
export const setStorage = bindWeapiMethod('setStorage')
export const setStorageSync = bindWeapiMethod('setStorageSync')
export const removeStorage = bindWeapiMethod('removeStorage')
export const removeStorageSync = bindWeapiMethod('removeStorageSync')
export const clearStorage = bindWeapiMethod('clearStorage')
export const clearStorageSync = bindWeapiMethod('clearStorageSync')
export const getStorageInfo = bindWeapiMethod('getStorageInfo')
export const getStorageInfoSync = bindWeapiMethod('getStorageInfoSync')

// 登录与设备/系统信息
export const login = bindWeapiMethod('login')
export const checkSession = bindWeapiMethod('checkSession')
export const getUserInfo = bindWeapiMethod('getUserInfo')
export const getSystemInfo = bindWeapiMethod('getSystemInfo')
export const getSystemInfoSync = bindWeapiMethod('getSystemInfoSync')
export const getWindowInfo = bindWeapiMethod('getWindowInfo')
export const getDeviceInfo = bindWeapiMethod('getDeviceInfo')
export const getAppBaseInfo = bindWeapiMethod('getAppBaseInfo')

// 节点查询、动画与上下文
export const createSelectorQuery = bindWeapiMethod('createSelectorQuery')
export const createAnimation = bindWeapiMethod('createAnimation')
export const createIntersectionObserver = bindWeapiMethod('createIntersectionObserver')
export const createCanvasContext = bindWeapiMethod('createCanvasContext')
export const createOffscreenCanvas: TaroApiInstance['createOffscreenCanvas'] = bindWeapiMethod('createOffscreenCanvas')
export const canvasToTempFilePath: TaroApiInstance['canvasToTempFilePath'] = bindWeapiMethod('canvasToTempFilePath')
export const createVideoContext = bindWeapiMethod('createVideoContext')
export const createInnerAudioContext = bindWeapiMethod('createInnerAudioContext')

/**
 * @description 音频上下文实例类型，兼容 `@tarojs/taro` 的 `InnerAudioContext` 类型导出。
 */
export type InnerAudioContext = ReturnType<typeof createInnerAudioContext>

// 剪贴板、媒体与设备能力
export const setClipboardData = bindWeapiMethod('setClipboardData')
export const getClipboardData = bindWeapiMethod('getClipboardData')
export const previewImage = bindWeapiMethod('previewImage')
export const chooseMedia = bindWeapiMethod('chooseMedia')
export const chooseImage = bindWeapiMethod('chooseImage')
export const saveImageToPhotosAlbum = bindWeapiMethod('saveImageToPhotosAlbum')
export const getImageInfo = bindWeapiMethod('getImageInfo')
export const pageScrollTo = bindWeapiMethod('pageScrollTo')
export const startPullDownRefresh = bindWeapiMethod('startPullDownRefresh')
export const stopPullDownRefresh = bindWeapiMethod('stopPullDownRefresh')
export const showShareMenu = bindWeapiMethod('showShareMenu')
export const hideShareMenu = bindWeapiMethod('hideShareMenu')
export const vibrateShort = bindWeapiMethod('vibrateShort')
export const vibrateLong = bindWeapiMethod('vibrateLong')
export const makePhoneCall = bindWeapiMethod('makePhoneCall')
export const scanCode = bindWeapiMethod('scanCode')
export const canIUse = bindWeapiMethod('canIUse')
