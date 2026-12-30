import type { SceneEditor, StudioLayer, StudioPose, StudioScene } from '@wevu/pixijs/studio'
import { drawStudioLayer, sampleStudioLayer } from '@wevu/pixijs/studio'

export const palette = ['#ffcc80', '#75e6d2', '#fc8473', '#faf8de', '#a797ff', '#5ebaef']
export const poses = ['disk', 'star', 'block', 'kite', 'arrow'] as const
export const names = ['圆形', '星芒', '方块', '菱形', '纸飞机']

export function nightFlight(): StudioScene {
  function layer(id: number, name: string, color: string, shape: StudioLayer['shape'], ...points: StudioPose[]): StudioLayer {
    return { id, name, color, shape, visible: true, keys: points.map((pose, index) => ({ pose, frame: index * 120 / (points.length - 1 || 1), ease: 'smooth' })) }
  }
  return {
    version: 1,
    fps: 30,
    lastFrame: 120,
    layers: [
      layer(1, '月轮', '#ffcc80', 'disk', [283, 70, 0, 2.2, 1]),
      layer(2, '回声', '#78e4cc', 'kite', [87, 59, 0, 0.64, 1], [87, 77, Math.PI, 0.9, 1], [87, 59, Math.PI * 2, 0.64, 1]),
      layer(3, '星标', '#faf8de', 'star', [188, 40, 0, 0.8, 1], [188, 40, Math.PI / 2, 0.48, 0.65], [188, 40, Math.PI, 0.8, 1]),
      layer(4, '夜航', '#78e4cc', 'arrow', [58, 153, -0.42, 1.3, 1], [139, 103, -0.28, 1.65, 1], [195, 88, 0.28, 1.6, 1], [252, 145, 0.3, 1.25, 1], [338, 106, -0.72, 1.3, 1]),
    ],
  }
}

export function boardArt(canvas: WechatMiniprogram.Canvas, editor: SceneEditor) {
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D
  const pose: StudioPose = [0, 0, 0, 1, 1]
  const preview: StudioPose = [0, 0, 0, 1, 1]
  function dot(x: number, y: number, radius: number, color: string) {
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.arc(x, y, radius, 0, Math.PI * 2)
    ctx.fill()
  }
  function mountains(points: number[], color: string) {
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.moveTo(0, 240)
    for (let i = 0; i < points.length; i++) {
      ctx.lineTo(i * 384 / (points.length - 1), points[i]!)
    }
    ctx.lineTo(384, 240)
    ctx.closePath()
    ctx.fill()
  }
  const peaks = [149, 170, 141, 174, 133, 186, 155, 172, 143, 163, 120]
  const ridges = [176, 191, 169, 158, 172, 189, 207, 174, 198, 167, 159]
  const shore = [187, 194, 212, 228, 212, 203, 220, 201, 175]
  function background() {
    ctx.fillStyle = '#192847'
    ctx.fillRect(0, 0, 384, 240)
    ctx.fillStyle = '#789bba'
    for (let i = 0; i < 49; i++) {
      const w = i % 9 ? 1 : 2
      ctx.fillRect((i * 137 + 79) % 370 + 7, i * i * 29 % 156 + 8, w, w)
    }
    mountains(peaks, '#34456a')
    mountains(ridges, '#266377')
    mountains(shore, '#173c51')
  }
  function timeline(layer?: StudioLayer) {
    const px = 348 / editor.scene.lastFrame
    ctx.fillStyle = '#172138'
    ctx.fillRect(0, 240, 384, 48)
    ctx.fillStyle = '#48617e'
    ctx.fillRect(18, 264, 348, 2)
    for (let i = 0; i <= 24; i++) {
      ctx.fillRect(18 + i * 14.5, 248, 1, i % 6 ? 3 : 7)
    }
    const cursor = 18 + px * editor.frame
    ctx.fillStyle = '#75e6d2'
    ctx.fillRect(18, 264, cursor - 18, 2)
    if (layer) {
      for (const key of layer.keys) {
        dot(18 + px * key.frame, 265, 4, '#ffe2a5')
      }
    }
    ctx.fillRect(cursor - 1, 247, 2, 34)
    dot(cursor, 265, 7, '#75e6d2')
    dot(cursor, 265, 3, '#142236')
  }
  return (playing: boolean, drag?: StudioPose) => {
    background()
    const selected = editor.selected
    if (!playing && selected?.visible && selected.keys.length > 1) {
      ctx.beginPath()
      for (let i = 0; i < selected.keys.length; i++) {
        const p = selected.keys[i]!.pose
        if (i === 0) {
          ctx.moveTo(p[0], p[1])
        }
        else {
          ctx.lineTo(p[0], p[1])
        }
      }
      ctx.strokeStyle = '#618ba2'
      ctx.lineWidth = 1
      ctx.stroke()
      for (const key of selected.keys) {
        dot(key.pose[0], key.pose[1], 3.5, '#ffe2a5')
      }
    }
    for (const layer of editor.scene.layers) {
      const value = layer === selected && drag ? drag : sampleStudioLayer(layer, editor.frame, pose)
      drawStudioLayer(ctx, layer, value)
    }
    if (!playing && selected?.visible) {
      const p = drag ?? sampleStudioLayer(selected, editor.frame, preview)
      const r = p[3] * 20 + 4
      ctx.strokeStyle = '#f2fff7'
      ctx.lineWidth = 1
      ctx.strokeRect(p[0] - r, p[1] - r, r * 2, r * 2)
      ctx.fillStyle = '#f2fff7'
      for (let i = -1; i <= 1; i += 2) {
        for (let j = -1; j <= 1; j += 2) {
          ctx.fillRect(p[0] + r * i - 2, p[1] + r * j - 2, 4, 4)
        }
      }
    }
    timeline(selected)
  }
}
