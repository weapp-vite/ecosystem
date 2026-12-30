import { createWeapi } from '@weapp-core/api'

/**
 * 标记当前 `@weapp-vite/compat/uni` 处于 Phase 0 实验骨架阶段；
 * 完整的 uni-app 生命周期与组件运行时适配将在后续版本中基于 `wevu` 持续完善。
 */
export const UNI_COMPAT_EXPERIMENTAL = true

/**
 * uni-app 兼容 API 实例类型（基于 `@weapp-core/api` 的多端小程序适配层）。
 */
export type UniCompatApi = ReturnType<typeof createWeapi>

/**
 * 创建基于 `@weapp-core/api` 的 `uni` API 代理实例。
 *
 * 自动解析当前运行宿主（微信 `wx`、支付宝 `my`、抖音 `tt`、百度 `swan` 等）小程序全局对象，
 * 避免直接硬编码单一平台全局 API。
 */
export function createUniApi(options?: Parameters<typeof createWeapi>[0]): UniCompatApi {
  return createWeapi(options)
}

/**
 * 默认 `uni` 兼容 API 单例（Phase 0 骨架，复用 `@weapp-core/api` 多端适配器）。
 */
export const uni: UniCompatApi = createUniApi()

export default uni
