import type { Sprite2D, SpriteAtlasFrame2D } from '../2d'
import type { NumberKeyframe } from '../keyframeTrack'
import { Container2D } from '../2d'
import { createKeyframeTrack } from '../keyframeTrack'

/** 图集帧按整格拉伸；也可以用工厂一次性绘制一个格子内的矢量内容。 */
export type TileSource2D = SpriteAtlasFrame2D | ((tile: Container2D) => void)

export interface TileMapOptions2D {
  readonly columns: number
  readonly rows: number
  readonly tileWidth: number
  readonly tileHeight: number
  readonly atlas: readonly TileSource2D[]
  /** 行优先，值为从零开始的图集下标；-1 为空格。省略时全空。 */
  readonly cells?: ArrayLike<number>
}

export interface TileMap2D {
  /** 加到渲染器的舞台；位置为视口左上角。 */
  readonly root: Container2D
  readonly get: (column: number, row: number) => number
  /** 修改在下一次 update 生效。 */
  readonly set: (column: number, row: number, id: number) => void
  /** 世界逻辑像素坐标，左闭右开；更新裁剪、滚动和格子内容，返回非空可见格数。 */
  readonly update: (x: number, y: number, width: number, height: number) => number
}

function positive(value: number): boolean {
  return value > 0 && Number.isFinite(value)
}

/** 正交地图；图像共用精灵池，矢量内容按图块类型复用，不为整张地图创建场景节点。 */
export function createTileMap2D(options: TileMapOptions2D): TileMap2D {
  const { columns, rows, tileWidth, tileHeight, atlas, cells } = options
  if (!Number.isSafeInteger(columns) || !Number.isSafeInteger(rows) || columns <= 0 || rows <= 0
    || !positive(tileWidth) || !positive(tileHeight) || (cells && cells.length !== columns * rows)) {
    throw new RangeError('Invalid tile grid dimensions or cell count')
  }
  function index(column: number, row: number) {
    if (!Number.isInteger(column) || !Number.isInteger(row) || column < 0 || column >= columns || row < 0 || row >= rows) {
      throw new RangeError('Cell outside tile grid')
    }
    return row * columns + column
  }
  function checked(id: number) {
    if (!Number.isInteger(id) || id < -1 || id >= atlas.length) {
      throw new RangeError('Unknown tile source')
    }
    return id
  }
  const grid = cells ? Int32Array.from(cells, checked) : new Int32Array(columns * rows).fill(-1)
  const root = new Container2D()
  const clip = { width: 0, height: 0 }
  root.clipRect = clip
  const content = root.group()
  const sprites: Sprite2D[] = []
  const vectors = new Map<number, { nodes: Container2D[], used: number }>()
  let count = 0
  let dirty = true
  let left = 0
  let top = 0
  let right = 0
  let bottom = 0

  function vectorTile(id: number, source: (tile: Container2D) => void) {
    let pool = vectors.get(id)
    if (!pool) {
      pool = { nodes: [], used: 0 }
      vectors.set(id, pool)
    }
    if (pool.used === pool.nodes.length) {
      const tile = new Container2D()
      source(tile)
      content.addChild(tile)
      pool.nodes.push(tile)
    }
    return pool.nodes[pool.used++]
  }

  return {
    root,
    get: (column, row) => grid[index(column, row)],
    set(column, row, id) {
      const i = index(column, row)
      if (grid[i] !== checked(id)) {
        grid[i] = id
        if (column >= left && column < right && row >= top && row < bottom) {
          dirty = true
        }
      }
    },
    update(x, y, width, height) {
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(width) || !Number.isFinite(height) || width < 0 || height < 0) {
        throw new RangeError('Invalid tile viewport')
      }
      clip.width = width
      clip.height = height
      content.x = -x
      content.y = -y
      const x0 = Math.max(0, Math.floor(x / tileWidth))
      const y0 = Math.max(0, Math.floor(y / tileHeight))
      const x1 = width ? Math.min(columns, Math.ceil((x + width) / tileWidth)) : x0
      const y1 = height && x0 < x1 ? Math.min(rows, Math.ceil((y + height) / tileHeight)) : y0
      if (!dirty && x0 === left && y0 === top && x1 === right && y1 === bottom) {
        return count
      }
      // 外部工厂抛错时不能把未完成的视口当成缓存命中。
      dirty = true
      left = x0
      top = y0
      right = x1
      bottom = y1
      count = 0
      let usedSprites = 0
      for (const pool of vectors.values()) {
        pool.used = 0
      }
      for (let row = top; row < bottom; row++) {
        for (let col = left; col < right; col++) {
          const id = grid[row * columns + col]
          if (id === -1) {
            continue
          }
          const source = atlas[id]
          let node: Container2D | Sprite2D
          if (typeof source === 'function') {
            node = vectorTile(id, source)
          }
          else {
            if (usedSprites === sprites.length) {
              sprites.push(content.sprite(source.image, { width: tileWidth, height: tileHeight, anchorX: 0, anchorY: 0 }))
            }
            node = sprites[usedSprites++]
            node.image = source.image
            node.frame = source.frame
          }
          node.visible = true
          node.x = col * tileWidth
          node.y = row * tileHeight
          count++
        }
      }
      for (let i = usedSprites; i < sprites.length; i++) {
        sprites[i].visible = false
      }
      for (const { nodes, used } of vectors.values()) {
        for (let i = used; i < nodes.length; i++) {
          nodes[i].visible = false
        }
      }
      dirty = false
      return count
    },
  }
}

