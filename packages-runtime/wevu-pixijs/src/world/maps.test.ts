import { describe, expect, it } from 'vitest'
import { createTileMap2D } from '../studio/tiles'
import { projectTile, readLdtkMap, readTiledMap, unprojectTile } from './maps'
import { createNavigationGrid } from './navigation'

const tiled = { width: 3, height: 2, tilewidth: 16, tileheight: 8, orientation: 'orthogonal', infinite: false }
const floor = { type: 'tilelayer', name: 'floor', width: 3, height: 2, data: [2, 0, 1, 1, 1, 1] }
const ldtk = { __cWid: 3, __cHei: 2, __gridSize: 8 }
const tiles = { ...ldtk, __identifier: 'ground', __type: 'Tiles', __tilesetDefUid: 42, gridTiles: [{ px: [16, 8], t: 0, f: 0 }] }
const walls = { ...ldtk, __identifier: 'walls', __type: 'IntGrid', intGridCsv: [0, 3, 0, 0, 0, 0] }

describe('Tiled JSON', () => {
  it('feeds zero-based visual layers to the tile renderer and merges hidden, named and flagged obstacles', () => {
    const level = readTiledMap({
      ...tiled,
      layers: [
        floor,
        { ...floor, name: 'Collision', visible: false, data: [0, 4, 0, 0, 0, 0] },
        { ...floor, name: '碰撞', data: [0, 0, 0, 1, 0, 0] },
        { ...floor, name: 'trees', data: [0, 0, 0, 0, 2, 0] },
        { ...floor, name: 'walls', properties: [{ name: 'collision', type: 'bool', value: true }], data: [0, 0, 0, 0, 1, 0] },
      ],
    })
    expect(level.layers.map(layer => layer.name)).toEqual(['floor', 'trees'])
    expect(level.costs).toEqual([1, 0, 1, 0, 0, 1])
    const map = createTileMap2D({
      ...level,
      cells: level.layers[0].cells,
      atlas: [tile => tile.rect({ width: 16, height: 8, color: 'red' }), tile => tile.rect({ width: 16, height: 8, color: 'blue' })],
    })
    expect(map.update(0, 0, 48, 8)).toBe(2)
    expect(map.root.hitTest(1, 1)).toMatchObject({ color: 'blue' })
    expect(map.root.hitTest(33, 1)).toMatchObject({ color: 'red' })
    expect(map.root.hitTest(17, 1)).toBeUndefined()
  })

  it('rejects unsupported transforms, encodings and grids instead of producing aliased cells', () => {
    for (const override of [
      { chunks: [] },
      { encoding: 'base64' },
      { type: 'objectgroup' },
      { offsetx: 4 },
      { width: 2 },
      { data: [0, 1] },
      { data: [0, 0, 0, 0, 0, 0x80000001] },
      { data: [0, 0, 0, -1, 0, 0] },
    ]) {
      expect(() => readTiledMap({ ...tiled, layers: [{ ...floor, ...override }] })).toThrow()
    }
    expect(() => readTiledMap({ ...tiled, infinite: true, layers: [] })).toThrow(TypeError)
    expect(() => readTiledMap({ ...tiled, orientation: 'hexagonal', layers: [] })).toThrow(TypeError)
    expect(() => readTiledMap({ ...tiled, width: 1e9, layers: [] })).toThrow(RangeError)
  })
})

describe('LDtk JSON', () => {
  it('selects a level, keeps auto tiles on IntGrid and restores drawing order while routing around obstacles', () => {
    const layers = [
      { ...ldtk, __identifier: 'sky', __type: 'AutoLayer', autoLayerTiles: [{ px: [0, 0], t: 9 }] },
      { ...walls, autoLayerTiles: [{ px: [8, 0], t: 4 }] },
      tiles,
    ]
    const project = { levels: [{ identifier: 'Empty', layerInstances: [walls] }, { identifier: 'Cave', pxWid: 24, pxHei: 16, layerInstances: layers }] }
    const level = readLdtkMap(project, 'Cave')
    expect(level.layers).toEqual([
      { name: 'ground', tilesetUid: 42, cells: [-1, -1, -1, -1, -1, 0] },
      { name: 'walls', cells: [-1, 4, -1, -1, -1, -1] },
      { name: 'sky', cells: [9, -1, -1, -1, -1, -1] },
    ])
    const grid = createNavigationGrid(level.columns, level.rows, level.costs)
    expect(grid.findPath({ x: 0, y: 0 }, { x: 2, y: 0 })).toEqual([
      { x: 0, y: 0 },
      { x: 0, y: 1 },
      { x: 1, y: 1 },
      { x: 2, y: 1 },
      { x: 2, y: 0 },
    ])
    expect(readLdtkMap(project).layers).toEqual([])
    expect(() => readLdtkMap(project, 'Missing')).toThrow('level not found')
  })

  it('rejects out-of-row and off-grid addresses, duplicate tiles, incompatible layers and unloaded levels', () => {
    for (const tile of [{ px: [24, 0], t: 1 }, { px: [1, 8], t: 2 }, { px: [0, 0], t: -1 }, { px: [0, 0], t: 0, f: 1 }, tiles.gridTiles[0]]) {
      expect(() => readLdtkMap({ layerInstances: [{ ...tiles, gridTiles: [...tiles.gridTiles, tile] }] })).toThrow()
    }
    expect(() => readLdtkMap({ layerInstances: [tiles, { ...walls, __gridSize: 4 }] })).toThrow(RangeError)
    expect(() => readLdtkMap({ layerInstances: [{ ...walls, intGridCsv: [1] }] })).toThrow(RangeError)
    expect(() => readLdtkMap({ layerInstances: null })).toThrow('inline layerInstances')
  })
})

it('projects continuous cells from the grid origin and inverts both axes without rounding', () => {
  const point = { x: 0.5, y: 1.75 }
  const orthogonal = readTiledMap({ ...tiled, layers: [floor] })
  const isometric = readTiledMap({ ...tiled, orientation: 'isometric', layers: [floor] })
  expect(projectTile(orthogonal, point)).toEqual({ x: 8, y: 14 })
  expect(unprojectTile(orthogonal, { x: 8, y: 14 })).toEqual(point)
  expect(projectTile(isometric, point)).toEqual({ x: -10, y: 9 })
  expect(unprojectTile(isometric, { x: -10, y: 9 })).toEqual(point)
  expect(() => unprojectTile({ ...isometric, tileWidth: 0 }, point)).toThrow(RangeError)
})
