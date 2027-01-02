import type { ScreenRay } from '../3d/matrices'
import type { PbrGeometry, PbrMaterial } from '../studio/light'
import type { LevelMap, LevelMapLayer } from './asset'
import type { Cell } from './navigation'
import { projectTile, unprojectTile } from './maps'

/** 可复用同一张贴图。uv 为归一化的左、上、右、下；等距瓦片使用菱形四个顶点。 */
export interface TileAppearance {
  material: PbrMaterial
  uv?: readonly [number, number, number, number]
}

/** Tiled 的 id 为 gid - 1，LDtk 为图集内 t，使用 layer.tilesetUid 区分图集。 */
export type TileResolver = (id: number, layer: LevelMapLayer, index: number) => TileAppearance

const colors = [
  [0.19, 0.55, 0.36],
  [0.32, 0.68, 0.43],
  [0.85, 0.55, 0.22],
  [0.026, 0.25, 0.42],
  [0.33, 0.21, 0.55],
  [0.15, 0.66, 0.73],
  [0.97, 0.37, 0.22],
  [0.86, 0.78, 0.52],
] as const

function geometry(isometric: boolean, uv: TileAppearance['uv']): PbrGeometry {
  const [l, t, r, b] = uv ?? [0, 0, 1, 1]
  if (!(l >= 0 && t >= 0 && l < r && t < b && r <= 1 && b <= 1)) {
    throw new RangeError('Invalid tile atlas region')
  }
  const x = (l + r) / 2
  const y = (t + b) / 2
  return {
    positions: new Float32Array([-0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 0, 0.5, -0.5, 0, 0.5]),
    normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]),
    uvs: new Float32Array(isometric ? [x, t, r, y, x, b, l, y] : [l, t, r, t, r, b, l, b]),
    indices: new Uint16Array([0, 2, 1, 0, 3, 2]),
  }
}

/** 每个视图按层和瓦片编号复用材质，图集由调用方持有。 */
export function createTileBrush(resolve?: TileResolver) {
  const plain = geometry(false, undefined)
  const diamond = geometry(true, undefined)
  // 图层的每次笔划都会产生新快照，GPU 几何必须以实际图集矩形复用，而非以快照复用。
  const regions = new Map<string, PbrGeometry>()
  function region(iso: boolean, uv: TileAppearance['uv']) {
    if (!uv) {
      return iso ? diamond : plain
    }
    const key = `${Number(iso)}:${uv.join(',')}`
    let quad = regions.get(key)
    if (!quad) {
      quad = geometry(iso, uv)
      regions.set(key, quad)
    }
    return quad
  }
  type Brushes = Map<number, { material: PbrMaterial, geometry: PbrGeometry }>
  const cache = new WeakMap<LevelMapLayer, { brushes: Brushes, index: number, iso: boolean }>()
  return (map: LevelMap, layer: LevelMapLayer, index: number, id: number) => {
    const isometric = map.orientation === 'isometric'
    let entry = cache.get(layer)
    if (!entry || entry.iso !== isometric || entry.index !== index) {
      entry = { brushes: new Map(), index, iso: isometric }
      cache.set(layer, entry)
    }
    const cached = entry.brushes.get(id)
    if (cached) {
      return cached
    }
    const style = resolve?.(id, layer, index)
    const source: PbrMaterial = style?.material ?? { baseColor: colors[id % colors.length]!, metallic: 0 }
    const opacity = (layer.opacity ?? 1) * (source.opacity ?? 1)
    const material: PbrMaterial = opacity < 1 ? { ...source, alphaMode: 'BLEND', opacity } : source
    const tile = { material, geometry: region(isometric, style?.uv) }
    entry.brushes.set(id, tile)
    return tile
  }
}

/** 仿射相机：地面按瓦片的原始宽高比投影。投影、地面逆投影和三角形射线共享同一组基向量。 */
export function createTileCamera(width: number, height: number, columns: number, rows: number, map: LevelMap) {
  const iso = map.orientation === 'isometric'
  const right = projectTile(map, { x: 1, y: 0 })
  const down = projectTile(map, { x: 0, y: 1 })
  const rise = iso ? map.tileWidth * 0.6 : 0
  const spanX = right.x * columns + Math.abs(down.x) * rows
  const spanY = right.y * columns + down.y * rows
  const scale = Math.min(width * 0.94 / spanX, height * 0.93 / (spanY + 1.8 * rise))
  const lift = rise * scale
  const x0 = (columns - 1) / 2
  const z0 = (rows - 1) / 2
  const centerY = height / 2 + lift * 0.85
  const slope = iso ? rise / map.tileHeight : 0
  const ny = 1 / Math.hypot(slope, 1, slope)
  const nx = ny * slope
  const position: [number, number, number] = [128 * nx, 128 * ny, 128 * nx]
  const matrix = new Float32Array([
    2 * scale * right.x / width,
    -2 * scale * right.y / height,
    -nx / 128,
    0,
    0,
    2 * lift / height,
    -ny / 128,
    0,
    2 * scale * down.x / width,
    -2 * scale * down.y / height,
    -nx / 128,
    0,
    0,
    1 - 2 * centerY / height,
    0,
    1,
  ])
  function ground(x: number, y: number) {
    const cell = unprojectTile(map, { x: (x - width / 2) / scale, y: (y - centerY) / scale })
    cell.x += x0
    cell.y += z0
    return cell
  }
  const ray: ScreenRay = { x: 0, y: position[1], z: 0, dx: -nx, dy: -ny, dz: -nx, near: 0, far: 256 }
  return {
    position,
    matrix,
    ground,
    project(cell: Readonly<Cell>, elevation: number) {
      const pixel = projectTile(map, { x: cell.x - x0, y: cell.y - z0 })
      return { x: width / 2 + pixel.x * scale, y: centerY + pixel.y * scale - lift * elevation, scale: scale * map.tileWidth }
    },
    ray(x: number, y: number) {
      const point = ground(x, y)
      ray.x = point.x - x0 + position[0]
      ray.z = point.y - z0 + position[2]
      return ray
    },
  }
}
