import { describe, expect, it } from 'vitest'
import { writeModel } from '../3d/matrices'
import { createGameLevel, createLevelEditor, createLevelView, createSceneManager, readLdtkMap, readLevelAsset, readTiledMap } from '../world'

const model = {
  version: 1,
  camera: { yaw: 0, pitch: 0, distance: 5 },
  light: { azimuth: 0, intensity: 1, shadows: false },
  fps: 10,
  lastFrame: 12,
  objects: [{
    id: 1,
    name: 'box',
    shape: 'box',
    material: { baseColor: [1, 1, 1], metallic: 0, roughness: 1 },
    keys: [
      { frame: 0, pose: [0, 0.4, 0, 0, 0, 0, 0.8, 0.8, 0.8], ease: 'linear' },
      { frame: 10, pose: [0, 1.4, 0, 0, 0, 0, 0.8, 0.8, 0.8], ease: 'linear' },
    ],
  }],
}
const level = {
  kind: 'wevu-level',
  version: 1,
  columns: 5,
  rows: 1,
  speed: 4,
  costs: [1, 1, 1, 1, 1],
  player: 'hero',
  prefabs: [{ id: 'icon', name: 'box', model, collider: null, binding: null, animation: 'none' }],
  objects: [
    { id: 'hero', x: 0, y: 0, prefab: 'icon', binding: { when: 'arrive', action: 'emit', name: 'home' } },
    { id: 'key', x: 1, y: 0, prefab: 'icon', collider: { mode: 'sensor', shape: 'circle', radius: 0.5 }, binding: { when: 'enter', action: 'collect', name: 'key' } },
    { id: 'door', x: 2, y: 0, prefab: 'icon', collider: { mode: 'solid', shape: 'box', width: 1, height: 1 }, binding: { when: 'tap', action: 'open', name: 'unlock' } },
  ],
}

