import type { GraphicsPageLiteOptions, GraphicsPageOptions } from './page'
import { onHide, onReady, onResize, onShow, onUnload } from 'wevu'
import { createGraphicsPage, createGraphicsPageLite } from './page'

const pageHooks = { onReady, onShow, onHide, onUnload, onResize }

/** 在 Wevu 页面的同步 setup 中使用画布场景，无需手动注册页面生命周期。 */
export function useGraphicsPage(options?: GraphicsPageOptions): ReturnType<typeof createGraphicsPage> {
  return createGraphicsPage(pageHooks, options)
}

/** 只需要画布、布局和动画时钟的 Wevu 页面。 */
export function useGraphicsPageLite(options?: GraphicsPageLiteOptions) {
  return createGraphicsPageLite(pageHooks, options)
}
