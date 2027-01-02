import type { Cell, GameLevel, LevelAsset, LevelGuide, LevelPiece, LevelPrefab, PatrolMode, PatrolSpec, TargetCandidate } from '@wevu/pixijs/world'
import { createGameLevel, createNavMesh, createPatrolSystem } from '@wevu/pixijs/world'

export const modes = { patrol: '巡逻', chase: '追击', search: '搜查', return: '归队' } as const
const lights = {
  patrol: [0.08, 0.86, 0.94],
  chase: [1, 0.08, 0.06],
  search: [1, 0.65, 0.05],
  return: [0.64, 0.28, 1],
} as const
const boundary = { emissive: [0.16, 0.72, 0.88] as const }
const alert = { emissive: lights.chase }
const search = { emissive: lights.search }

function drone(base: LevelPrefab, mode: PatrolMode): LevelPrefab {
  const tint = lights[mode]
  const parts = base.model.objects
  const shell = parts[2]!
  const visor = parts[3]!
  const lamp = parts[5]!
  return {
    ...base,
    id: mode,
    name: modes[mode],
    model: {
      ...base.model,
      objects: [
        { ...shell, material: { ...shell.material, baseColor: [0.055, 0.06, 0.17] }, keys: [{ frame: 0, ease: 'linear', pose: [0, 0.46, 0, 0, 0, 0, 0.87, 0.76, 0.87] }] },
        { ...visor, material: { ...visor.material, baseColor: tint }, keys: [{ frame: 0, ease: 'linear', pose: [0, 0.56, 0.37, 0, 0, 0, 0.6, 0.15, 0.15] }] },
        { ...lamp, shape: 'ring', material: { ...lamp.material, baseColor: tint }, keys: [{ frame: 0, ease: 'linear', pose: [0, 0.45, 0, Math.PI / 2, 0, 0, 1.18, 1.18, 1.18] }] },
        { ...parts[0]!, shape: 'sphere', material: { ...lamp.material, baseColor: tint }, keys: [{ frame: 0, ease: 'linear', pose: [0, 0.85, 0, 0, 0, 0, 0.32, 0.28, 0.32] }] },
      ],
    },
  }
}

