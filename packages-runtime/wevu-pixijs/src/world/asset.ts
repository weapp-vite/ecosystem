import type { SpatialScene } from '../studio/spatial/model'
import type { TileGeometry, TileLayer } from './maps'
import type { Cell } from './navigation'
import { createSpatialEditor } from '../studio/spatial/model'

export type LevelAnimation = 'none' | 'float' | 'spin' | 'pulse' | 'keys'
export type LevelTrigger = 'tap' | 'enter' | 'arrive'
export interface LevelBinding {
  readonly when: LevelTrigger
  readonly action: 'emit' | 'play' | 'collect' | 'open'
  /** 只作为数据传给项目的事件处理器，不解释为脚本或方法名。 */
  readonly name: string
}

/** 平面碰撞按格心采样，盒宽高和圆半径的单位都是地图格。 */
export type LevelCollider = { readonly mode: 'solid' | 'sensor' } & (
  | { readonly shape: 'box', readonly width: number, readonly height: number }
  | { readonly shape: 'circle', readonly radius: number }
)

export interface LevelTraits {
  readonly collider: LevelCollider | null
  readonly animation: LevelAnimation
  readonly binding: LevelBinding | null
}
export interface LevelPrefab extends LevelTraits {
  readonly id: string
  readonly name: string
  /** 来自三维编辑器的独立模型，局部原点为格心地面，Y 轴朝上。 */
  readonly model: SpatialScene
}
export interface LevelInstance extends Readonly<Cell>, Partial<LevelTraits> {
  readonly id: string
  readonly prefab: string
}
export interface LevelMapLayer extends Readonly<Omit<TileLayer, 'cells'>> {
  readonly cells: readonly number[]
}

/** 可见层与碰撞代价分开保存，尺寸和寻路共用关卡的网格。 */
export interface LevelMap extends Readonly<TileGeometry> {
  readonly layers: readonly LevelMapLayer[]
}

export interface LevelAsset {
  readonly map?: LevelMap
  readonly version: 1
  readonly kind: 'wevu-level'
  readonly columns: number
  readonly rows: number
  readonly costs: readonly number[]
  readonly prefabs: readonly LevelPrefab[]
  readonly objects: readonly LevelInstance[]
  readonly player: string
  readonly speed: number
}

function check(test: unknown, field: string): asserts test {
  if (!test) {
    throw new RangeError(`无效关卡：${field}`)
  }
}

function text(value: unknown, length: number) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= length
}

function id(value: string, ids: Set<string>) {
  check(text(value, 64) && !ids.has(value), '编号为空或重复')
  ids.add(value)
  return value
}

function traits(input: Partial<LevelTraits>): Partial<LevelTraits> {
  const { collider, animation, binding } = input
  if (animation !== undefined) {
    check(['none', 'float', 'spin', 'pulse', 'keys'].includes(animation), '动画')
  }
  if (binding !== undefined && binding !== null) {
    check(binding && ['tap', 'enter', 'arrive'].includes(binding.when)
      && ['emit', 'play', 'collect', 'open'].includes(binding.action) && text(binding.name, 40), '事件')
  }
  let area: LevelCollider | null = null
  if (collider !== undefined && collider !== null) {
    check(collider && (collider.mode === 'solid' || collider.mode === 'sensor'), '碰撞类型')
    const { shape, mode } = collider
    if (shape === 'box') {
      const { width, height } = collider
      check([width, height].every(n => Number.isInteger(n) && n >= 1 && n <= 15 && n % 2 === 1), '盒体尺寸必须为 1 到 15 的奇数')
      area = Object.freeze({ mode, shape, width, height })
    }
    else {
      check(shape === 'circle' && Number.isFinite(collider.radius) && collider.radius > 0 && collider.radius <= 8, '圆形半径')
      area = Object.freeze({ mode, shape, radius: collider.radius })
    }
  }
  return {
    ...(animation !== undefined && { animation }),
    ...(collider !== undefined && { collider: area }),
    ...(binding !== undefined && { binding: binding && Object.freeze({ when: binding.when, action: binding.action, name: binding.name }) }),
  }
}

/** 格心距离测试与编辑器覆盖预览、导航阻挡、进入事件共用。 */
export function levelContains(center: Readonly<Cell>, shape: LevelCollider | null, point: Readonly<Cell>) {
  const x = point.x - center.x
  const y = point.y - center.y
  if (!shape) {
    return x === 0 && y === 0
  }
  return shape.shape === 'box' ? Math.abs(x) < shape.width / 2 && Math.abs(y) < shape.height / 2 : x * x + y * y <= shape.radius ** 2
}

export function resolveLevelTraits(prefab: LevelPrefab, object: LevelInstance): LevelTraits {
  return {
    collider: object.collider === undefined ? prefab.collider : object.collider,
    animation: object.animation ?? prefab.animation,
    binding: object.binding === undefined ? prefab.binding : object.binding,
  }
}

const checkedLayers = new WeakSet<LevelMapLayer>()

