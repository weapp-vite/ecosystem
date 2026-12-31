import type { Container2D } from '@wevu/pixijs/2d'
import type { Pixels2D } from '@wevu/pixijs/effects'
import type { Showcase } from '../showcase/contract'
import { createBlendFilter2D, createGlyphAtlas2D, createMaskFilter2D, createVectorFeature2D, createVectorPath2D, createWebGLRenderer2D } from '@wevu/pixijs/effects'

function stamp(size: number, frame: boolean): Pixels2D {
  const pixels = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4
      if (frame) {
        const edge = Math.min(x, y, size - 1 - x, size - 1 - y)
        pixels[i] = 255
        pixels[i + 1] = 240
        pixels[i + 2] = 203
        pixels[i + 3] = edge === 0 || edge === 4 ? 205 : 0
      }
      else {
        const r = Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2) / (size * 0.5)
        pixels[i] = 255
        pixels[i + 1] = 100 + y
        pixels[i + 2] = 49 + x
        pixels[i + 3] = Math.round(255 * Math.max(0, Math.min(1, (1 - r) * 15)))
      }
    }
  }
  return { width: size, height: size, pixels }
}

function coast(stage: Container2D) {
  const art = stage.group()
  art.rect({ width: 384, height: 288, color: '#152845' })
  art.rect({ x: 12, y: 12, width: 360, height: 264, cornerRadius: 20, color: '#ffb876' })
  const sea = art.group({ clipRect: { x: 22, y: 24, width: 340, height: 238 } })
  const sun = sea.rect({ x: 248, y: 90, width: 88, height: 88, pivotX: 44, pivotY: 44, cornerRadius: 44, color: '#fff1b4' })
  sea.polygon([0, 141, 62, 72, 112, 119, 148, 101, 208, 153, 300, 88, 384, 154, 384, 270, 0, 270], { color: '#c46155' })
  sea.polygon([0, 74, 112, 132, 178, 159, 226, 138, 276, 158, 360, 107, 384, 108, 384, 268, 0, 268], { color: '#3c455f' })
  const bay = createVectorPath2D()
  bay.moveTo(0, 141)
  bay.bezierCurveTo(100, 208, 170, 126, 244, 165)
  bay.quadraticCurveTo(300, 186, 384, 129)
  bay.lineTo(384, 280)
  bay.lineTo(0, 280)
  bay.closePath()
  sea.path(bay, { fill: '#1b7581', stroke: '#ffe1a7', lineWidth: 2 })
  for (let i = 0; i < 11; i++) {
    sea.rect({ x: 165 + i * 89 % 169, y: 184 + i * 31 % 52, width: 15 + i % 5 * 3, height: 2, color: '#7dddc7', alpha: 0.75 })
  }
  sea.rect({ y: 206, width: 384, height: 64, color: '#112c44', alpha: 0.92 })
  sea.text('SOLSTICE', { x: 36, y: 246, font: 'bold 30px sans-serif', color: '#fff6da' })
  const number = sea.text('00:00', { x: 342, y: 242, align: 'right', font: '16px monospace', color: '#96efd9' })
  art.sprite(stamp(16, true), { x: 22, y: 24, width: 340, height: 238, slice: { top: 6, left: 6, bottom: 6, right: 6 } })
  return { art, sun, number }
}

function postcard(composite: boolean): Showcase {
  return {
    title: composite ? '光圈与叠色' : '落日印刷所',
    kind: 'webgl',
    actions: composite ? ['光圈', '反向', '叠加', '差值'] : ['日落', '月光', '静帧', '回收'],
    create(canvas) {
      const atlas = createGlyphAtlas2D({ createCanvas: (width, height) => wx.createOffscreenCanvas({ type: '2d', width, height }), size: 256 })
      const view = createWebGLRenderer2D(canvas, { features: [createVectorFeature2D(), atlas], capacity: 1024, maxTextureBytes: 4 * 1024 * 1024 })
      const { art, sun, number } = coast(view.stage)
      view.cache(art)
      const glass = view.texture(stamp(128, false))
      const rect = { x: 74, y: 26, width: 236, height: 236 }
      const filters = [
        [createMaskFilter2D(glass, { rect })],
        [createMaskFilter2D(glass, { invert: true, channel: 'luminance', rect })],
        [createBlendFilter2D(glass, { mode: 'overlay', rect })],
        [createBlendFilter2D(glass, { mode: 'difference', rect })],
      ]
      let horizontal = 248
      let reclaim = true
      return {
        dragAction: 0,
        pick(x, y) {
          if (composite) {
            rect.x = x - 118
            rect.y = y - 118
          }
          else {
            horizontal = Math.max(64, Math.min(320, x))
          }
        },
        reset() {
          horizontal = 248
          rect.x = 74
          rect.y = 26
          reclaim = true
        },
        render(time, action) {
          if (!composite && action === 3 && reclaim) {
            view.trim()
            reclaim = false
          }
          const t = !composite && action === 2 ? 0 : time
          sun.x = horizontal
          sun.y = 90 + 38 * Math.sin(t * 0.8)
          sun.color = !composite && action === 1 ? '#baf9fb' : '#fff1b4'
          number.text = `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(Math.floor(t) % 60).padStart(2, '0')}`
          view.render(composite ? filters[action] : undefined)
          const s = view.stats
          return `字形 ${atlas.stats.glyphs} · 重建 ${s.rebuilt} · 顶点 ${s.uploadedBytes} B · 纹理 ${Math.ceil(s.textureBytes / 1024)} KiB · ${s.passes} 遍滤镜`
        },
        dispose: view.dispose,
      }
    },
  }
}

export const ink = postcard(false)
export const lens = postcard(true)
