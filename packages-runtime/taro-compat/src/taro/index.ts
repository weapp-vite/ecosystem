import type { TaroApiInstance } from './api'
import { taroApi } from './api'
import { ENV_TYPE, getEnv } from './env'
import { eventCenter, Events } from './events'
import {
  useDidHide,
  useDidShow,
  useLaunch,
  useLoad,
  usePageScroll,
  usePullDownRefresh,
  useReachBottom,
  useReady,
  useShareAppMessage,
  useShareTimeline,
  useUnload,
} from './hooks'
import { getCurrentInstance, preload, useRouter } from './router'
import { getCurrentPages, nextTick, pxTransform } from './utils'

export {
  canIUse,
  canvasToTempFilePath,
  checkSession,
  chooseImage,
  chooseMedia,
  clearStorage,
  clearStorageSync,
  createAnimation,
  createCanvasContext,
  createInnerAudioContext,
  createIntersectionObserver,
  createOffscreenCanvas,
  createSelectorQuery,
  createTaroApi,
  createVideoContext,
  downloadFile,
  getAppBaseInfo,
  getClipboardData,
  getDeviceInfo,
  getImageInfo,
  getStorage,
  getStorageInfo,
  getStorageInfoSync,
  getStorageSync,
  getSystemInfo,
  getSystemInfoSync,
  getUserInfo,
  getWindowInfo,
  hideLoading,
  hideShareMenu,
  hideToast,
  login,
  makePhoneCall,
  navigateBack,
  navigateTo,
  pageScrollTo,
  previewImage,
  redirectTo,
  reLaunch,
  removeStorage,
  removeStorageSync,
  request,
  saveImageToPhotosAlbum,
  scanCode,
  setClipboardData,
  setNavigationBarColor,
  setNavigationBarTitle,
  setStorage,
  setStorageSync,
  showActionSheet,
  showLoading,
  showModal,
  showShareMenu,
  showToast,
  startPullDownRefresh,
  stopPullDownRefresh,
  switchTab,
  taroApi,
  uploadFile,
  vibrateLong,
  vibrateShort,
} from './api'
export type { InnerAudioContext, TaroApiInstance } from './api'

export { ENV_TYPE, getEnv } from './env'
export type { EnvType } from './env'

export { eventCenter, Events } from './events'
export type { EventListener, EventName } from './events'

export {
  createTaroLifecycleRegistry,
  getActiveLifecycleRegistry,
  resetActiveLifecycleRegistry,
  setActiveLifecycleRegistry,
  TaroLifecycleContext,
  useDidHide,
  useDidShow,
  useLaunch,
  useLoad,
  usePageScroll,
  usePullDownRefresh,
  useReachBottom,
  useReady,
  useShareAppMessage,
  useShareTimeline,
  useUnload,
} from './hooks'
export type {
  PageScrollObject,
  ShareAppMessageObject,
  ShareAppMessageReturn,
  ShareTimelineReturn,
  TaroLifecycleCallback,
  TaroLifecycleName,
  TaroLifecycleRegistry,
} from './hooks'

export {
  clearPreloadData,
  getCurrentInstance,
  getPreloadData,
  preload,
  resetCurrentRouter,
  setCurrentInstance,
  setCurrentRouter,
  TaroRouterContext,
  useRouter,
} from './router'
export type { TaroCurrentInstance, TaroRouterInfo } from './router'

export { getCurrentPages, nextTick, pxTransform } from './utils'

const taroBase = {
  ENV_TYPE,
  getEnv,
  Events,
  eventCenter,
  pxTransform,
  nextTick,
  getCurrentPages,
  getCurrentInstance,
  useRouter,
  preload,
  useLaunch,
  useLoad,
  useReady,
  useDidShow,
  useDidHide,
  useUnload,
  usePullDownRefresh,
  useReachBottom,
  usePageScroll,
  useShareAppMessage,
  useShareTimeline,
} as const

/**
 * @description Taro 默认导出对象类型，聚合核心兼容能力与跨平台小程序 API。
 */
export type TaroNamespace = typeof taroBase & TaroApiInstance

/**
 * @description Taro 默认导出对象，同时支持静态工具/Hooks 与基于 `@weapp-core/api` 的全量代理小程序 API。
 */
const taroApiRecord = taroApi as unknown as Record<PropertyKey, unknown>

const Taro: TaroNamespace = new Proxy(taroBase as unknown as Record<PropertyKey, unknown>, {
  get(target, prop, receiver) {
    if (prop === 'then') {
      return undefined
    }
    if (Reflect.has(target, prop)) {
      return Reflect.get(target, prop, receiver)
    }
    return taroApiRecord[prop]
  },
  has(target, prop) {
    if (Reflect.has(target, prop)) {
      return true
    }
    return prop in taroApiRecord
  },
}) as unknown as TaroNamespace

export default Taro
