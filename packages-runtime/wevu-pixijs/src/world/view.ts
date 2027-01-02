import type { ScreenRay } from '../3d/matrices'
import type { PbrMaterial, PbrMesh, PbrScene } from '../studio/light'
import type { Geometry } from '../studio/spatial/geometry'
import type { SpatialPose, SpatialShape } from '../studio/spatial/model'
import type { LevelMap } from './asset'
import type { GameLevel } from './level'
import type { Cell } from './navigation'
import type { TileResolver } from './tileView'
import { writeModel, writeScreenRay } from '../3d/matrices'
import { createProjection3D } from '../3d/projection'
import { createPbrMesh } from '../studio/light'
import { createShapeLibrary } from '../studio/spatial/geometry'
import { intersect } from '../studio/spatial/intersection'
import { sampleSpatialObject } from '../studio/spatial/model'
import { levelContains } from './asset'
import { createTileBrush, createTileCamera } from './tileView'

/** 地面引导线使用连续格坐标，可用于显示巡逻动向、区域和可见目标。 */
export interface LevelGuide {
  readonly from: Readonly<Cell>
  readonly to: Readonly<Cell>
  readonly material: PbrMaterial
  readonly width?: number
}

export interface LevelViewOptions {
  guides?: readonly LevelGuide[]
  selected?: string
  /** 拖动时只移动预览，松手后由编辑器提交。 */
  preview?: Readonly<Cell>
  brush?: readonly Cell[]
  showPath?: boolean
  /** 标记不可通行格，不改变可见图层。 */
  showCollision?: boolean
}

const ground: PbrMaterial[] = [
  { baseColor: [0.055, 0.28, 0.4], roughness: 0.24 },
  { baseColor: [0.22, 0.48, 0.34] },
  { baseColor: [0.28, 0.56, 0.4] },
  { baseColor: [0.64, 0.39, 0.17] },
]
const selection: PbrMaterial = { baseColor: [1, 0.75, 0.23], emissive: [0.55, 0.32, 0.02] }
const route: PbrMaterial = { baseColor: [0.67, 1, 0.89], emissive: [0.14, 0.74, 0.58] }
const blocked: PbrMaterial = { baseColor: [1, 0.21, 0.12] }
const base: PbrMaterial = { baseColor: [0.055, 0.105, 0.14] }

// 按照 writeModel 的 ZYX 约定分解 Ry(spin) × Rz × Ry × Rx，不能直接给局部 Y 角加值。
function rotateModel(mesh: PbrMesh, spin: number, c: number, s: number, matrix: Float32Array) {
  const { rotation, scale } = mesh
  if (!spin || !rotation[2]) {
    rotation[1] += spin
    return
  }
  writeModel(matrix, mesh)
  const xx = c * matrix[0]! + s * matrix[2]!
  const xy = matrix[1]!
  const xz = c * matrix[2]! - s * matrix[0]!
  const yz = (c * matrix[6]! - s * matrix[4]!) / scale[1]
  const zz = (c * matrix[10]! - s * matrix[8]!) / scale[2]
  const cy = Math.hypot(xx, xy)
  rotation[0] = cy > 1e-8 ? Math.atan2(yz, zz) : 0
  rotation[1] = Math.atan2(-xz, cy)
  rotation[2] = cy > 1e-8 ? Math.atan2(xy, xx) : Math.atan2(-c * matrix[4]! - s * matrix[6]!, matrix[5]!)
}