function readMap(map: LevelMap, size: number): LevelMap {
  check(map && (map.orientation === 'orthogonal' || map.orientation === 'isometric'), '地图方向')
  const { tileWidth, tileHeight, orientation } = map
  check([tileWidth, tileHeight].every(n => Number.isSafeInteger(n) && n > 0 && n <= 16384), '瓦片尺寸')
  check(Array.isArray(map.layers) && map.layers.length <= 16, '地图最多 16 个画面图层')
  const layers = Array.from(map.layers, (layer: LevelMapLayer) => {
    check(layer && Array.isArray(layer.cells) && layer.cells.length === size, '图层格数')
    if (checkedLayers.has(layer)) {
      return layer
    }
    const { name, visible, tilesetUid, opacity } = layer
    check(typeof name === 'string' && name.length <= 128, '图层名称')
    check(visible === undefined || typeof visible === 'boolean', '图层显隐')
    check(opacity === undefined || (Number.isFinite(opacity) && opacity >= 0 && opacity <= 1), '图层透明度')
    check(tilesetUid === undefined || (Number.isSafeInteger(tilesetUid) && tilesetUid >= 0), '图集编号')
    const cells = Array.from(layer.cells, (id: number) => {
      check(Number.isInteger(id) && id >= -1 && id <= 0x7FFFFFFF, '瓦片编号')
      return id
    })
    const result = Object.freeze({ name, cells: Object.freeze(cells), visible, opacity, tilesetUid })
    checkedLayers.add(result)
    return result
  })
  return Object.freeze({ tileWidth, tileHeight, orientation, layers: Object.freeze(layers) })
}

const assets = new WeakSet<LevelAsset>()
const models = new WeakSet<SpatialScene>()

/** 复制并校验所有引用和可执行动作，无效资源不会覆盖编辑器原来的项目。 */
export function readLevelAsset(source: unknown): LevelAsset {
  if (typeof source === 'string') {
    check(source.length <= 1048576, 'JSON 超过 1 Mi 字符')
    source = JSON.parse(source)
  }
  const data = source as LevelAsset
  if (assets.has(data)) {
    return data
  }
  check(data?.kind === 'wevu-level' && data.version === 1, '类型或版本')
  const { columns, rows, speed, player } = data
  check([columns, rows].every(n => Number.isSafeInteger(n) && n > 0 && n <= 64), '地图尺寸')
  check(Number.isFinite(speed) && speed > 0 && speed <= 32, '移动速度')
  check(Array.isArray(data.costs) && data.costs.length === columns * rows, '地形长度')
  const costs = Array.from(data.costs, (n: number) => {
    check(Number.isFinite(n) && n >= 0 && n <= 10000, '地形代价')
    return n
  })
  check(Array.isArray(data.prefabs) && data.prefabs.length <= 64, '预制件数量')
  const ids = new Set<string>()
  const prefabs = Array.from(data.prefabs, (p: LevelPrefab): LevelPrefab => {
    check(p && text(p.name, 40) && p.model, '预制件')
    const model = models.has(p.model) ? p.model : createSpatialEditor(p.model).scene
    models.add(model)
    check(model.objects.length, '空模型')
    const spec = traits(p)
    check(spec.animation !== undefined && spec.collider !== undefined && spec.binding !== undefined, '预制件默认组件不全')
    return Object.freeze({ id: id(p.id, ids), name: p.name, model, animation: spec.animation, collider: spec.collider, binding: spec.binding })
  })
  check(Array.isArray(data.objects) && data.objects.length <= 256, '实例数量')
  ids.clear()
  const objects = Array.from(data.objects, (o: LevelInstance): LevelInstance => {
    check(o && Number.isInteger(o.x) && Number.isInteger(o.y) && o.x >= 0 && o.y >= 0 && o.x < columns && o.y < rows, '实例坐标')
    check(prefabs.some(p => p.id === o.prefab), '未知预制件')
    return Object.freeze({ id: id(o.id, ids), prefab: o.prefab, x: o.x, y: o.y, ...traits(o) })
  })
  const spawn = objects.find(o => o.id === player)
  check(spawn && costs[spawn.y * columns + spawn.x]! > 0, '角色出生点被阻挡或不存在')
  for (const object of objects) {
    const prefab = prefabs.find(p => p.id === object.prefab)!
    const { collider, binding, animation } = resolveLevelTraits(prefab, object)
    if (binding) {
      check(binding.action !== 'open' || collider?.mode === 'solid', '开门动作需要阻挡碰撞体')
      check(binding.when === 'tap' || collider?.mode !== 'solid', '阻挡物只能绑定点击，请先改为感应区')
      check(binding.action !== 'play' || animation !== 'none', '请先选择要播放的动画')
      check(binding.when !== 'enter' || object !== spawn, '主角请绑定抵达事件')
    }
    if (object === spawn) {
      check(!collider && binding?.action !== 'collect', '角色不能阻挡自己或被收集')
    }
    else if (collider?.mode === 'solid') {
      check(!levelContains(object, collider, spawn), '障碍与角色重叠')
    }
  }
  const map = data.map === undefined ? undefined : readMap(data.map, costs.length)
  const result: LevelAsset = Object.freeze({ map, kind: 'wevu-level', version: 1, columns, rows, speed, player, costs: Object.freeze(costs), prefabs: Object.freeze(prefabs), objects: Object.freeze(objects) })
  assets.add(result)
  return result
}