describe('playable level assets', () => {
  it('replans after opening the door, collects across a long frame and isolates each playthrough', () => {
    const editor = createLevelEditor(level)
    const events: string[] = []
    const a = createGameLevel(editor.exportScene(), event => events.push(event.name))
    const b = createGameLevel(editor.asset)
    const manager = createSceneManager()
    manager.push(a)
    expect(a.moveTo({ x: 4, y: 0 })).toBe(false)
    expect(a.tap('door')).toBe(true)
    expect(a.tap('door')).toBe(false)
    manager.push(b)
    manager.update(1)
    expect(a.position.x).toBe(0)
    expect(b.cost(2, 0)).toBe(0)
    manager.pop()
    manager.update(2)
    manager.update(1)
    expect(events).toEqual(['unlock', 'key', 'home'])
    expect(a.position.x).toBe(4)
    expect(a.pieces.map(p => p.id)).toEqual(['hero', 'door'])
    expect(editor.asset.objects.map(o => o.id)).toEqual(['hero', 'key', 'door'])
    manager.dispose()
    expect(a.pieces).toEqual([])
    expect(() => a.moveTo({ x: 0, y: 0 })).toThrow()
  })

  it('retains shared prefab defaults, overrides and a tappable keyframe track across export', () => {
    const editor = createLevelEditor(level)
    editor.select('key')
    editor.configure({ binding: { when: 'tap', name: 'jump', action: 'play' }, animation: 'keys' })
    editor.makePrefab('switch', '开关')
    const id = editor.spawn('switch', { x: 4, y: 0 })
    editor.configure({ collider: null })
    const game = createGameLevel(editor.exportScene())
    const view = createLevelView(576, 384)
    const last = () => view.sample(game).meshes.at(-1)!
    const y = last().position[1]
    game.update(0.5)
    expect(last().position[1]).toBe(y)
    expect(game.tap(id)).toBe(true)
    game.update(0.5)
    expect(last().position[1]).toBeCloseTo(y + 0.5)
    expect(game.pieces.at(-1)?.collider).toBeNull()
    expect(game.pieces[1]?.elapsed).toBe(0)
    const p = view.project({ x: 4, y: 0 }, 0.935)!
    expect(view.pick(p.x, p.y)).toBe(id)
    const floor = view.project({ x: 1, y: 0 })!
    expect(view.ground(floor.x, floor.y)?.x).toBeCloseTo(1)
  })

  it('starts arrival animations at the point of arrival even in a long frame', () => {
    const editor = createLevelEditor(level)
    editor.select('key')
    editor.configure({ animation: 'keys', binding: { when: 'arrive', action: 'play', name: 'land' } })
    const a = createGameLevel(editor.asset)
    const b = createGameLevel(editor.asset)
    for (const game of [a, b]) {
      game.moveTo({ x: 1, y: 0 })
    }
    a.update(0.375)
    b.update(0.25)
    expect(b.pieces[1]?.elapsed).toBeCloseTo(0)
    b.update(0.125)
    expect(a.pieces[1]?.elapsed).toBeCloseTo(0.125)
    expect(b.pieces[1]?.elapsed).toBeCloseTo(a.pieces[1]!.elapsed)
  })

  it('spins each tilted part around the same world Y axis as its offset', () => {
    const editor = createLevelEditor(level)
    const item = editor.prefab.model.objects[0]!
    const key = item.keys[0]!
    editor.makePrefab('tilted', '横杆', {
      ...editor.prefab.model,
      objects: [{ ...item, keys: [{ ...key, pose: [1, 0, 0, 0, 0, Math.PI / 2, 1, 2, 1] }] }],
    })
    editor.configure({ animation: 'spin' })
    const game = createGameLevel(editor.asset)
    game.update(Math.PI / 4)
    const mesh = createLevelView(500, 200).sample(game).meshes.at(-3)!
    const matrix = new Float32Array(16)
    writeModel(matrix, mesh)
    expect(mesh.position[2]).toBeCloseTo(-1)
    expect(matrix[6]).toBeCloseTo(2)
  })

  it('preserves the current project and redo on failed imports or invalid edits', () => {
    const editor = createLevelEditor(level)
    editor.paint([{ x: 3, y: 0 }, { x: 4, y: 0 }], 3)
    editor.undo()
    const before = editor.exportScene()
    expect(() => editor.paint([{ x: 0, y: 0 }], 0)).toThrow()
    expect(() => editor.move({ x: 2, y: 0 })).toThrow()
    expect(() => editor.remove()).toThrow()
    for (const bad of [
      { version: 2 },
      { player: 'ghost' },
      { costs: [1, 1, -1, 1, 1] },
      { objects: [...level.objects, level.objects[0]] },
      { prefabs: [{ ...level.prefabs[0], model: {} }] },
      { objects: [{ ...level.objects[0], binding: { when: 'tap', action: 'eval', name: 'hello' } }] },
    ]) {
      expect(() => editor.importScene({ ...level, ...bad })).toThrow()
    }
    expect(editor.exportScene()).toBe(before)
    editor.redo()
    expect(readLevelAsset(editor.exportScene()).costs).toEqual([1, 1, 1, 3, 3])
  })

  it('keeps overlapping blockers closed and fires sensors once per entrance', () => {
    const editor = createLevelEditor(level)
    editor.select('key')
    editor.configure({ binding: { when: 'enter', action: 'emit', name: 'cross' } })
    editor.select('door')
    editor.makePrefab('gate', 'gate')
    const gate = editor.spawn('gate', { x: 3, y: 0 })
    editor.configure({ collider: { mode: 'solid', shape: 'circle', radius: 1 } })
    const events: string[] = []
    const game = createGameLevel(editor.asset, e => events.push(e.name))
    game.tap('door')
    expect(game.cost(2, 0)).toBe(0)
    game.tap(gate)
    expect(game.cost(2, 0)).toBe(1)
    game.moveTo({ x: 4, y: 0 })
    game.update(1)
    game.moveTo({ x: 0, y: 0 })
    game.update(1)
    expect(events).toEqual(['unlock', 'unlock', 'cross', 'home', 'cross', 'home'])
  })
})