/** 关卡控制导航代价与开闸，守卫群只读取共享地图，不把巡逻机写成永久障碍。 */
export function createWatch(asset: LevelAsset, specs: readonly PatrolSpec[]) {
  let notice = '巡游员已隐身。点现身，观察附近守卫。'
  let delivered = false
  let crystals = 0
  const level = createGameLevel(asset, (event) => {
    if (event.action === 'collect') {
      notice = `拾取星晶 · ${++crystals} / 3`
    }
    else if (event.action === 'open') {
      notice = '闸门已开 · 巡逻导航与视线已更新'
    }
    else if (event.id === 'port') {
      delivered = true
      notice = `已送达驿站 · 拾取 ${crystals} 颗星晶`
    }
  })
  const { columns, rows } = level.asset
  const mesh = createNavMesh(columns, rows, asset.costs.map((_, i) => level.cost(i % columns, Math.floor(i / columns))))
  const patrol = createPatrolSystem(mesh, specs)
  let elapsed = 0
  let beaconTime = 0
  let debug = false
  const player = { id: asset.player, team: 'courier', active: false, position: level.position }
  const beacon = { id: 'beacon', team: 'courier', active: false, position: { x: 0, y: 0 } }
  const targets: TargetCandidate[] = [player, beacon]
  const runner = asset.prefabs.find(p => p.id === 'runner')!
  const gate = level.pieces.find(p => p.id === 'lock')!
  const models = { patrol: drone(runner, 'patrol'), chase: drone(runner, 'chase'), search: drone(runner, 'search'), return: drone(runner, 'return') }
  const pieces: LevelPiece[] = []
  const drones: LevelPiece[] = patrol.units.map(unit => ({
    id: unit.id,
    position: unit.position,
    get prefab() { return models[unit.mode] },
    collider: null,
    binding: null,
    opened: false,
    animation: 'none',
    playing: true,
    get elapsed() { return elapsed },
  }))
  const lure: LevelPiece = {
    id: beacon.id,
    prefab: asset.prefabs.find(p => p.id === 'shard')!,
    position: beacon.position,
    collider: null,
    binding: null,
    opened: false,
    animation: 'pulse',
    playing: true,
    get elapsed() { return elapsed },
  }
  const outlines: LevelGuide[] = []
  const links: LevelGuide[] = []
  const guides: LevelGuide[] = []
  for (const unit of patrol.units) {
    links.push({
      from: unit.position,
      to: unit.destination,
      get material() { return unit.mode === 'chase' ? alert : search },
    })
  }
  let revision = -1
  function sync() {
    pieces.length = 0
    pieces.push(...level.pieces, ...drones)
    if (beacon.active) {
      pieces.push(lure)
    }
    guides.length = 0
    if (debug) {
      if (revision !== mesh.revision) {
        outlines.length = 0
        for (const { left, top, right, bottom } of mesh.regions) {
          const points = [{ x: left, y: top }, { x: right, y: top }, { x: right, y: bottom }, { x: left, y: bottom }]
          for (let i = 0; i < 4; i++) {
            outlines.push({ from: points[i]!, to: points[(i + 1) % 4]!, material: boundary, width: 0.034 })
          }
        }
        revision = mesh.revision
      }
      guides.push(...outlines)
    }
    for (let i = 0; i < patrol.units.length; i++) {
      const mode = patrol.units[i]!.mode
      if (mode === 'chase' || mode === 'search') {
        guides.push(links[i]!)
      }
    }
  }
  function openGate() {
    if (level.tap(gate.id)) {
      const { x, y } = gate.position
      mesh.setBlocked(x, y, !level.cost(x, y))
      sync()
      return true
    }
    return false
  }
  function moveTo(cell: Cell) {
    const ok = level.moveTo(cell)
    if (!ok) {
      notice = '此处无法通行，请换一个目标。'
    }
    else if (level.status === 'moving') {
      notice = `移动到 (${cell.x}, ${cell.y}) · ${level.path.length - 1} 格`
    }
    return ok
  }
  function lureAt(cell: Cell) {
    if (!mesh.contains(cell, 0.3)) {
      notice = '请将信标放在可通行格。'
      return false
    }
    beacon.position.x = cell.x
    beacon.position.y = cell.y
    beaconTime = 4
    beacon.active = true
    notice = '信标生效 4 秒 · 附近空闲守卫会追踪它'
    sync()
    return true
  }
  sync()
  const game: GameLevel = {
    asset,
    pieces,
    get path() { return level.path },
    get status() { return level.status },
    position: level.position,
    cost: level.cost,
    tap: id => id === 'lock' && openGate(),
    moveTo,
    update(dt) {
      if (!Number.isFinite(dt) || dt < 0 || dt > 1) {
        throw new RangeError('Invalid simulation time')
      }
      const steps = Math.ceil(dt * 30)
      for (let i = 0; i < steps; i++) {
        const seconds = dt / steps
        elapsed += seconds
        level.update(seconds)
        patrol.update(seconds, targets)
        if (beacon.active) {
          beaconTime = Math.max(0, beaconTime - seconds)
          if (beaconTime < 1e-9) {
            beaconTime = 0
            beacon.active = false
          }
        }
      }
      sync()
    },
    dispose() {
      patrol.dispose()
      level.dispose()
      pieces.length = guides.length = outlines.length = links.length = 0
    },
  }
  return {
    game,
    guards: patrol.units,
    guides,
    get notice() { return notice },
    get delivered() { return delivered },
    get visible() { return player.active },
    get beaconTime() { return beaconTime },
    get debug() { return debug },
    get regions() { return mesh.regions.length },
    get opened() { return gate.opened },
    hide(value: boolean) {
      player.active = !value
      notice = value ? '已隐身 · 守卫搜查最后目击点后归队' : '已现身 · 实体障碍会挡住视线'
    },
    toggleMesh() {
      debug = !debug
      sync()
    },
    openGate,
    lureAt,
  }
}
