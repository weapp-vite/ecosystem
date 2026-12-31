import type { Container2D } from '@wevu/pixijs/2d'
import type { TileSource2D } from '@wevu/pixijs/studio'
import type { Showcase } from './contract'
import { createRenderer2D } from '@wevu/pixijs/2d'
import { createSdfFont2D, createSkeleton2D, createTileMap2D } from '@wevu/pixijs/studio'

const snow = '#efffff'
const ice = '#7cf6df'
const amber = '#ffb456'
const navy = '#10192f'

function box(node: Container2D, color: string, x: number, y: number, width: number, height: number, cornerRadius = 0) {
  return node.rect({ color, x, y, width, height, cornerRadius })
}

function horizon(stage: Container2D) {
  box(stage, navy, 0, 0, 384, 288)
  const glow = stage.group()
  box(glow, '#33477b', 0, 64, 384, 150)
  glow.polygon([0, 48, 166, 65, 265, 54, 384, 28, 384, 80, 0, 80], { color: '#202f59' })
  glow.polygon([0, 105, 184, 72, 384, 86, 384, 175, 0, 175], { color: '#387797' })
  glow.polygon([0, 120, 165, 86, 384, 91, 384, 112, 0, 160], { color: '#4fa4ae' })
  for (let i = 0; i < 38; i++) {
    const x = (i * 71 + 131) % 380
    const y = (i * i * 11 + 20) % 90
    if (x > 111 || y > 54) {
      box(stage, i % 3 ? '#7699ba' : snow, x, y, 2, 2)
    }
  }
  const sun = stage.group({ x: 299, y: 77 })
  box(sun, '#ffecab', -51, -51, 102, 102, 51).alpha = 0.12
  box(sun, '#ffdf91', -42, -42, 84, 84, 42).alpha = 0.19
  const disc = box(sun, '#fff6cb', -34, -34, 68, 68, 34)
  box(sun, '#ffdb93', -72, 9, 66, 3)
  box(sun, '#ffdb93', -20, 17, 87, 2)
  const peaks = stage.group()
  for (let i = 0; i < 9; i++) {
    const x = i * 96
    const y = [117, 82, 121, 101][i % 4]
    const peak = peaks.group({ x, y })
    peak.polygon([-116, 128, 0, 0, 109, 128], { color: '#345880' })
    peak.polygon([0, 0, 26, 79, 10, 68, 32, 128, 112, 128], { color: '#264069' })
    peak.polygon([-35, 39, 0, 0, 28, 32, 11, 23, 10, 33, -2, 17, -15, 33, -19, 27], { color: '#a8deeb' })
  }
  const forest = stage.group()
  box(forest, '#152945', 0, 187, 768, 64)
  for (let i = 0; i < 32; i++) {
    const x = i * 24
    const y = 130 + ((i % 16) * 71) % 48
    forest.polygon([x - 23, 191, x - 10, y + 27, x - 15, y + 28, x, y, x + 15, y + 28, x + 9, y + 27, x + 22, 191], { color: '#152945' })
  }
  return { glow, peaks, forest, disc }
}

