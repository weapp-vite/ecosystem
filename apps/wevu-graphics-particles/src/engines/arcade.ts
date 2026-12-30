import { useGraphicsPageLite } from '@wevu/pixijs'
import { onResize, ref } from 'wevu'

/** 独立游戏共用安全区、画布计时和本地最高分；绘制与触控使用同一逻辑坐标。 */
export function useArcadeScreen(storageKey: string, width: number, height: number) {
  const page = useGraphicsPageLite({ maxPixelRatio: 2, frameClock: 'canvas' })
  function bottomInset() {
    const info = wx.getWindowInfo?.() ?? wx.getSystemInfoSync()
    const bottom = info.safeArea ? Math.max(0, info.screenHeight - info.safeArea.bottom) : 0
    return `${bottom}px`
  }
  const inset = ref(bottomInset())
  onResize(() => {
    inset.value = bottomInset()
    wx.nextTick(page.refresh)
  })
  let best = 0
  let saved = 0
  let scale = 1
  let left = 0
  try {
    const value = wx.getStorageSync(storageKey)
    if (Number.isSafeInteger(value) && value > 0) {
      saved = best = value
    }
  }
  catch {
    // 存储不可用时，本次会话仍保留最高分。
  }
  return {
    page,
    inset,
    layout(size: { width: number, height: number }, logicalHeight = height) {
      scale = Math.min(size.width / width, size.height / logicalHeight)
      left = (size.width - width * scale) / 2
    },
    project(point: { x: number, y: number }) {
      return { x: (point.x - left) / scale, y: point.y / scale }
    },
    record(score: number) {
      best = Math.max(best, score)
      return best
    },
    save() {
      if (best > saved) {
        try {
          wx.setStorageSync(storageKey, best)
          saved = best
        }
        catch {
          // 下次暂停或结算时重试。
        }
      }
    },
  }
}
