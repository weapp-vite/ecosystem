import { uni } from './api'

export {
  createUniApi,
  installUniGlobal,
  uni,
  UNI_COMPAT_EXPERIMENTAL,
} from './api'

export type {
  InstallUniGlobalOptions,
  UniCompatApi,
  UniCompatExtensions,
  UniEventHandler,
  UniSafeArea,
} from './api'

export {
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
} from './lifecycle'

export type {
  UniBackPressOptions,
  UniNavigationBarButtonTapOptions,
  UniNavigationBarSearchInputEvent,
} from './lifecycle'

export default uni
