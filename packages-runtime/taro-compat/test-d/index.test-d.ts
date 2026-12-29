import type { ButtonProps, ViewProps, WebViewProps } from '@weapp-vite/taro-compat/components'
import type { EnvType } from '@weapp-vite/taro-compat/taro'
import type { TaroCompatPluginOptions } from '@weapp-vite/taro-compat/vite'
import type { Plugin } from 'vite'
import {
  Block,
  Button,
  ENV_TYPE,
  eventCenter,
  Events,
  getEnv,
  pxTransform,
  Taro,
  taroCompat,
  Text,
  View,
  WebView,
} from '@weapp-vite/taro-compat'
import {
  adaptTaroProps,
  CustomWrapper,
  Slot,
  WebView as WebViewFromSubpath,
} from '@weapp-vite/taro-compat/components'
import TaroDefault, {
  ENV_TYPE as TARO_ENV_TYPE,
  useDidShow,
  useRouter,
} from '@weapp-vite/taro-compat/taro'
import {
  DEFAULT_TARO_DESIGN_WIDTH,
  taroCompat as taroCompatFromSubpath,
} from '@weapp-vite/taro-compat/vite'
import { expectAssignable, expectError, expectType } from 'tsd'

// Vite 插件类型契约
const defaultPlugin = taroCompat()
expectType<Plugin>(defaultPlugin)

const configuredPlugin = taroCompatFromSubpath({
  designWidth: 375,
  deviceRatio: { 375: 2, 750: 1 },
  strict: true,
  platform: 'WEAPP',
})
expectType<Plugin>(configuredPlugin)
expectType<750>(DEFAULT_TARO_DESIGN_WIDTH)

expectAssignable<TaroCompatPluginOptions>({
  designWidth: 750,
  strict: false,
  nutui: true,
})
expectAssignable<TaroCompatPluginOptions>({
  nutui: { style: 'css' },
})
expectAssignable<TaroCompatPluginOptions>({
  nutui: { style: 'scss' },
})
expectAssignable<TaroCompatPluginOptions>({
  nutui: { style: false },
})
expectError(taroCompat({ designWidth: '750' }))
expectError(taroCompat({ strict: 'true' }))
expectError(taroCompat({ platform: 123 }))
expectError(taroCompat({ nutui: { style: 'less' } }))

// 根入口与子路径导出基本类型契约
expectType<string>(pxTransform(100))
expectType<string>(pxTransform(100, 375))
expectType<EnvType>(getEnv())
expectAssignable<string>(ENV_TYPE.WEAPP)
expectAssignable<string>(TARO_ENV_TYPE.WEAPP)
expectAssignable<Events>(eventCenter)
expectAssignable<Events>(new Events())
expectAssignable<object>(Taro)
expectAssignable<object>(TaroDefault)

// 组件与生命周期导出存在性检查
const _components = { View, Text, Button, Block, Slot, CustomWrapper, WebView, WebViewFromSubpath, adaptTaroProps }
const _hooks = { useRouter, useDidShow }
expectAssignable<ViewProps>({ className: 'box', catchMove: true })
expectAssignable<ButtonProps>({ openType: 'share' })
expectAssignable<WebViewProps>({ src: 'https://example.com', progressbarColor: '#000' })
void _components
void _hooks
