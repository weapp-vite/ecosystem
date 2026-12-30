import { taroApi } from './api'
import { ENV_TYPE, getEnv } from './env'

declare const __WEAPP_TARO_DESIGN_WIDTH__: number | undefined

const DEFAULT_DESIGN_WIDTH = 750

function formatNumber(value: number): string {
  return String(Number(value.toFixed(4)))
}

function resolveDesignWidth(designWidth?: number): number {
  if (typeof designWidth === 'number' && Number.isFinite(designWidth) && designWidth > 0) {
    return designWidth
  }

  const globalRecord = globalThis as Record<string, unknown>
  const globalDesignWidth = globalRecord.__WEAPP_TARO_DESIGN_WIDTH__
  if (typeof globalDesignWidth === 'number' && Number.isFinite(globalDesignWidth) && globalDesignWidth > 0) {
    return globalDesignWidth
  }

  if (typeof __WEAPP_TARO_DESIGN_WIDTH__ === 'number' && Number.isFinite(__WEAPP_TARO_DESIGN_WIDTH__) && __WEAPP_TARO_DESIGN_WIDTH__ > 0) {
    return __WEAPP_TARO_DESIGN_WIDTH__
  }

  return DEFAULT_DESIGN_WIDTH
}

/**
 * @description 将设计稿像素尺寸转换为目标平台单位。
 * 小程序环境返回 `${rpx}rpx`（默认基准宽度 750，NutUI 等场景可配置为 375）；Web 环境返回 `${px}px`。
 */
export function pxTransform(size: number, designWidth?: number): string {
  const resolvedDesignWidth = resolveDesignWidth(designWidth)
  const rpx = (size * 750) / resolvedDesignWidth

  if (getEnv() === ENV_TYPE.WEB) {
    return `${formatNumber(rpx / 2)}px`
  }

  return `${formatNumber(rpx)}rpx`
}

/**
 * @description 在下一个渲染周期执行回调；优先使用小程序宿主 `nextTick`，否则回退到微任务队列。
 */
export function nextTick(cb?: () => void): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const run = () => {
      try {
        cb?.()
        resolve()
      }
      catch (error) {
        reject(error)
      }
    }

    const runtimeAdapter = taroApi.getAdapter() as { nextTick?: (callback: () => void) => void } | undefined
    if (typeof runtimeAdapter?.nextTick === 'function') {
      runtimeAdapter.nextTick(run)
      return
    }

    const globalWx = (globalThis as Record<string, unknown>).wx as { nextTick?: (callback: () => void) => void } | undefined
    if (typeof globalWx?.nextTick === 'function') {
      globalWx.nextTick(run)
      return
    }

    void Promise.resolve().then(run)
  })
}

/**
 * @description 安全获取当前页面栈数组，非小程序宿主环境下回退返回空数组。
 */
export function getCurrentPages<T = Record<string, unknown>>(): T[] {
  const globalGetCurrentPages = (globalThis as Record<string, unknown>).getCurrentPages
  if (typeof globalGetCurrentPages !== 'function') {
    return []
  }

  const pages = (globalGetCurrentPages as () => unknown)()
  return Array.isArray(pages) ? (pages as T[]) : []
}
