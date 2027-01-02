import type { CrowdAgent } from '../world/crowd'
import type { Cell } from '../world/navigation'
import type { NavMesh } from '../world/navMesh'
import { createCrowd } from '../world/crowd'

export type SquadFormation = 'line' | 'wedge' | 'column'

/** 按创建顺序保留的实时视图。无目标时，blocked 和 arrived 均为 false。 */
export interface SquadMember {
  readonly id: string
  readonly position: Readonly<Cell>
  readonly velocity: Readonly<Cell>
  readonly goal: Readonly<Cell> | undefined
  readonly blocked: boolean
  readonly arrived: boolean
}

interface Agent extends CrowdAgent {
  goal: Readonly<Cell> | undefined
  blocked: boolean
  arrived: boolean
  path: Cell[]
  cursor: number
  revision: number
}

function distance(a: Readonly<Cell>, b: Readonly<Cell>) {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

function route(mesh: NavMesh, agent: Agent, goal: Readonly<Cell>) {
  if (!agent.maxSpeed && (agent.position.x !== goal.x || agent.position.y !== goal.y)) {
    return []
  }
  return mesh.findPath(agent.position, goal, agent.radius)
}

function assign(agent: Agent, goal: Readonly<Cell> | undefined, path: Cell[], revision: number) {
  agent.goal = goal
  agent.path = path
  agent.cursor = 1
  agent.revision = revision
  agent.blocked = !!goal && !path.length
  agent.arrived = path.length === 1
  if (path.length < 2) {
    agent.velocity.x = agent.velocity.y = 0
  }
}

function steer(mesh: NavMesh, agent: Agent, seconds: number) {
  const { goal, position, preferred } = agent
  preferred.x = preferred.y = 0
  if (!goal) {
    return
  }
  if (agent.revision !== mesh.revision) {
    assign(agent, goal, route(mesh, agent, goal), mesh.revision)
  }
  const next = agent.path[agent.cursor]
  if (next) {
    const length = distance(position, next)
    const scale = Math.min(agent.maxSpeed / length, 1 / seconds)
    preferred.x = (next.x - position.x) * scale
    preferred.y = (next.y - position.y) * scale
  }
}

function advance(mesh: NavMesh, agent: Agent) {
  const { position, velocity, preferred, path, cursor } = agent
  const next = path[cursor]
  if (!next) {
    return
  }
  agent.blocked = !velocity.x && !velocity.y
  const reached = distance(position, next) <= 1e-9
  if (reached) {
    agent.cursor++
    if (agent.cursor === path.length) {
      agent.arrived = true
      agent.blocked = false
      velocity.x = velocity.y = 0
      return
    }
  }
  // 避让可能把角色带到拐角另一侧。只在换段或偏航时复查，失去视线则从实际位置重规划。
  if ((reached || velocity.x !== preferred.x || velocity.y !== preferred.y)
    && !mesh.lineClear(position, path[agent.cursor]!, agent.radius)) {
    agent.revision = -1
  }
}

/**
 * 创建共用一次群体避让的小队。坐标、半径以格计，速度为格/秒，速度 0 表示固定障碍。
 * 只复制初始数据；目标不可达时保留命令，导航网格变化后从当前位置重新寻路。
 */
export function createSquad(mesh: NavMesh, specs: readonly { id: string, position: Readonly<Cell>, radius: number, speed: number }[]) {
  const agents: Agent[] = []
  const byId = new Map<string, Agent>()
  for (const { id, position, radius, speed } of specs) {
    if (!id.trim() || byId.has(id) || !Number.isFinite(radius) || radius <= 0
      || !Number.isFinite(speed) || speed < 0 || !mesh.contains(position, radius)
      || agents.some(other => distance(position, other.position) < radius + other.radius)) {
      throw new RangeError('Invalid squad member or spawn position')
    }
    const agent: Agent = {
      id,
      position: { x: position.x, y: position.y },
      velocity: { x: 0, y: 0 },
      preferred: { x: 0, y: 0 },
      radius,
      maxSpeed: speed,
      goal: undefined,
      arrived: false,
      blocked: false,
      path: [],
      cursor: 1,
      revision: mesh.revision,
    }
    agents.push(agent)
    byId.set(id, agent)
  }
  const crowd = createCrowd({ lineClear: (a, b, radius) => mesh.lineClear(a, b, radius) })
  let disposed = false
  function ensureActive() {
    if (disposed) {
      throw new Error('Squad is disposed')
    }
  }

  return {
    get members(): readonly SquadMember[] { return agents },
    /** 只替换指定成员的命令。传入 undefined 立即停止，不影响其他成员。 */
    move(id: string, goal: Readonly<Cell> | undefined) {
      ensureActive()
      const agent = byId.get(id)
      if (!agent || (goal && (!Number.isFinite(goal.x) || !Number.isFinite(goal.y)))) {
        throw new RangeError('Invalid squad member or goal')
      }
      if (agent.revision === mesh.revision && agent.goal?.x === goal?.x && agent.goal?.y === goal?.y) {
        return
      }
      const point = goal && { x: goal.x, y: goal.y }
      assign(agent, point, point ? route(mesh, agent, point) : [], mesh.revision)
    },
    /**
     * 朝向从 +X 转向 +Y，以弧度计。横队从负横向到正横向，纵队从前到后，均居中。
     * 楔队以中心为尖端，逐排后退并向两侧展开。按输入顺序分配，重叠或不可达则整队不变。
     */
    rally(center: Readonly<Cell>, heading: number, spacing: number, formation: SquadFormation): boolean {
      ensureActive()
      if (!Number.isFinite(center.x) || !Number.isFinite(center.y) || !Number.isFinite(heading)
        || !Number.isFinite(spacing) || spacing <= 0 || (formation !== 'line' && formation !== 'column' && formation !== 'wedge')) {
        throw new RangeError('Invalid squad formation')
      }
      const cos = Math.cos(heading)
      const sin = Math.sin(heading)
      const paths: Cell[][] = []
      for (let i = 0; i < agents.length; i++) {
        const agent = agents[i]!
        const offset = (i - (agents.length - 1) / 2) * spacing
        const rank = Math.ceil(i / 2) * spacing
        const forward = formation === 'column' ? -offset : formation === 'wedge' ? -rank : 0
        const side = formation === 'line' ? offset : formation === 'wedge' ? (i % 2 ? -rank : rank) : 0
        const goal = { x: center.x + cos * forward - sin * side, y: center.y + sin * forward + cos * side }
        for (let j = 0; j < i; j++) {
          const other = paths[j]!
          if (distance(goal, other[other.length - 1]!) < agent.radius + agents[j]!.radius) {
            return false
          }
        }
        const path = route(mesh, agent, goal)
        if (!path.length) {
          return false
        }
        paths.push(path)
      }
      for (let i = 0; i < agents.length; i++) {
        const path = paths[i]!
        assign(agents[i]!, path[path.length - 1], path, mesh.revision)
      }
      return true
    },
    /** 推进 0～1 秒；0 不改变状态。每个子步先收集全员意图，再一起移动。 */
    step(seconds: number) {
      ensureActive()
      if (!Number.isFinite(seconds) || seconds < 0 || seconds > 1) {
        throw new RangeError('Expected a squad step of 0 to 1 second')
      }
      if (!seconds) {
        return
      }
      const count = Math.ceil(seconds * 30)
      const dt = seconds / count
      for (let i = 0; i < count; i++) {
        for (const agent of agents) {
          steer(mesh, agent, dt)
        }
        crowd.step(agents, dt)
        for (const agent of agents) {
          advance(mesh, agent)
        }
      }
    },
    dispose() {
      disposed = true
      agents.length = 0
      byId.clear()
    },
  }
}
