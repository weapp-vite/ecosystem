import type { TileAppearance } from '@wevu/pixijs/world'
import { createLevelEditor, readLdtkMap, readTiledMap } from '@wevu/pixijs/world'
import coast from './coast.json'
import harbor from './harbor.json'
import tidal from './tidal.json'

export function islands(reef = false) {
  const editor = createLevelEditor(harbor)
  editor.importMap(reef ? readLdtkMap(tidal) : readTiledMap(coast))
  return editor.asset
}

// 两张示例地图共用的八格像素图集。外部地图由 Wevu 项目按自己的图集映射瓦片 ID。
const colors = [0x56AA77, 0x6ABB84, 0xE9B15C, 0x1875A2, 0x776A99, 0x49B7BE, 0xE66149, 0xF3D485]
const size = 24
const pixels = new Uint8Array(size * size * colors.length * 4)
const texture = { pixels, width: size * colors.length, height: size, sampler: { minFilter: 9728, magFilter: 9728 } as const }
const brushes: TileAppearance[] = colors.map((color, id) => {
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * texture.width + size * id + x) * 4
      const dx = Math.abs(x - 11.5)
      const dy = Math.abs(y - 11.5)
      let rgb = color
      if (id < 2 && (x === 11 || x === 14) && y >= 10 && y <= 12) {
        rgb = 0x96DA87
      }
      if (id === 3 && (y === 9 || y === 13) && dx < 5 && (x + y) % 6 !== 0) {
        rgb = 0x44B6C1
      }
      if (id === 6) {
        if (Math.min(dx, dy) > 2 || Math.max(dx, dy) > 5) {
          continue
        }
        rgb = dx + dy < 3 ? 0xFFE66C : 0xFF7566
      }
      if (id === 7 && (dx + dy > 9 || (dx < 1 && y > 12))) {
        continue
      }
      pixels[i] = rgb >> 16
      pixels[i + 1] = rgb >> 8
      pixels[i + 2] = rgb
      pixels[i + 3] = 255
    }
  }
  return {
    material: { baseColorMap: texture, metallic: 0, roughness: 0.9, alphaMode: 'MASK' },
    uv: [id / colors.length, 0, (id + 1) / colors.length, 1],
  }
})
export function islandTile(id: number) {
  return brushes[id % brushes.length]!
}
