import type { LevelBinding, LevelCollider, LevelPrefab, LevelTraits, LevelTrigger } from './asset'
import type { Cell } from './navigation'
import { levelContains, readLevelAsset, resolveLevelTraits } from './asset'
import { createEntityWorld, createPrefab } from './ecs'
import { createNavigationGrid, createPathAgent } from './navigation'

export interface LevelEvent extends LevelBinding {
  readonly id: string
  readonly player: string
}

export interface LevelPiece extends LevelTraits {
  readonly id: string
  readonly prefab: LevelPrefab
  readonly position: Readonly<Cell>
  readonly opened: boolean
  readonly elapsed: number
  readonly playing: boolean
}

interface MutablePiece extends LevelPiece {
  collider: LevelCollider | null
  opened: boolean
  startedAt: number
  playing: boolean
  inside: boolean
}

interface LevelComponents {
  piece: MutablePiece
}

/** 加载可直接压入场景栈的关卡。实例的动画、收集和门的状态不写回资源。 */
export function createGameLevel(input: unknown, onEvent?: (event: LevelEvent) => void) {
  const asset = readLevelAsset(input)
  const { columns, rows, objects, player } = asset
  const world = createEntityWorld<LevelComponents>()
  let clock = 0
  const factories = new Map(asset.prefabs.map(prefab => [prefab.id, createPrefab<LevelComponents>(() => ({
    piece: {
      id: prefab.id,
      binding: prefab.binding,
      collider: prefab.collider,
      animation: prefab.animation,
      prefab,
      position: { x: 0, y: 0 },
      startedAt: 0,
      get elapsed(): number {
        return this.playing ? clock - this.startedAt : 0
      },
      playing: true,
      inside: false,
      opened: false,
    },
  }))]))
  const grid = createNavigationGrid(columns, rows, asset.costs)
  const spawn = objects.find(item => item.id === player)!
  const agent = createPathAgent(grid, spawn, asset.speed)
  const pieces: MutablePiece[] = []
  let disposed = false
  let pending = false
  const cursor = { x: spawn.x, y: spawn.y }

  for (const object of objects) {
    const components = factories.get(object.prefab)!()
    const piece = components.piece!
    const traits = resolveLevelTraits(piece.prefab, object)
    Object.assign(piece, traits, {
      id: object.id,
      position: object === spawn ? agent.position : object,
      playing: traits.binding?.action !== 'play',
    })
    pieces.push(piece)
    world.spawn(object.id, components)
  }

  function refreshGrid() {
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < columns; x++) {
        const cell = { x, y }
        const solid = pieces.some(p => p.collider?.mode === 'solid' && levelContains(p.position, p.collider, cell))
        grid.setCost(x, y, solid ? 0 : asset.costs[y * columns + x]!)
      }
    }
  }
  refreshGrid()

  function fire(piece: MutablePiece, when: LevelTrigger) {
    const binding = piece.binding
    if (!binding || binding.when !== when || !world.get(piece.id)) {
      return false
    }
    if (binding.action === 'collect') {
      world.remove(piece.id)
      pieces.splice(pieces.indexOf(piece), 1)
      if (piece.collider?.mode === 'solid') {
        refreshGrid()
      }
    }
    else if (binding.action === 'open') {
      if (piece.opened) {
        return false
      }
      piece.opened = true
      piece.collider = null
      refreshGrid()
    }
    else if (binding.action === 'play') {
      piece.startedAt = clock
      piece.playing = true
    }
    onEvent?.({ ...binding, id: piece.id, player })
    return true
  }

  function visit() {
    cursor.x = Math.round(agent.position.x)
    cursor.y = Math.round(agent.position.y)
    const arrived = pending && agent.status === 'arrived'
    if (arrived) {
      pending = false
    }
    for (const { components: { piece } } of world.query('piece')) {
      if (piece.id === player) {
        if (arrived) {
          fire(piece, 'arrive')
        }
        continue
      }
      const inside = levelContains(piece.position, piece.collider, cursor)
      const entered = inside && !piece.inside
      piece.inside = inside
      if (entered) {
        fire(piece, 'enter')
      }
      if (arrived && inside) {
        fire(piece, 'arrive')
      }
    }
  }
  world.addSystem((_, seconds) => {
    // 在半格边缘和格心派发事件，动画时钟从事件所在的子步开始，而不是从整帧开头开始。
    const end = clock + seconds
    let remaining = Math.min(seconds * asset.speed, columns * rows + 2)
    while (remaining > 0 && pending) {
      const { x, y } = agent.position
      const delta = Math.min(remaining, 0.5)
      agent.advance(delta / asset.speed)
      if (agent.status === 'blocked') {
        break
      }
      const moved = Math.abs(x - agent.position.x) + Math.abs(y - agent.position.y)
      clock = Math.min(end, clock + moved / asset.speed)
      remaining -= delta
      visit()
      if (disposed) {
        return
      }
    }
    clock = end
  })
  return {
    asset,
    get pieces(): readonly LevelPiece[] { return pieces },
    get path() { return agent.path },
    get status() { return agent.status },
    get position() { return agent.position },
    cost: grid.cost,
    moveTo(cell: Cell) {
      if (disposed) {
        throw new Error('关卡已释放')
      }
      const reachable = agent.moveTo(cell)
      pending = true
      if (agent.status === 'arrived') {
        visit()
      }
      return reachable
    },
    /** 触发点击动作，返回是否存在与该动作匹配的绑定。 */
    tap(id: string) {
      const piece = world.get(id)?.components.piece
      return !!piece && fire(piece, 'tap')
    },
    update: world.update,
    dispose() {
      disposed = true
      world.dispose()
      pieces.length = 0
    },
  }
}

export type GameLevel = ReturnType<typeof createGameLevel>
