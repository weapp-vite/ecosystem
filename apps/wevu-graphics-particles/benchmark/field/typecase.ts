import type { Showcase } from '../showcase/contract'
import { createGlyphAtlas2D, createVectorFeature2D, createWebGLRenderer2D } from '@wevu/pixijs/effects'

export const typecase = {
  title: '活字转盘',
  kind: 'webgl',
  actions: ['轮换', '半幅', '低显存', '静帧'],
  create(canvas) {
    const atlas = createGlyphAtlas2D({ createCanvas: (width, height) => wx.createOffscreenCanvas({ type: '2d', width, height }), size: 96, maxPages: 3, idleFrames: 24 })
    const view = createWebGLRenderer2D(canvas, { features: [createVectorFeature2D(), atlas] })
    const stage = view.stage
    const plinth = stage.group()
    plinth.rect({ width: 384, height: 288, color: '#0b1e36' })
    plinth.text('TYPE / 01', { x: 26, y: 39, color: '#91ece0', font: 'bold 16px monospace' })
    plinth.rect({ x: 25, y: 52, width: 334, height: 2, color: '#215072' })
    const labels = Array.from({ length: 6 }, (_, i) => {
      const x = 26 + (i % 3) * 114
      const y = 72 + Math.floor(i / 3) * 96
      plinth.rect({ x, y, width: 103, height: 84, color: i % 2 ? '#29476a' : '#195b64', cornerRadius: 14 })
      return plinth.text('', { x: x + 51, y: y + 57, align: 'center', font: 'bold 40px monospace', color: i % 2 ? '#ffd485' : '#c2fff0' })
    })
    view.cache(plinth)
    const blur = [{ type: 'blur' as const, radius: 2 }]
    const area = 384 * 288
    let mode = -1
    let last = -1
    function draw(time: number, action: number) {
      if (mode !== action) {
        mode = action
        view.setTextureBudget(3 * 96 * 96 * 4 + 512 + area * (action === 1 ? 6 : action === 2 ? 4.5 : 16))
      }
      const tick = action === 3 ? 0 : Math.floor(time * 5)
      if (tick !== last) {
        last = tick
        for (let i = 0; i < labels.length; i++) {
          labels[i]!.text = String.fromCharCode(65 + ((tick * 6 + i) % 26))
        }
      }
      view.render(action === 1 || action === 2 ? blur : undefined)
    }
    return {
      stats: view.stats,
      atlas: atlas.stats,
      pick() { view.memoryPressure() },
      draw,
      render(time, action) {
        draw(time, action)
        const a = atlas.stats
        const s = view.stats
        return `字库 ${a.pages} 页 · 淘汰 ${a.evictions} · 整理 ${a.compactions} · 采样 ${s.filterScale} · ${Math.ceil(s.textureBytes / 1024)} KiB`
      },
      dispose: view.dispose,
    }
  },
} satisfies Showcase
