import { createWeappOffscreenCanvas } from '@wevu/pixijs'

export function starSheet() {
  const sheet = createWeappOffscreenCanvas({ width: 128, height: 32 })
  if (!sheet) {
    throw new Error('当前宿主不支持离屏画布')
  }
  const ink = sheet.getContext('2d') as CanvasRenderingContext2D
  const colors = ['#a48aff', '#5eeed0', '#ffd595', '#fa84bd']
  for (let i = 0; i < colors.length; i++) {
    ink.fillStyle = colors[i]!
    ink.beginPath()
    const points = i + 4
    for (let j = 0; j < points * 2; j++) {
      const angle = Math.PI * j / points
      const r = j % 2 ? 5 : 15
      ink.lineTo(16 + i * 32 + Math.cos(angle) * r, 16 + Math.sin(angle) * r)
    }
    ink.closePath()
    ink.fill()
  }
  return sheet
}
