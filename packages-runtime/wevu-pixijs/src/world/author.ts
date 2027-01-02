import type { LevelAsset, LevelInstance, LevelMap, LevelMapLayer, LevelPrefab, LevelTraits } from './asset'
import type { TileGeometry, TileLevel } from './maps'
import type { Cell } from './navigation'
import { readLevelAsset, resolveLevelTraits } from './asset'

interface Snapshot {
  asset: LevelAsset
  selected: string
}

/** 维护项目和选中项。拖动和连续笔划在抬手时提交一次；失败不改变项目或历史。 */
export function createLevelEditor(input: unknown) {
  const initial = readLevelAsset(input)
  let current = { asset: initial, selected: initial.player }
  const undo: Snapshot[] = []
  const redo: Snapshot[] = []
  function commit(input: unknown, selected?: string) {
    const asset = readLevelAsset(input)
    const next = selected ?? asset.player
    if (!asset.objects.some(o => o.id === next)) {
      throw new RangeError('未知的选中实例')
    }
    undo.push(current)
    if (undo.length > 40) {
      undo.shift()
    }
    redo.length = 0
    current = { asset, selected: next }
  }
  function restore(from: Snapshot[], to: Snapshot[]) {
    const previous = from.pop()
    if (!previous) {
      return false
    }
    to.push(current)
    current = previous
    return true
  }
  function selected() {
    return current.asset.objects.find(o => o.id === current.selected)!
  }
  function prefab() {
    const id = selected().prefab
    return current.asset.prefabs.find(p => p.id === id)!
  }
  function replace(object: LevelInstance) {
    const { asset } = current
    commit({ ...asset, objects: asset.objects.map(o => o.id === object.id ? object : o) }, object.id)
  }
  function spawn(template: string, at: Cell) {
    const { asset } = current
    let i = 1
    while (asset.objects.some(o => o.id === `obj-${i}`)) {
      i++
    }
    const object = { id: `obj-${i}`, prefab: template, x: at.x, y: at.y }
    commit({ ...asset, objects: [...asset.objects, object] }, object.id)
    return object.id
  }
  function map(): LevelMap {
    return current.asset.map ?? { orientation: 'orthogonal', tileWidth: 32, tileHeight: 32, layers: [] }
  }
  function commitMap(next: LevelMap) {
    commit({ ...current.asset, map: next }, current.selected)
  }
  function layer(index: number) {
    const item = map().layers[index]
    if (!Number.isInteger(index) || !item) {
      throw new RangeError('未知地图图层')
    }
    return item
  }
  function updateLayer(index: number, change: Partial<LevelMapLayer>) {
    const currentMap = map()
    const layers = currentMap.layers.slice()
    layers[index] = { ...layer(index), ...change }
    commitMap({ ...currentMap, layers })
  }
  function stroke(source: readonly number[], cells: readonly Cell[], value: number) {
    const { columns, rows } = current.asset
    let next: number[] | undefined
    for (const { x, y } of cells) {
      if (!(Number.isInteger(x) && Number.isInteger(y) && x >= 0 && x < columns && y >= 0 && y < rows)) {
        throw new RangeError('画笔超出地图')
      }
      const at = y * columns + x
      if (source[at] !== value) {
        next ??= source.slice()
        next[at] = value
      }
    }
    return next
  }
  return {
    get asset() { return current.asset },
    get selected() { return selected() },
    get prefab() { return prefab() },
    get traits() { return resolveLevelTraits(prefab(), selected()) },
    get canUndo() { return !!undo.length },
    get canRedo() { return !!redo.length },
    undo: () => restore(undo, redo),
    redo: () => restore(redo, undo),
    select(id: string) {
      if (!current.asset.objects.some(o => o.id === id)) {
        throw new RangeError('未知的关卡实例')
      }
      current = { ...current, selected: id }
    },
    spawn,
    move(at: Cell) {
      const object = selected()
      if (object.x !== at.x || object.y !== at.y) {
        replace({ ...object, x: at.x, y: at.y })
      }
    },
    configure(change: Partial<LevelTraits>) {
      const object = selected()
      replace({ ...object, ...change, id: object.id, prefab: object.prefab, x: object.x, y: object.y })
    },
    /** 保存当前实例的组件为模板，实例重连模板，后续编辑默认只影响此实例。 */
    makePrefab(id: string, name: string, model = prefab().model) {
      const { asset } = current
      const item = selected()
      const template: LevelPrefab = { id, name, model, ...resolveLevelTraits(prefab(), item) }
      const objects = asset.objects.map(o => o.id === item.id ? { id: item.id, x: item.x, y: item.y, prefab: id } : o)
      commit({ ...asset, prefabs: [...asset.prefabs, template], objects }, item.id)
    },
    remove() {
      const { asset, selected } = current
      if (selected === asset.player) {
        throw new RangeError('不能删除主角')
      }
      commit({ ...asset, objects: asset.objects.filter(o => o.id !== selected) })
    },
    paint(cells: readonly Cell[], cost: number) {
      const { asset, selected } = current
      const costs = stroke(asset.costs, cells, cost)
      if (costs) {
        commit({ ...asset, costs }, selected)
      }
    },
    /** 替换地图，默认保留现有实例。选择重置时只保留主角，放在第一个可走格。 */
    importMap(input: TileLevel, reset = false) {
      const { columns, rows, costs, tileWidth, tileHeight, orientation, layers } = input
      const { asset } = current
      let objects = asset.objects
      if (reset) {
        const start = costs.findIndex(cost => cost > 0)
        if (start < 0) {
          throw new RangeError('地图没有可走格')
        }
        const player = objects.find(o => o.id === asset.player)!
        objects = [{ ...player, x: start % columns, y: Math.floor(start / columns) }]
      }
      commit({ ...asset, objects, columns, rows, costs, map: { tileWidth, tileHeight, orientation, layers } })
    },
    /** 调整相机展示方式，不改格坐标和路径代价。 */
    setGeometry(geometry: TileGeometry) {
      const previous = current.asset.map
      if (!previous || previous.tileWidth !== geometry.tileWidth || previous.tileHeight !== geometry.tileHeight || previous.orientation !== geometry.orientation) {
        commitMap({ ...geometry, layers: map().layers })
      }
    },
    addLayer(name: string) {
      const value = map()
      const cells = Array.from<number>({ length: current.asset.costs.length }).fill(-1)
      commitMap({ ...value, layers: [...value.layers, { name, cells }] })
      return value.layers.length
    },
    setLayerVisible(index: number, visible: boolean) {
      if ((layer(index).visible !== false) !== visible) {
        updateLayer(index, { visible })
      }
    },
    paintTiles(index: number, cells: readonly Cell[], id: number) {
      const item = layer(index)
      if (item.visible === false || item.opacity === 0) {
        throw new Error('请先显示图层再绘制')
      }
      const next = stroke(item.cells, cells, id)
      if (next) {
        updateLayer(index, { cells: next })
      }
    },
    importScene: (source: unknown) => commit(source),
    exportScene() {
      const json = JSON.stringify(current.asset)
      if (json.length > 1048576) {
        throw new RangeError('项目过大，无法导出')
      }
      return json
    },
  }
}