type BoneChannel2D = number | readonly NumberKeyframe[]

/** 坐标相对父骨；角度用弧度。各通道可单独用归一化时间关键帧驱动。 */
export interface Bone2D {
  /** 父骨在数组中的下标，必须先于子骨；省略则直接挂在根容器上。 */
  readonly parent?: number
  readonly x?: BoneChannel2D
  readonly y?: BoneChannel2D
  readonly rotation?: BoneChannel2D
  readonly scaleX?: BoneChannel2D
  readonly scaleY?: BoneChannel2D
}

export interface Skeleton2D {
  readonly root: Container2D
  /** 按定义顺序挂接精灵或其他局部图形，继承整条骨链的变换。 */
  readonly bones: readonly Container2D[]
  /** 按绝对秒数采样，可倒放或跳转，返回片段内的归一化时间。 */
  readonly sample: (seconds: number) => number
}

/** 创建刚性骨骼动画；默认循环，非循环片段停在首尾姿态。 */
export function createSkeleton2D(definitions: readonly Bone2D[], duration: number, loop = true): Skeleton2D {
  if (!positive(duration)) {
    throw new RangeError('Skeleton duration must be positive and finite')
  }
  const root = new Container2D()
  const bones: Container2D[] = []
  const channels: ((progress: number) => void)[] = []
  for (const definition of definitions) {
    const { parent } = definition
    if (parent !== undefined && (!Number.isInteger(parent) || parent < 0 || parent >= bones.length)) {
      throw new RangeError('A parent bone must precede its children')
    }
    const bone = (parent === undefined ? root : bones[parent]).group()
    bones.push(bone)
    for (const key of ['x', 'y', 'rotation', 'scaleX', 'scaleY'] as const) {
      const value = definition[key]
      if (typeof value === 'number') {
        if (!Number.isFinite(value)) {
          throw new RangeError('Invalid bone transform')
        }
        bone[key] = value
      }
      else if (value !== undefined) {
        const track = createKeyframeTrack(value)
        channels.push((progress) => {
          bone[key] = track(progress)
        })
      }
    }
  }
  function sample(seconds: number) {
    if (!Number.isFinite(seconds)) {
      throw new RangeError('Invalid skeleton time')
    }
    const phase = loop ? (seconds % duration) / duration : Math.min(1, Math.max(0, seconds / duration))
    const progress = phase < 0 ? phase + 1 : phase || 0
    for (const update of channels) {
      update(progress)
    }
    return progress
  }
  sample(0)
  return { root, bones, sample }
}

export { createSdfFont2D } from './tiles/sdf'
export type { SdfFont2D, SdfGlyph2D } from './tiles/sdf'
