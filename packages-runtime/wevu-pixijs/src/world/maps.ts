import type { Cell } from './navigation'

export interface TileGeometry {
  tileWidth: number
  tileHeight: number
  orientation: 'orthogonal' | 'isometric'
}

export interface TileLayer {
  /** 缺省可见且不透明；隐藏仅影响绘制，不改变碰撞。 */
  visible?: boolean
  opacity?: number
  name: string
  /** 行优先，-1 为空；Tiled 使用全局 GID 减一，LDtk 使用图集内的 t。 */
  cells: number[]
  /** LDtk 的图集标识，供多图集关卡选择 atlas。 */
  tilesetUid?: number
}

export interface TileLevel extends TileGeometry {
  columns: number
  rows: number
  /** 从底到顶的绘制顺序，不包含纯碰撞层。正交图层的 cells 可直接交给 createTileMap2D。 */
  layers: TileLayer[]
  /** 所有碰撞层取并集；0 阻挡，1 可走。 */
  costs: number[]
}

type JsonObject = Record<string, unknown>

function object(value: unknown): JsonObject {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError('Expected a map, layer or tile object')
  }
  return value as JsonObject
}

function array(value: unknown, field: string): unknown[] {
  if (!Array.isArray(value)) {
    throw new TypeError(`Expected an array for ${field}`)
  }
  return value
}

function integer(value: unknown, field: string, min = 0, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new RangeError(`Invalid ${field}`)
  }
  return value
}

function layerName(value: unknown): string {
  if (typeof value !== 'string') {
    throw new TypeError('Invalid layer name')
  }
  return value
}

function createLevel(columns: number, rows: number, tileWidth: number, tileHeight: number, orientation: TileGeometry['orientation']): TileLevel {
  const size = columns * rows
  if (size > 4194304 || !Number.isSafeInteger(columns * tileWidth) || !Number.isSafeInteger(rows * tileHeight)) {
    throw new RangeError('Map dimensions too large')
  }
  return { columns, rows, tileWidth, tileHeight, orientation, layers: [], costs: Array.from<number>({ length: size }).fill(1) }
}

function collisionLayer(layer: JsonObject, name: string): boolean {
  if (layer.collision !== undefined && typeof layer.collision !== 'boolean') {
    throw new TypeError('Invalid collision flag')
  }
  let collision = layer.collision === true || /^(?:collision|碰撞)层?$/i.test(name.trim())
  if (layer.properties !== undefined) {
    for (const entry of array(layer.properties, 'properties')) {
      const property = object(entry)
      if (property.name === 'collision') {
        if (typeof property.value !== 'boolean') {
          throw new TypeError('Invalid collision property')
        }
        collision ||= property.value
      }
    }
  }
  return collision
}

function appearance(layer: JsonObject, output: TileLayer, opacity = layer.opacity) {
  if (layer.visible !== undefined && typeof layer.visible !== 'boolean') {
    throw new TypeError('Invalid tile layer visibility')
  }
  if (layer.visible === false) {
    output.visible = false
  }
  if (opacity !== undefined) {
    if (typeof opacity !== 'number' || !Number.isFinite(opacity) || opacity < 0 || opacity > 1) {
      throw new RangeError('Invalid tile layer opacity')
    }
    output.opacity = opacity
  }
  return output
}

/** 读取 Tiled 有限 JSON 瓦片图；只接受未变换的整图数值数组，不解析外部图集。 */
export function readTiledMap(input: unknown): TileLevel {
  const map = object(input)
  const orientation = map.orientation === undefined ? 'orthogonal' : map.orientation
  if ((orientation !== 'orthogonal' && orientation !== 'isometric') || (map.infinite !== undefined && map.infinite !== false)) {
    throw new TypeError('Expected a finite orthogonal or isometric Tiled map')
  }
  const columns = integer(map.width, 'map width', 1)
  const rows = integer(map.height, 'map height', 1)
  const tileWidth = integer(map.tilewidth, 'tile width', 1)
  const tileHeight = integer(map.tileheight, 'tile height', 1)
  const level = createLevel(columns, rows, tileWidth, tileHeight, orientation)
  for (const entry of array(map.layers, 'layers')) {
    const layer = object(entry)
    if (layer.type !== 'tilelayer' || layer.chunks !== undefined || (layer.encoding !== undefined && layer.encoding !== 'csv')
      || (layer.compression !== undefined && layer.compression !== '')) {
      throw new TypeError('Unsupported Tiled layer or encoding')
    }
    const name = layerName(layer.name)
    const data = array(layer.data, 'tile data')
    if ((layer.width !== undefined && layer.width !== columns) || (layer.height !== undefined && layer.height !== rows)
      || data.length !== level.costs.length || [layer.x, layer.y, layer.offsetx, layer.offsety].some(v => v !== undefined && v !== 0)) {
      throw new RangeError('Tiled layer must cover the map without offsets')
    }
    const cells: number[] | undefined = collisionLayer(layer, name) ? undefined : []
    for (let i = 0; i < data.length; i++) {
      // 高四位为翻转或旋转标志，不能当成图集地址，也不能静默丢弃。
      const gid = integer(data[i], 'Tiled GID or transform', 0, 0x0FFFFFFF)
      if (cells) {
        cells[i] = gid - 1
      }
      else if (gid) {
        level.costs[i] = 0
      }
    }
    if (cells) {
      level.layers.push(appearance(layer, { name, cells }))
    }
  }
  return level
}

