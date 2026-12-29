/**
 * `@weapp-vite/taro-compat` Vite 插件配置项。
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
}

/**
 * 不兼容依赖的诊断分类。
 */
export type UnsupportedImportKind = 'taro-runtime' | 'taro-react' | 'taro-plugin' | 'react-dom'
