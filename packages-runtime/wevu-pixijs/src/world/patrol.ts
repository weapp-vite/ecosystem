import type { BehaviorNode, TargetCandidate } from './behavior'
import type { CrowdAgent } from './crowd'
import type { Cell } from './navigation'
import type { NavMesh } from './navMesh'
import { createBehaviorTree, selectTarget } from './behavior'
import { createCrowd } from './crowd'

export type PatrolMode = 'patrol' | 'chase' | 'search' | 'return'

export interface PatrolSpec {
  readonly id: string
  readonly team: string
  /** 首点为出生点，按序循环；单个点表示定点值守。 */
  readonly waypoints: readonly Readonly<Cell>[]
  readonly radius?: number
  readonly speed?: number
  readonly chaseSpeed?: number
  readonly sight?: number
  readonly retainRange?: number
  /** 丢失视野后在最后目击位置停留的秒数。 */
  readonly searchSeconds?: number
  /** 与追击目标保持的中心距离。 */
  readonly stopDistance?: number
}

export interface PatrolUnit extends TargetCandidate {
  readonly mode: PatrolMode
  readonly targetId?: string
  readonly blocked: boolean
  readonly velocity: Readonly<Cell>
  /** 当前目标位置的副本；丢失视野后不再跟随目标。 */
  readonly destination: Readonly<Cell>
  readonly waypoint: number
}

interface Guard extends CrowdAgent {
  readonly team: string
  readonly spec: Required<PatrolSpec>
  readonly destination: Cell
  readonly approach: Cell
  readonly lastSeen: Cell
  readonly home: Cell
  mode: PatrolMode
  targetId?: string
  target?: TargetCandidate
  blocked: boolean
  waypoint: number
  investigation: number
  remaining: number
  revision: number
  path: Cell[]
  cursor: number
  stuck: number
}

function assign(out: Cell, p: Readonly<Cell>) {
  out.x = p.x
  out.y = p.y
}

function distance(a: Readonly<Cell>, b: Readonly<Cell>) {
  return Math.hypot(b.x - a.x, b.y - a.y)
}

const tolerance = 0.025

function choose(g: Guard, mode: PatrolMode, point: Readonly<Cell>) {
  if (mode !== g.mode || g.destination.x !== point.x || g.destination.y !== point.y) {
    g.mode = mode
    g.blocked = false
    assign(g.destination, point)
    g.revision = -1
  }
}

// 共享无状态决策定义，正在执行的子树和移动数据由每个守卫独占。
const decision: BehaviorNode<Guard> = {
  type: 'selector',
  children: [
    {
      type: 'guard',
      test: g => !!g.target,
      child: {
        type: 'action',
        run(g) {
          if (g.mode === 'patrol') {
            assign(g.home, g.position)
          }
          const target = g.target!
          g.targetId = target.id
          assign(g.lastSeen, target.position)
          g.remaining = g.spec.searchSeconds
          g.investigation = 2 * distance(g.position, g.lastSeen) / g.spec.speed + 1
          choose(g, 'chase', g.lastSeen)
          return 'running'
        },
        abort(g) {
          g.targetId = undefined
        },
      },
    },
    {
      type: 'action',
      run(g, seconds) {
        if (g.mode === 'patrol') {
          return 'failure'
        }
        if (g.mode !== 'return') {
          choose(g, 'search', g.lastSeen)
          g.investigation -= seconds
          if (g.investigation > 0 && !g.blocked && distance(g.position, g.lastSeen) > tolerance) {
            return 'running'
          }
          g.remaining = Math.max(0, g.remaining - seconds)
          if (g.remaining > 0) {
            return 'running'
          }
          choose(g, 'return', g.home)
        }
        if (distance(g.position, g.home) > tolerance && !g.blocked) {
          return 'running'
        }
        return 'failure'
      },
    },
    {
      type: 'action',
      run(g) {
        const points = g.spec.waypoints
        if (distance(g.position, points[g.waypoint]!) <= tolerance) {
          g.waypoint = (g.waypoint + 1) % points.length
        }
        choose(g, 'patrol', points[g.waypoint]!)
        return 'running'
      },
    },
  ],
}

function createGuard(mesh: NavMesh, input: PatrolSpec): Guard {
  const { id, team, radius = 0.23, speed = 1, chaseSpeed = speed * 1.65, sight = 3, retainRange = sight * 1.25, searchSeconds = 1, stopDistance = radius * 2 } = input
  if (!id.trim() || !team.trim() || !Number.isFinite(radius) || radius <= 0 || radius > 0.4
    || ![speed, chaseSpeed, sight, retainRange].every(n => Number.isFinite(n) && n > 0)
    || retainRange < sight || !Number.isFinite(searchSeconds) || searchSeconds < 0
    || !Number.isFinite(stopDistance) || stopDistance < 0 || !input.waypoints.length) {
    throw new RangeError('Invalid patrol specification')
  }
  const waypoints = Array.from(input.waypoints, (point) => {
    if (!mesh.contains(point, radius)) {
      throw new RangeError('Patrol point is not walkable')
    }
    return { x: point.x, y: point.y }
  })
  const origin = waypoints[0]!
  return {
    id,
    team,
    spec: { id, team, waypoints, radius, speed, chaseSpeed, sight, retainRange, searchSeconds, stopDistance },
    radius,
    position: { ...origin },
    destination: { ...origin },
    approach: { ...origin },
    lastSeen: { ...origin },
    home: { ...origin },
    preferred: { x: 0, y: 0 },
    velocity: { x: 0, y: 0 },
    maxSpeed: Math.max(speed, chaseSpeed),
    mode: 'patrol',
    waypoint: waypoints.length === 1 ? 0 : 1,
    investigation: 0,
    remaining: 0,
    path: [],
    cursor: 0,
    stuck: 0,
    revision: -1,
    blocked: false,
  }
}