function readTiles(layer: JsonObject, level: TileLevel, name: string) {
  const tiles = layer.gridTiles === undefined ? [] : array(layer.gridTiles, 'gridTiles')
  const auto = layer.autoLayerTiles === undefined ? [] : array(layer.autoLayerTiles, 'autoLayerTiles')
  if (layer.__type === 'IntGrid' && !tiles.length && !auto.length) {
    return
  }
  if (layer.__type === 'Tiles' && layer.gridTiles === undefined) {
    throw new TypeError('Missing LDtk gridTiles')
  }
  if (layer.__type === 'AutoLayer' && layer.autoLayerTiles === undefined) {
    throw new TypeError('Missing LDtk autoLayerTiles')
  }
  const cells = Array.from<number>({ length: level.costs.length }).fill(-1)
  for (const list of [tiles, auto]) {
    for (const item of list) {
      const tile = object(item)
      const px = array(tile.px, 'tile px')
      if (px.length !== 2 || (tile.f !== undefined && tile.f !== 0)) {
        throw new TypeError('Invalid LDtk coordinates or unsupported flip')
      }
      const x = integer(px[0], 'tile x') / level.tileWidth
      const y = integer(px[1], 'tile y') / level.tileHeight
      if (!Number.isInteger(x) || !Number.isInteger(y) || x >= level.columns || y >= level.rows) {
        throw new RangeError('LDtk tile outside grid or misaligned')
      }
      const index = y * level.columns + x
      if (cells[index] !== -1) {
        throw new RangeError('Overlapping LDtk tiles in one layer')
      }
      cells[index] = integer(tile.t, 'tile index', 0, 0x7FFFFFFF)
    }
  }
  const output: TileLayer = { name, cells }
  if (layer.__tilesetDefUid != null) {
    output.tilesetUid = integer(layer.__tilesetDefUid, 'tileset UID')
  }
  level.layers.push(appearance(layer, output, layer.__opacity))
}

/** 读取 LDtk 项目中的指定关卡（默认首关）或单个内嵌关卡。IntGrid 的非零值均阻挡通行。 */
export function readLdtkMap(input: unknown, level?: string): TileLevel {
  const project = object(input)
  const levels = project.levels === undefined ? [project] : array(project.levels, 'levels')
  const selected = level === undefined
    ? levels[0]
    : levels.find((entry) => {
        const candidate = object(entry)
        return candidate.identifier === level || candidate.iid === level
      })
  if (selected === undefined) {
    throw new RangeError('LDtk level not found')
  }
  const source = object(selected)
  const layers = array(source.layerInstances, 'inline layerInstances')
  if (!layers.length) {
    throw new RangeError('LDtk level has no layers')
  }
  const first = object(layers[0])
  const columns = integer(first.__cWid, 'LDtk columns', 1)
  const rows = integer(first.__cHei, 'LDtk rows', 1)
  const size = integer(first.__gridSize, 'LDtk grid size', 1)
  if ((source.pxWid !== undefined && source.pxWid !== columns * size) || (source.pxHei !== undefined && source.pxHei !== rows * size)) {
    throw new RangeError('LDtk level dimensions do not match its grid')
  }
  const result = createLevel(columns, rows, size, size, 'orthogonal')
  // LDtk 按从顶到底的顺序导出，不反转调用方传入的数组。
  for (let i = layers.length - 1; i >= 0; i--) {
    const layer = object(layers[i])
    if (layer.__type !== 'Tiles' && layer.__type !== 'AutoLayer' && layer.__type !== 'IntGrid') {
      throw new TypeError('Unsupported LDtk layer type')
    }
    if (layer.__cWid !== columns || layer.__cHei !== rows || layer.__gridSize !== size
      || [layer.__pxTotalOffsetX, layer.__pxTotalOffsetY, layer.pxOffsetX, layer.pxOffsetY].some(v => v !== undefined && v !== 0)) {
      throw new RangeError('LDtk layers must share one grid without offsets')
    }
    if (layer.__type === 'IntGrid') {
      const data = array(layer.intGridCsv, 'intGridCsv')
      if (data.length !== result.costs.length) {
        throw new RangeError('Invalid LDtk IntGrid size')
      }
      for (let j = 0; j < data.length; j++) {
        if (integer(data[j], 'IntGrid value')) {
          result.costs[j] = 0
        }
      }
    }
    readTiles(layer, result, layerName(layer.__identifier))
  }
  return result
}

function checkProjection(geometry: TileGeometry, point: Cell) {
  const { tileWidth, tileHeight, orientation } = geometry
  if (!Number.isFinite(tileWidth) || tileWidth <= 0 || !Number.isFinite(tileHeight) || tileHeight <= 0
    || !Number.isFinite(point.x) || !Number.isFinite(point.y) || (orientation !== 'orthogonal' && orientation !== 'isometric')) {
    throw new RangeError('Invalid tile projection')
  }
}

/** 连续格坐标转逻辑像素。原点对应正交首格左上角或等距首格上顶点。 */
export function projectTile(geometry: TileGeometry, point: Cell): Cell {
  checkProjection(geometry, point)
  const { tileWidth, tileHeight, orientation } = geometry
  const { x, y } = point
  return orientation === 'isometric'
    ? { x: (x - y) * tileWidth / 2, y: (x + y) * tileHeight / 2 }
    : { x: x * tileWidth, y: y * tileHeight }
}

/** 逻辑像素转连续格坐标；拾取时对两轴分别向下取整。 */
export function unprojectTile(geometry: TileGeometry, point: Cell): Cell {
  checkProjection(geometry, point)
  const x = point.x / geometry.tileWidth
  const y = point.y / geometry.tileHeight
  return geometry.orientation === 'isometric' ? { x: x + y, y: y - x } : { x, y }
}
