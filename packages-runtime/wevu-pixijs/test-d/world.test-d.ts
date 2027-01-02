import type { BehaviorStatus, Cell, GameLevel, LevelEvent, PatrolMode, Scene, TargetCandidate } from '@wevu/pixijs/world'
import { createBehaviorTree, createCrowd, createEntityWorld, createGameLevel, createLevelEditor, createNavigationGrid, createNavMesh, createPatrolSystem, createPrefab, createSceneManager, readTiledMap, selectTarget } from '@wevu/pixijs/world'
import { expectAssignable, expectError, expectType } from 'tsd'

interface Parts { position: Cell, name: string }
const world = createEntityWorld<Parts>()
const unit = createPrefab<Parts>(() => ({ position: { x: 0, y: 0 } }))
world.spawn('first', unit({ name: 'sea' }))
expectError(unit({ position: 3 }))
for (const entity of world.query('position')) {
  expectType<Cell>(entity.components.position)
}
expectError(world.set('first', 'position', 'north'))
const map = readTiledMap({})
const grid = createNavigationGrid(map.columns, map.rows, map.costs)
expectType<Cell[]>(grid.findPath({ x: 0, y: 1 }, { x: 1, y: 1 }))
const editor = createLevelEditor({})
expectError(editor.configure({ animation: 'run-script' }))
expectError(editor.configure({ collider: { mode: 'solid', shape: 'circle' } }))
const game = createGameLevel(editor.exportScene(), e => expectType<LevelEvent>(e))
expectType<GameLevel>(game)
expectAssignable<Scene>(game)
createSceneManager().push(game)

editor.importMap(map)
editor.setGeometry({ orientation: 'isometric', tileWidth: 48, tileHeight: 24 })
editor.paintTiles(0, [{ x: 1, y: 1 }], 0)
expectError(editor.setGeometry({ orientation: 'hex', tileWidth: 1, tileHeight: 1 }))
expectError(editor.asset.map!.layers[0]!.cells[0] = 5)

const mesh = createNavMesh(map.columns, map.rows, map.costs)
const patrol = createPatrolSystem(mesh, [{ id: 'a', team: 'guard', waypoints: [{ x: 0, y: 0 }] }])
expectType<PatrolMode>(patrol.units[0]!.mode)
expectError(patrol.units[0]!.position.y = 2)
expectError(patrol.update(0.1, [{ id: 'p', position: { x: 1, y: 2 } }]))
const actors: TargetCandidate[] = []
expectType<TargetCandidate | undefined>(selectTarget(patrol.units[0]!, actors, { range: 3, visible: mesh.lineClear }))
expectType<Cell[]>(mesh.findPath({ x: 0.5, y: 0.5 }, { x: 2, y: 0 }, 0.2))
createCrowd({ lineClear: mesh.lineClear }).step([], 0.03)
const tree = createBehaviorTree<Cell>({ type: 'condition', test: p => p.x > 0 })
expectType<BehaviorStatus>(tree.tick({ x: 1, y: 0 }, 0.1))
expectError(tree.tick({ y: 0 }, 0.1))
expectError(createBehaviorTree({ type: 'wait', seconds: '1' }))
