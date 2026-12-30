import type {
  TaroCompatPluginOptions,
  WeappCompatOptions,
} from '@weapp-vite/compat'
import type { EnvType } from '@weapp-vite/compat/taro'
import type { ButtonProps, ViewProps, WebViewProps } from '@weapp-vite/compat/taro/components'
import type { UniCompatApi } from '@weapp-vite/compat/uni'
import type { Plugin } from 'vite'
import {
  DEFAULT_TARO_DESIGN_WIDTH,
  taroCompat,
  weappCompat,
} from '@weapp-vite/compat'
import TaroDefault, {
  ENV_TYPE,
  eventCenter,
  Events,
  getEnv,
  pxTransform,
  useDidShow,
  useRouter,
} from '@weapp-vite/compat/taro'
import {
  adaptTaroProps,
  Block,
  Button,
  CustomWrapper,
  Slot,
  Text,
  View,
  WebView,
} from '@weapp-vite/compat/taro/components'
import uniDefault, {
  createUniApi,
  installUniGlobal,
  onBackPress,
  onHide,
  onInit,
  onLaunch,
  onLoad,
  onPageScroll,
  onReady,
  onShow,
  onUnload,
  uni,
  UNI_COMPAT_EXPERIMENTAL,
} from '@weapp-vite/compat/uni'
import {
  taroCompat as taroCompatFromSubpath,
  weappCompat as weappCompatFromSubpath,
} from '@weapp-vite/compat/vite'
import { expectAssignable, expectError, expectType } from 'tsd'

// 统一 Vite 插件（target 可辨识联合）类型契约
const taroPlugin = weappCompat({
  target: 'taro',
  designWidth: 375,
  deviceRatio: { 375: 2, 750: 1 },
  strict: true,
  platform: 'WEAPP',
  nutui: true,
})
expectType<Plugin>(taroPlugin)

const uniPlugin = weappCompatFromSubpath({
  target: 'uni',
  platform: 'WEAPP',
  strict: true,
})
expectType<Plugin>(uniPlugin)

const compatHelperPlugin = taroCompatFromSubpath({ designWidth: 750 })
expectType<Plugin>(compatHelperPlugin)
expectType<Plugin>(taroCompat())
expectType<750>(DEFAULT_TARO_DESIGN_WIDTH)

expectAssignable<WeappCompatOptions>({ target: 'taro', nutui: { style: 'css' } })
expectAssignable<WeappCompatOptions>({ target: 'uni', strict: false })
expectAssignable<TaroCompatPluginOptions>({
  designWidth: 750,
  strict: false,
  nutui: { style: 'scss' },
})
expectAssignable<TaroCompatPluginOptions>({ nutui: { style: false } })

expectError(weappCompat({ target: 'unknown' }))
expectError(weappCompat({ target: 'uni', designWidth: 375 }))
expectError(weappCompat({ target: 'uni', nutui: true }))
expectError(taroCompat({ designWidth: '750' }))
expectError(taroCompat({ strict: 'true' }))
expectError(taroCompat({ platform: 123 }))
expectError(taroCompat({ nutui: { style: 'less' } }))

// Taro 子路径导出类型契约
expectType<string>(pxTransform(100))
expectType<string>(pxTransform(100, 375))
expectType<EnvType>(getEnv())
expectAssignable<string>(ENV_TYPE.WEAPP)
expectAssignable<Events>(eventCenter)
expectAssignable<Events>(new Events())
expectAssignable<object>(TaroDefault)

// Taro 组件与生命周期导出检查
const _components = { View, Text, Button, Block, Slot, CustomWrapper, WebView, adaptTaroProps }
const _hooks = { useRouter, useDidShow }
expectAssignable<ViewProps>({ className: 'box', catchMove: true })
expectAssignable<ButtonProps>({ openType: 'share' })
expectAssignable<WebViewProps>({ src: 'https://example.com', progressbarColor: '#000' })
void _components
void _hooks

// uni-app 子路径导出类型契约
expectType<true>(UNI_COMPAT_EXPERIMENTAL)
expectType<UniCompatApi>(uni)
expectType<UniCompatApi>(uniDefault)
expectType<UniCompatApi>(createUniApi())
expectType<UniCompatApi>(installUniGlobal())
const _uniHooks = { onLaunch, onInit, onLoad, onShow, onHide, onReady, onUnload, onPageScroll, onBackPress }
void _uniHooks
