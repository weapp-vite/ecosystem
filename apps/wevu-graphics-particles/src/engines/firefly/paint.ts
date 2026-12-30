import type { CanvasTarget } from '@wevu/pixijs'
import type { createNight } from './game'
import { createWeappOffscreenCanvas } from '@wevu/pixijs'
import { createParticleBatch2D } from '@wevu/pixijs/2d'
import { paintForest, paintSprite } from './art'
import { capacity, height, radii, width } from './game'

export type Night = ReturnType<typeof createNight>
// 森林占据前 920 像素，角色、特效和跟随光圈共用下方一排，留出双线性采样边距。
const frames = Array.from({ length: 9 }, (_, i) => ({ x: 68 * i + 1, y: 923, width: 66, height: 66 }))
const sizes = frames.map((_, i) => {
  const size = i < 8 ? radii[i]! * 66 / 24 : 52
  return { width: size, height: size, anchorX: 0.5, anchorY: 0.5 }
})
function tile(c: CanvasRenderingContext2D, kind: number) {
  if (kind < 8) {
    paintSprite(c, kind)
    return
  }
  c.beginPath()
  c.arc(0, 0, 30, 0, Math.PI * 2)
  c.strokeStyle = '#c1f9da'
  c.lineWidth = 2
  c.stroke()
}
function atlas() {
  const sheet = createWeappOffscreenCanvas({ width: 680, height: 992 })
  const c = sheet?.getContext('2d') as CanvasRenderingContext2D | undefined
  if (!sheet || !c) {
    throw new Error('无法创建森林图集')
  }
  c.save()
  // 林缘树叶会越出场地，必须裁在背景区内，避免污染下方的透明精灵格。
  c.scale(2, 2)
  c.beginPath()
  c.rect(0, 0, width, height)
  c.clip()
  paintForest(c)
  c.restore()
  for (let i = 0; i < frames.length; i++) {
    c.save()
    c.translate(34 + i * 68, 956)
    c.beginPath()
    c.rect(-33, -33, 66, 66)
    c.clip()
    tile(c, i)
    c.restore()
  }
  return sheet
}

// 无 WebGL 或离屏画布的宿主沿用同一组实体和坐标，不重启游戏。
function software(canvas: CanvasTarget, game: Night) {
  const context = canvas.getContext('2d') as CanvasRenderingContext2D | null
  if (!context) {
    throw new Error('画布不可用')
  }
  const c = context
  const groups = [game.drops, game.enemies, game.shots, game.sparks]
  const sheet = createWeappOffscreenCanvas({ width: 680, height: 920 })
  const background = sheet?.getContext('2d') as CanvasRenderingContext2D | undefined
  if (background) {
    background.scale(2, 2)
    paintForest(background)
  }
  function draw(kind: number, x: number, y: number, angle: number, alpha: number) {
    c.save()
    c.translate(x, y)
    c.rotate(angle)
    const scale = sizes[kind]!.width / 66
    c.scale(scale, scale)
    c.globalAlpha = alpha
    tile(c, kind)
    c.restore()
  }
  return {
    backend: 'Canvas 2D',
    resize(w: number, h: number, dpr: number) {
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
    },
    render() {
      c.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0)
      if (background && sheet) {
        c.drawImage(sheet as unknown as CanvasImageSource, 0, 0, width, height)
      }
      else {
        paintForest(c)
      }
      for (const group of groups) {
        for (const item of group) {
          draw(item.kind, item.x, item.y, item.angle, item.alpha)
        }
      }
      const p = game.player
      draw(0, p.x, p.y, p.angle, game.invulnerable ? 0.65 : 1)
      if (game.tracking) {
        draw(8, p.x, p.y, 0, 0.85)
      }
    },
  }
}

export function createPainter(canvas: CanvasTarget, game: Night, restored: () => void, flat: boolean) {
  if (flat) {
    return software(canvas, game)
  }
  const batch = createParticleBatch2D(canvas, atlas(), { capacity: capacity + 2, onRestored: restored })
  const kinds = new Int8Array(batch.capacity).fill(-1)
  batch.setFrame(0, { x: 0, y: 0, width: 680, height: 920 }, { width, height, anchorX: 0, anchorY: 0 })
  let count = 1
  function put(kind: number, x: number, y: number, angle: number, alpha: number) {
    if (x < -22 || x > width + 22 || y < -22 || y > height + 22) {
      return
    }
    const slot = count++
    if (kinds[slot] !== kind) {
      batch.setFrame(slot, frames[kind]!, sizes[kind]!)
      kinds[slot] = kind
    }
    batch.x[slot] = x
    batch.y[slot] = y
    batch.alpha[slot] = alpha
    batch.rotation[slot] = angle
  }
  const groups = [game.drops, game.enemies, game.shots, game.sparks]
  return {
    get backend() { return batch.backend },
    resize(w: number, h: number, dpr: number) {
      batch.resize(width, height, Math.min(w / width, h / height) * dpr)
    },
    render() {
      count = 1
      for (const group of groups) {
        for (const item of group) {
          put(item.kind, item.x, item.y, item.angle, item.alpha)
        }
      }
      const p = game.player
      put(0, p.x, p.y, p.angle, game.invulnerable && Math.floor(game.invulnerable * 10) % 2 ? 0.44 : 1)
      if (game.tracking) {
        put(8, p.x, p.y, 0, 0.85)
      }
      batch.count = count
      batch.commit()
      batch.render()
    },
    dispose: batch.dispose,
  }
}
