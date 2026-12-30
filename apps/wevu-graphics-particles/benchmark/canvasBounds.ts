import { onHide, onPageScroll, onResize, onShow, onUnload } from 'wevu'

interface Bounds { left: number, top: number, width: number, height: number }

/** 固定绘图分辨率的页面只刷新逻辑触摸区域，不重建画布或物理世界。 */
export function useCanvasBounds(selector: string, cancel?: () => void, resized?: () => void) {
  let rect: Bounds | undefined
  let scrollTop = 0
  let id = 0
  let visible = true
  let pending = false
  function attach(box: Bounds) {
    id++
    const changed = rect && (rect.width !== box.width || rect.height !== box.height)
    const { width, height, left, top } = box
    rect = Object.assign(rect ?? {}, { width, height, left, top })
    pending = !(width > 0 && height > 0)
    if (changed && !pending) {
      resized?.()
    }
    return rect
  }
  function refresh() {
    if (!visible || !rect) {
      return
    }
    cancel?.()
    pending = true
    const token = ++id
    wx.nextTick(() => {
      if (id === token) {
        wx.createSelectorQuery().select(selector).boundingClientRect().exec(([box]) => {
          if (id === token && box) {
            attach(box)
          }
        })
      }
    })
  }
  function hide() {
    visible = false
    id++
  }
  onPageScroll((event: unknown) => {
    const top = (event as { scrollTop: number }).scrollTop
    if (rect) {
      rect.top += scrollTop - top
    }
    scrollTop = top
  })
  onResize(refresh)
  onHide(hide)
  onUnload(hide)
  onShow(() => {
    visible = true
    refresh()
  })
  return {
    attach,
    get current() { return visible && !pending ? rect : undefined },
  }
}