const tiled = {
  width: 5,
  height: 3,
  tilewidth: 48,
  tileheight: 24,
  orientation: 'isometric',
  layers: [
    { type: 'tilelayer', name: 'ground', data: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1] },
    { type: 'tilelayer', name: 'ink', opacity: 0.6, visible: false, data: [0, 5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
    { type: 'tilelayer', name: 'collision', visible: false, data: [0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0] },
  ],
}

describe('layered map editing and play', () => {
  it('round trips independent navigation and visible strokes without leaking source mutations', () => {
    const source = readTiledMap(tiled)
    const editor = createLevelEditor(level)
    editor.importMap(source)
    source.layers[0]!.cells[0] = 80
    source.costs[6] = 1
    expect(editor.asset.map!.layers[0]!.cells[0]).toBe(0)
    expect(editor.asset.costs[6]).toBe(0)
    const points = [{ x: 1, y: 1 }, { x: 2, y: 1 }]
    expect(() => editor.paintTiles(1, points, 1)).toThrow()
    editor.setLayerVisible(1, true)
    editor.paintTiles(1, points, 6)
    editor.undo()
    expect(editor.asset.map!.layers[1]!.cells.slice(6, 8)).toEqual([-1, -1])
    editor.redo()
    editor.paintTiles(1, points.slice(1), -1)
    editor.setLayerVisible(1, false)
    editor.paint([points[1]!], 3)
    const game = createGameLevel(editor.exportScene())
    expect(game.asset.map!.layers[1]).toMatchObject({ name: 'ink', visible: false, opacity: 0.6 })
    expect(game.asset.map!.layers[1]!.cells.slice(6, 8)).toEqual([6, -1])
    expect(game.cost(2, 1)).toBe(3)
    expect(game.moveTo(points[0]!)).toBe(false)
    expect(game.moveTo({ x: 4, y: 2 })).toBe(true)
    expect(game.path).not.toContainEqual(points[0])
  })

  it.each(['orthogonal', 'isometric'] as const)('projects %s tile centers, arbitrary fractional points and models using the GPU matrix', (orientation) => {
    const editor = createLevelEditor(level)
    editor.importMap(readTiledMap({ ...tiled, orientation }))
    const view = createLevelView(576, 384)
    const scene = view.sample(createGameLevel(editor.exportScene()))
    const m = scene.viewProjection!
    for (const p of [{ x: 0, y: 0 }, { x: 4, y: 2 }, { x: 0.213, y: 1.738 }]) {
      const q = view.project(p)!
      const x = p.x - 2
      const z = p.y - 1
      expect(q.x).toBeCloseTo((1 + m[0]! * x + m[8]! * z + m[12]!) * 288, 4)
      expect(q.y).toBeCloseTo((1 - m[1]! * x - m[9]! * z - m[13]!) * 192, 4)
      const picked = view.ground(q.x, q.y)!
      expect(picked.x).toBeCloseTo(p.x, 8)
      expect(picked.y).toBeCloseTo(p.y, 8)
    }
    const center = view.project({ x: 1, y: 0 }, 0.4)!
    expect(view.pick(center.x, center.y)).toBe('key')
    expect(view.sample(createGameLevel(level)).viewProjection).toBeUndefined()
  })

  it('preserves LDtk atlas IDs; rejected imports and strokes leave the previous map playable', () => {
    const editor = createLevelEditor(level)
    const grid = { __cWid: 2, __cHei: 1, __gridSize: 16 }
    const map = readLdtkMap({ layerInstances: [
      { ...grid, __type: 'Tiles', __identifier: 'leaves', __opacity: 0.25, __tilesetDefUid: 32, gridTiles: [{ t: 12, px: [0, 0] }] },
      { ...grid, __type: 'IntGrid', __identifier: 'water', intGridCsv: [1, 0] },
    ] })
    expect(() => editor.importMap(map)).toThrow()
    editor.importMap(map, true)
    expect(editor.selected).toMatchObject({ id: 'hero', x: 1, y: 0 })
    const before = editor.exportScene()
    expect(() => editor.paintTiles(0, [{ x: 0, y: 0 }, { x: 2, y: 0 }], 1)).toThrow()
    expect(() => editor.paintTiles(0, [{ x: 1, y: 0 }], -2)).toThrow()
    expect(() => editor.importMap({ ...map, layers: [{ name: 'broken', cells: [1] }] })).toThrow()
    expect(() => editor.importMap({ ...map, costs: [0, 0] }, true)).toThrow()
    expect(editor.exportScene()).toEqual(before)
    const game = createGameLevel(before)
    const view = createLevelView(256, 128, (id, layer) => {
      expect([id, layer.tilesetUid]).toEqual([12, 32])
      return { material: { roughness: 0.75 }, uv: [0.25, 0, 0.5, 1] }
    })
    const tile = view.sample(game).meshes.find(m => m.material.roughness === 0.75)!
    expect(tile.material).toMatchObject({ opacity: 0.25, alphaMode: 'BLEND' })
    expect(Array.from(tile.geometry.uvs!)).toEqual([0.25, 0, 0.5, 0, 0.5, 1, 0.25, 1])
    expect(game.cost(0, 0)).toBe(0)
  })

  it('refreshes atlas coordinates on projection changes and reveals lower layers after hiding an overlay', () => {
    const editor = createLevelEditor(level)
    editor.importMap(readTiledMap(tiled))
    const view = createLevelView(512, 320, id => ({ material: { roughness: id / 10 }, uv: [0, 0, 1, 1] }))
    const overlay = () => view.sample(createGameLevel(editor.asset)).meshes.find(m => m.material.opacity === 0.6)
    expect(overlay()).toBeUndefined()
    editor.setLayerVisible(1, true)
    const first = overlay()!.geometry
    editor.paintTiles(1, [{ x: 3, y: 1 }], 4)
    expect(overlay()!.geometry).toBe(first)
    expect(Array.from(overlay()!.geometry.uvs!)).toEqual([0.5, 0, 1, 0.5, 0.5, 1, 0, 0.5])
    editor.setGeometry({ orientation: 'orthogonal', tileWidth: 16, tileHeight: 16 })
    expect(Array.from(overlay()!.geometry.uvs!)).toEqual([0, 0, 1, 0, 1, 1, 0, 1])
    editor.setLayerVisible(1, false)
    expect(overlay()).toBeUndefined()
    expect(editor.asset.map!.layers[0]!.cells[1]).toBe(0)
    const index = editor.addLayer('mist')
    expect(editor.asset.map!.layers[index]!.cells.every(id => id === -1)).toBe(true)
  })
})
