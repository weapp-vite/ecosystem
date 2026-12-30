export const height = 478
export const rail = { left: 94, right: 314, row: 50, radius: 17 }
export const canvasHeight = height + 2 * rail.row
const span = rail.right - rail.left
export function knobX(value: number) {
  return rail.left + span * value
}
export function knobY(index: number) {
  return height + (index + 0.5) * rail.row
}

/** 命中以实际绘制圆心为准；按下不改值，保留指尖与圆心的水平偏移。 */
export function grabRail(settings: readonly number[], x: number, y: number) {
  for (let i = 0; i < 2; i++) {
    const value = settings[i]!
    if ((x - knobX(value)) ** 2 + (y - knobY(i)) ** 2 <= (rail.radius + 4) ** 2) {
      return { side: i, at: (nextX: number) => Math.max(0, Math.min(1, value + (nextX - x) / span)) }
    }
  }
}