/** 同一世界单位对应一格。sample 返回借用场景；拾取使用最后一次绘制的网格和相机。 */
export function createLevelView(width: number, height: number, resolveTile?: TileResolver) {
  const brush = createTileBrush(resolveTile)
  let tiles: ReturnType<typeof createTileCamera> | undefined
  let lastMap: LevelMap | undefined
  const shape = createShapeLibrary()
  const projection = new Float64Array(16)
  const transform = new Float32Array(16)
  const local = new Float64Array(6)
  const pose: SpatialPose = [0, 0, 0, 0, 0, 0, 1, 1, 1]
  const meshes: PbrMesh[] = []
  const owners: (string | undefined)[] = []
  const scene: PbrScene = {
    meshes,
    camera: { position: [0, 8, 5], target: [0, 0, 0] },
    background: [0.0627, 0.098, 0.184],
    directional: { direction: [-0.5, -1.2, -0.6], color: [3.5, 3.3, 3.1] },
    environment: { sky: [0.65, 0.78, 1], horizon: [1.1, 1.18, 1.34], ground: [0.28, 0.25, 0.33] },
  }
  let screen = createProjection3D(width, height, scene.camera)
  let ray: ScreenRay | undefined
  const cell = { x: 0, y: 0 }
  let columns = 0
  let rows = 0
  let used = 0
  function draw(kind: SpatialShape | 'marker', material: PbrMaterial, x: number, y: number, z: number, w: number, h: number, d: number, id?: string) {
    const geometry = shape(kind)
    const mesh = meshes[used] ??= createPbrMesh(geometry)
    mesh.geometry = geometry
    mesh.material = material
    mesh.position[0] = x
    mesh.position[1] = y
    mesh.position[2] = z
    mesh.scale[0] = w
    mesh.scale[1] = h
    mesh.scale[2] = d
    mesh.rotation.fill(0)
    owners[used++] = id
    return mesh
  }
  function sample(level: GameLevel, options: LevelViewOptions = {}) {
    const { asset } = level
    const { map } = asset
    if (columns !== asset.columns || rows !== asset.rows || lastMap !== map) {
      lastMap = map
      columns = asset.columns
      rows = asset.rows
      const distance = Math.max(rows * 0.86, columns * height / width * 0.94) + rows * 0.21 + 0.9
      tiles = map && createTileCamera(width, height, columns, rows, map)
      scene.camera.position = tiles?.position ?? [0, distance * 0.87, distance * 0.493]
      scene.viewProjection = tiles?.matrix
      if (!tiles) {
        screen = createProjection3D(width, height, scene.camera)
      }
    }
    const x0 = (1 - columns) / 2
    const z0 = (1 - rows) / 2
    used = 0
    draw('box', base, 0, -0.35, 0, columns + 0.22, 0.32, rows + 0.22)
    const selected = options.selected && level.pieces.find(p => p.id === options.selected)
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < columns; x++) {
        const weight = asset.costs[y * columns + x]!
        const color = ground[weight === 0 ? 0 : weight > 1 ? 3 : 1 + ((x + y) & 1)]!
        draw('box', color, x0 + x, map ? -0.11 - map.layers.length * 0.008 : weight ? -0.11 : -0.2, z0 + y, 0.974, 0.21, 0.974)
        if (map) {
          const at = y * columns + x
          for (let i = 0; i < map.layers.length; i++) {
            const layer = map.layers[i]!
            const id = layer.cells[at]!
            if (id < 0 || layer.visible === false || layer.opacity === 0) {
              continue
            }
            const tile = brush(map, layer, i, id)
            const mesh = draw('box', tile.material, x0 + x, (i - map.layers.length + 1) * 0.008, z0 + y, 0.984, 1, 0.984)
            mesh.geometry = tile.geometry
          }
        }
        if (options.showCollision && !level.cost(x, y)) {
          draw('box', blocked, x0 + x, 0.025, z0 + y, 0.7, 0.008, 0.11).rotation[1] = Math.PI / 4
          draw('box', blocked, x0 + x, 0.025, z0 + y, 0.7, 0.008, 0.11).rotation[1] = -Math.PI / 4
        }
        cell.x = x
        cell.y = y
        if (selected && levelContains(options.preview ?? selected.position, selected.collider, cell)) {
          draw('box', selected.collider?.mode === 'solid' ? blocked : selection, x0 + x, 0.019, z0 + y, 0.92, 0.006, 0.92)
        }
      }
    }
    for (const cell of options.brush ?? []) {
      draw('box', selection, x0 + cell.x, 0.03, z0 + cell.y, 0.8, 0.025, 0.8)
    }
    if (options.showPath !== false) {
      for (const cell of level.path) {
        draw('cylinder', route, x0 + cell.x, 0.04, z0 + cell.y, 0.24, 0.045, 0.24)
      }
    }
    if (options.guides) {
      for (const line of options.guides) {
        const { from, to } = line
        const dx = to.x - from.x
        const dy = to.y - from.y
        const length = Math.hypot(dx, dy)
        if (length > 0) {
          const mesh = draw('box', line.material, x0 + (from.x + to.x) / 2, 0.065, z0 + (from.y + to.y) / 2, length, 0.018, line.width ?? 0.056)
          mesh.rotation[1] = -Math.atan2(dy, dx)
        }
      }
    }
    for (const piece of level.pieces) {
      if (piece.opened) {
        continue
      }
      const p = selected === piece && options.preview ? options.preview : piece.position
      const model = piece.prefab.model
      const time = piece.elapsed
      const frame = piece.animation === 'keys' ? time * model.fps % (model.lastFrame + 1) : 0
      const spin = piece.animation === 'spin' ? time * 2 : 0
      const lift = piece.animation === 'float' ? 0.13 * (1 - Math.cos(time * 4)) : 0
      const scale = piece.animation === 'pulse' ? 1 + 0.16 * Math.sin(time * 5) : 1
      const c = Math.cos(spin)
      const s = Math.sin(spin)
      for (const item of model.objects) {
        sampleSpatialObject(item, frame, pose)
        const mesh = draw(item.shape, item.material, x0 + p.x + scale * (pose[0] * c + pose[2] * s), 0.035 + pose[1] * scale + lift, z0 + p.y + scale * (pose[2] * c - pose[0] * s), pose[6] * scale, pose[7] * scale, pose[8] * scale, piece.id)
        mesh.rotation[0] = pose[3]
        mesh.rotation[1] = pose[4]
        mesh.rotation[2] = pose[5]
        rotateModel(mesh, spin, c, s, transform)
      }
      if (selected === piece) {
        draw('marker', selection, x0 + p.x, 0.6, z0 + p.y, 1.04, 1.2, 1.04)
      }
    }
    meshes.length = owners.length = used
    return scene
  }
  return {
    sample,
    project(cell: Readonly<Cell>, elevation = 0) {
      if (tiles) {
        return tiles.project(cell, elevation)
      }
      return screen.project([cell.x - (columns - 1) / 2, elevation, cell.y - (rows - 1) / 2])
    },
    /** 返回格坐标，拖拽时可保留点在模型上的相对偏移。 */
    ground(x: number, y: number): Cell | null {
      if (tiles) {
        return tiles.ground(x, y)
      }
      const p = screen.unprojectToPlane(x, y, { point: [0, 0, 0], normal: [0, 1, 0] })
      return p && { x: p[0] + (columns - 1) / 2, y: p[2] + (rows - 1) / 2 }
    },
    pick(x: number, y: number) {
      if (!(x >= 0 && x < width && y >= 0 && y < height)) {
        return undefined
      }
      const hitRay = tiles ? tiles.ray(x, y) : (ray = writeScreenRay(ray, projection, width, height, x, y, scene.camera))
      let best = hitRay.far
      let id: string | undefined
      for (let i = 0; i < used; i++) {
        if (owners[i] === undefined) {
          continue
        }
        const mesh = meshes[i]!
        const depth = intersect(hitRay, mesh, mesh.geometry as Geometry, transform, local, best)
        if (depth < best) {
          id = owners[i]
          best = depth
        }
      }
      return id
    },
  }
}