function track() {
  const road = (light: string, shadow: string) => (tile: Container2D) => {
    box(tile, shadow, 0, 0, 32, 32)
    box(tile, light, 0, 0, 32, 7)
    box(tile, snow, 0, 0, 32, 2)
    tile.polygon([0, 7, 26, 7, 15, 19, 9, 13, 0, 22], { color: light, alpha: 0.43 })
    tile.polygon([32, 10, 32, 32, 9, 32], { color: '#223959' })
    box(tile, navy, 0, 30, 32, 2)
  }
  const atlas: TileSource2D[] = [
    road(ice, '#236381'),
    road(amber, '#ab5353'),
    (tile) => {
      box(tile, '#162640', 0, 0, 32, 32)
      tile.polygon([0, 0, 32, 0, 32, 7, 17, 17, 9, 11, 0, 19], { color: '#223959' })
      box(tile, '#386188', 8, 6, 8, 2)
    },
    (tile) => {
      tile.polygon([4, 32, 4, 18, 10, 12, 16, 24, 19, 4, 25, 0, 30, 12, 23, 32], { color: '#34b6ce' })
      tile.polygon([19, 4, 25, 0, 22, 20, 16, 30], { color: ice })
      tile.polygon([4, 18, 10, 12, 9, 27], { color: snow })
    },
    (tile) => {
      box(tile, '#c2593c', 14, 14, 4, 18)
      tile.polygon([16, 0, 26, 12, 16, 24, 6, 12], { color: amber })
      tile.polygon([16, 5, 21, 12, 16, 19, 11, 12], { color: '#fff6cb' })
    },
  ]
  const columns = 60
  const map = createTileMap2D({ columns, rows: 3, tileWidth: 32, tileHeight: 32, atlas })
  map.root.y = 192
  let last = -1
  function update(offset: number, action: number) {
    if (last !== action) {
      for (let x = 0; x < columns; x++) {
        map.set(x, 0, x % 6 === 1 || x % 12 === 9 ? (action === 2 ? 4 : 3) : -1)
        map.set(x, 1, action === 2 ? 1 : 0)
        map.set(x, 2, x % 6 === 4 ? -1 : 2)
      }
      last = action
    }
    return map.update(offset % 1536, 0, 384, 96)
  }
  return { root: map.root, update }
}

function courier() {
  function cycle(a: number, b: number) {
    return [{ at: 0, value: a }, { at: 0.5, value: b }, { at: 1, value: a }]
  }
  const rig = createSkeleton2D([
    { y: cycle(0, -4), rotation: cycle(0.07, 0.15) },
    { parent: 0, x: 6, y: -15, rotation: cycle(-1.2, 0.48) },
    { parent: 0, x: 3, rotation: cycle(0.64, -0.85) },
    { parent: 2, y: 13, rotation: cycle(0.65, 0.12) },
    { parent: 0, x: -5, rotation: cycle(-0.85, 0.64) },
    { parent: 4, y: 13, rotation: cycle(0.12, 0.65) },
    { parent: 0, x: -11, y: -23, rotation: cycle(-0.2, 0.1) },
    { parent: 6, x: -24, rotation: cycle(0.28, -0.3) },
    { parent: 0 },
    { parent: 0, x: -9, y: -15, rotation: cycle(1.28, -0.85) },
    { parent: 9, y: 14, rotation: cycle(-0.48, -0.94) },
    { parent: 0, x: 2, y: -37, rotation: cycle(-0.06, -0.14) },
  ], 0.68)
  const [, farArm, farThigh, farBoot, thigh, boot, scarf, tail, coat, arm, glove, head] = rig.bones
  box(farArm, '#7093ad', -4, 0, 10, 24, 5)
  box(farArm, amber, -5, 17, 12, 11, 4)
  box(farThigh, '#426584', -5, -4, 10, 20, 4)
  box(farBoot, '#365370', -5, -4, 11, 18, 4)
  box(farBoot, '#7cabc2', -5, 10, 18, 8, 3)
  box(thigh, '#547f9e', -6, -3, 12, 20, 5)
  box(boot, '#d2e9ed', -6, -4, 12, 20, 4)
  box(boot, amber, -6, 9, 21, 8, 3)
  box(boot, navy, -6, 15, 21, 3)
  box(scarf, '#ff7b47', -25, -4, 27, 9)
  tail.polygon([1, -4, -28, -9, -20, 0, -28, 6, 1, 5], { color: '#ffae52' })
  const flame = coat.group({ x: -16, y: 0 })
  flame.polygon([-5, -2, -2, 38, 5, -2], { color: ice })
  flame.polygon([-3, -2, -1, 22, 3, -2], { color: snow })
  box(coat, '#466585', -22, -21, 12, 24, 4)
  box(coat, ice, -21, -17, 6, 9, 2)
  box(coat, snow, -13, -24, 27, 29, 9)
  box(coat, '#9fc7d9', -12, -2, 25, 7, 3)
  box(coat, '#fc7048', -16, -27, 33, 9, 4)
  box(arm, '#96b9cc', -6, -6, 12, 23, 6)
  box(glove, snow, -5, -5, 11, 18, 5)
  box(glove, '#fd9749', -6, 7, 13, 11, 5)
  box(head, '#a7c4d6', -22, -18, 46, 35, 13)
  box(head, snow, -22, -20, 47, 34, 14)
  box(head, '#183350', -7, -14, 34, 23, 10)
  box(head, ice, 3, -7, 4, 9, 2)
  box(head, ice, 15, -7, 4, 9, 2)
  box(head, '#527594', -24, -10, 13, 20, 6)
  box(head, amber, -22, -7, 8, 13, 4)
  box(head, '#96b9cc', -14, -30, 3, 14)
  box(head, amber, -16, -34, 7, 7, 4)
  return { rig, flame }
}

