/** 每个方向的滤镜采样比例；不改变画布、精灵、遮罩及最终合成分辨率。 */
export type FilterScale2D = 1 | 0.5 | 0.25

/** 根据实际帧间隔调节离屏采样。连续超预算才降级，恢复需要更长的稳定窗口。 */
export function createAdaptiveFilterQuality2D(budgetMs = 1000 / 60) {
  if (!Number.isFinite(budgetMs) || budgetMs <= 0) {
    throw new RangeError('Expected a positive frame budget')
  }
  let scale: FilterScale2D = 1
  let count = 0
  let slow = 0
  let stable = 0
  function reset() {
    scale = 1
    count = slow = stable = 0
  }
  return {
    get scale() { return scale },
    reset,
    sample(frameMs: number): FilterScale2D {
      if (!Number.isFinite(frameMs) || frameMs <= 0) {
        return scale
      }
      if (frameMs > budgetMs * 1.15) {
        slow++
      }
      if (++count === 12) {
        if (slow >= 4) {
          scale = scale === 1 ? 0.5 : 0.25
          stable = 0
        }
        else if (!slow) {
          if (++stable === 4) {
            scale = scale === 0.25 ? 0.5 : 1
            stable = 0
          }
        }
        else {
          stable = 0
        }
        count = slow = 0
      }
      return scale
    },
  }
}