function steer(mesh: NavMesh, g: Guard, seconds: number) {
  const { position, destination, radius, preferred } = g
  preferred.x = preferred.y = 0
  const chasing = g.mode === 'chase'
  const stop = chasing ? g.spec.stopDistance : 0
  const gap = distance(position, destination)
  if (gap <= (stop || tolerance) + 1e-9) {
    g.blocked = false
    return
  }
  // 目标中心可能紧贴墙壁，圆盘只需抵达警戒距离，不能要求目标中心也能容纳守卫。
  let goal = destination
  if (stop > 0) {
    const fraction = stop / gap
    goal = g.approach
    goal.x = destination.x + (position.x - destination.x) * fraction
    goal.y = destination.y + (position.y - destination.y) * fraction
  }
  let next = goal
  if (!mesh.lineClear(position, goal, radius)) {
    if (g.revision !== mesh.revision || g.stuck > 0.5) {
      g.path = mesh.findPath(position, goal, radius)
      if (!g.path.length && stop > 0 && mesh.contains(destination, radius)) {
        // 直线上的停靠点被挡时，改用目标所在区域规划，从通道另一侧接近。
        g.path = mesh.findPath(position, destination, radius)
      }
      g.revision = mesh.revision
      g.cursor = 1
      g.stuck = 0
    }
    while (g.cursor < g.path.length && distance(position, g.path[g.cursor]!) <= tolerance) {
      g.cursor++
    }
    if (g.cursor >= g.path.length) {
      g.blocked = true
      return
    }
    next = g.path[g.cursor]!
  }
  else {
    g.revision = -1
  }
  g.blocked = false
  const length = distance(position, next)
  const limit = chasing ? g.spec.chaseSpeed : g.spec.speed
  const movement = Math.min(limit * seconds, length, gap - stop)
  const ratio = movement / (length * seconds)
  preferred.x = (next.x - position.x) * ratio
  preferred.y = (next.y - position.y) * ratio
}

/**
 * 巡逻 → 可见目标追击 → 最后目击点搜查 → 原位归队。只在同一时刻做一次群体移动。
 * 坐标和速度为格和格/秒。每次传入本帧的候选目标，不持有外部角色的可变位置。
 */
export function createPatrolSystem(mesh: NavMesh, specs: readonly PatrolSpec[]) {
  const ids = new Set<string>()
  const guards = specs.map((spec) => {
    if (ids.has(spec.id)) {
      throw new Error('Duplicate patrol ID')
    }
    ids.add(spec.id)
    return createGuard(mesh, spec)
  })
  const trees = guards.map(() => createBehaviorTree(decision))
  const crowd = createCrowd({ lineClear: (a, b, r) => mesh.lineClear(a, b, r) })
  const visible = (a: Readonly<Cell>, b: Readonly<Cell>) => mesh.lineClear(a, b)
  const units: readonly PatrolUnit[] = guards
  let disposed = false
  return {
    units,
    update(seconds: number, targets: readonly TargetCandidate[]) {
      if (disposed) {
        throw new Error('Patrol system is disposed')
      }
      if (!Number.isFinite(seconds) || seconds < 0 || seconds > 1) {
        throw new RangeError('Expected a patrol update of 0 to 1 second')
      }
      const count = Math.ceil(seconds * 30)
      if (!count) {
        return
      }
      const dt = seconds / count
      for (let step = 0; step < count; step++) {
        for (let i = 0; i < guards.length; i++) {
          const g = guards[i]!
          g.target = selectTarget(g, targets, { range: g.spec.sight, retainRange: g.spec.retainRange, currentId: g.targetId, visible })
          trees[i]!.tick(g, dt)
          g.target = undefined
          steer(mesh, g, dt)
        }
        crowd.step(guards, dt)
        for (const g of guards) {
          g.stuck = (g.preferred.x || g.preferred.y) && Math.hypot(g.velocity.x, g.velocity.y) < 0.01 ? g.stuck + dt : 0
        }
      }
    },
    dispose() {
      if (!disposed) {
        disposed = true
        for (const tree of trees) {
          tree.reset()
        }
        guards.length = trees.length = 0
      }
    },
  }
}
