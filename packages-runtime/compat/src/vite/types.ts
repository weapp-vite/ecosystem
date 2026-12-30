/**
 * `@weapp-vite/compat` 支持的生态目标类型。
 */
export type WeappCompatTarget = 'taro' | 'uni'

/**
 * `@nutui/nutui-react-taro` 按需组件与样式导入配置。
 */
export interface TaroCompatNutuiOptions {
  /**
   * 按需自动注入的组件样式类型：
   * - `'css'`：注入预编译 CSS（`@nutui/nutui-react-taro/dist/es/packages/<name>/style/css`），默认项，无需额外配置 Sass；
   * - `'scss'`：注入组件源码 SCSS（`@nutui/nutui-react-taro/dist/es/packages/<name>/style/index`）；
   * - `false`：仅重写组件 JS 按需路径，不自动注入样式。
   */
  style?: 'css' | 'scss' | false
}

/**
 * Taro 生态兼容配置项（不含 `target` 字段，供 `taroCompat()` 便捷封装与 `WeappCompatTaroOptions` 复用）。
 */
export interface TaroCompatPluginOptions {
  /**
   * 设计稿基准宽度（单位：px），用于 `pxTransform` 计算，默认 `750`。
   * 若使用 NutUI React Taro 等以 `375` 为设计稿基准的组件库，可设为 `375`。
   */
  designWidth?: number
  /**
   * 设计稿宽度到设备像素换算比例的映射表，用于 `pxTransform` 自定义换算规则。
   */
  deviceRatio?: Record<number, number>
  /**
   * 是否启用严格诊断模式，默认 `false`。
   * - 无论该项如何配置，`@tarojs/runtime` 与 `@tarojs/react` 均会直接报错阻止构建。
   * - 当设为 `true` 时，`@tarojs/plugin-*` 与 `react-dom`（如 NutUI Tier 3 依赖 Portal 的组件）也会直接报错；为 `false` 时输出中文迁移警告。
   */
  strict?: boolean
  /**
   * 可选的目标平台覆盖值（例如 `'WEAPP'`、`'ALIPAY'`、`'TT'`、`'WEB'`），
   * 将注入为编译期常量 `__WEAPP_TARO_PLATFORM__`，供 `getEnv()` 在多端小程序与 Web 边界下读取。
   */
  platform?: string
  /**
   * 是否启用 `@nutui/nutui-react-taro` 按需组件与样式重写，默认 `false`。
   * 设为 `true` 等价于 `{ style: 'css' }`，会将根入口具名组件导入自动改写为单组件子路径并注入对应样式，
   * 避免遍历根桶文件触发未使用的 Tier 3 `react-dom` / `lottie` 依赖，并大幅缩减 WXSS 体积。
   */
  nutui?: boolean | TaroCompatNutuiOptions
}

/**
 * `weappCompat({ target: 'taro', ... })` 的 Taro 生态配置项。
 */
export interface WeappCompatTaroOptions extends TaroCompatPluginOptions {
  /**
   * 启用 Taro 生态兼容（React 19 + `@weapp-vite/react` 路线）。
   */
  target: 'taro'
}

/**
 * `weappCompat({ target: 'uni', ... })` 的 uni-app 生态配置项。
 */
export interface WeappCompatUniOptions {
  /**
   * 启用 uni-app 生态兼容（Vue / Wevu 路线，Phase 0 实验骨架）。
   */
  target: 'uni'
  /**
   * 可选的目标平台覆盖值（例如 `'WEAPP'`、`'ALIPAY'`、`'TT'`），
   * 将注入为编译期常量 `__WEAPP_UNI_PLATFORM__`。
   */
  platform?: string
  /**
   * 是否启用严格诊断模式，默认 `false`。
   * 当设为 `true` 时，导入未支持的 `@dcloudio/uni-*` 内部运行时包会直接报错；为 `false` 时输出中文迁移警告。
   */
  strict?: boolean
}

/**
 * 统一兼容插件 `weappCompat()` 的可辨识联合配置项。
 */
export type WeappCompatOptions = WeappCompatTaroOptions | WeappCompatUniOptions

/**
 * 不兼容依赖的诊断分类。
 */
export type UnsupportedImportKind
  = | 'taro-runtime'
    | 'taro-react'
    | 'taro-plugin'
    | 'react-dom'
    | 'uni-internal'