export const tiles: Showcase = {
  title: '极地信使',
  kind: '2d',
  actions: ['冰原疾跑', '喷气飞跃', '点亮晶桥'],
  create(canvas) {
    const { stage, render } = createRenderer2D(canvas)
    const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D
    const { glow, peaks, forest, disc } = horizon(stage)
    const map = track()
    stage.addChild(map.root)
    const shadow = box(stage, navy, 116, 222, 60, 6, 3)
    const { rig, flame } = courier()
    stage.addChild(rig.root)
    const flakes = Array.from({ length: 24 }, (_, i) => box(stage, snow, 0, 0, 2 + i % 3, 2, 1))
    const font = createSdfFont2D({
      R: { advance: 7, strokes: [[0, 7, 0, 0, 4, 0, 5, 1, 5, 3, 4, 4, 0, 4], [2, 4, 5, 7]] },
      U: { advance: 7, strokes: [[0, 0, 0, 6, 1, 7, 4, 7, 5, 6, 5, 0]] },
      N: { advance: 7, strokes: [[0, 7, 0, 0, 5, 7, 5, 0]] },
      J: { advance: 7, strokes: [[5, 0, 5, 6, 4, 7, 1, 7, 0, 6, 0, 5]] },
      E: { advance: 7, strokes: [[5, 0, 0, 0, 0, 7, 5, 7], [0, 3.5, 4, 3.5]] },
      T: { advance: 7, strokes: [[0, 0, 5, 0], [2.5, 0, 2.5, 7]] },
      S: { advance: 7, strokes: [[5, 0, 1, 0, 0, 1, 0, 2.5, 1, 3.5, 4, 3.5, 5, 4.5, 5, 6, 4, 7, 0, 7]] },
    }, 3, 0.56)
    const labels = ['RUN', 'JET', 'SUN']
    const speeds = [84, 149, 110]
    const markers = speeds.map((_, i) => box(stage, ice, 18 + i * 22, 51, 18, 3))
    return {
      render(time, action) {
        const flying = action === 1
        const solar = action === 2
        const distance = time * speeds[action]
        const tiles = map.update(Math.floor(distance), action)
        peaks.x = -((distance * 0.12) % 384)
        forest.x = -((distance * 0.4) % 384)
        glow.alpha = solar ? 0.5 : 1
        disc.color = solar ? amber : '#fff6cb'
        const phase = rig.sample(time * (flying ? 0.45 : solar ? 1.3 : 1))
        rig.root.x = 146
        rig.root.y = flying ? 129 + Math.sin(time * 3) * 13 : 197
        rig.root.rotation = flying ? 0.27 : 0
        flame.visible = flying
        flame.scaleY = 1 + 0.21 * Math.sin(time * 26)
        shadow.alpha = flying ? 0.19 : 0.56
        for (let i = 0; i < flakes.length; i++) {
          const flake = flakes[i]
          flake.x = 384 - ((i * 139 + distance * (1 + i % 3 * 0.2)) % 393)
          flake.y = 55 + ((i * 43 + time * 21) % 185)
          flake.width = flying ? 12 : 3
          flake.alpha = 0.35 + i % 4 * 0.13
          flake.color = solar ? amber : snow
        }
        for (let i = 0; i < markers.length; i++) {
          markers[i].color = i === action ? solar ? amber : ice : '#32466d'
        }
        render()
        ctx.fillStyle = solar ? amber : snow
        font.draw(ctx, labels[action], 20, 21)
        return `可见 ${tiles} 格 · ${rig.bones.length} 骨 · 步态 ${Math.round(phase * 100)}%`
      },
      dispose() {
        ctx.clearRect(0, 0, 384, 288)
      },
    }
  },
}
