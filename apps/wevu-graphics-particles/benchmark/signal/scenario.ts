import type { Awareness, BrainBindings, BrainProject, SquadFormation, SquadMember, TargetCandidate } from '@wevu/pixijs/ai'
import type { Cell } from '@wevu/pixijs/world'
import { createBrain, createPerception, createSquad } from '@wevu/pixijs/ai'
import { createNavMesh } from '@wevu/pixijs/world'

export const columns = 15
export const rows = 10
export const field = [
  '...............',
  '...##....#.....',
  '...##....#.....',
  '......#....##..',
  '....#.#....##..',
  '....#..........',
  '....#.....#....',
  '..#....##.#....',
  '..#............',
  '...............',
]
const route = [
  [
    [6, 5],
    [3, 3],
    [1, 6],
    [3, 5],
  ],
  [
    [10, 2],
    [7, 1],
    [8, 4],
    [12, 2],
  ],
  [
    [11, 7],
    [12, 5],
    [8, 6],
    [9, 8],
  ],
]
const rallyPoint = { x: 8.25, y: 5.05 }
const home = { x: 1, y: 8 }
export const exit = { x: 13, y: 1 }
const dt = 0.05
const distance = (a: Readonly<Cell>, b: Readonly<Cell>) => Math.hypot(a.x - b.x, a.y - b.y)
export const titles: Readonly<Record<string, string>> = {
  watch: '巡逻',
  alarm: '警戒',
  rest: '休整',
  squad: '集结',
  patrol: '巡线',
  chase: '追击',
  capture: '拦截',
  search: '搜查',
  turn: '换岗',
  retreat: '撤退',
  assemble: '列队',
  hold: '待命',
  hurt: '电量低',
  order: '集结令',
  contact: '发现或记得',
  always: '无条件',
  close: '可拦截',
  visible: '可见',
  arrived: '到达岗点',
}
export const title = (key: string) => titles[key] ?? key
export const actions = ['patrol', 'chase', 'capture', 'search', 'turn', 'retreat', 'assemble', 'hold']
export const tests = ['hurt', 'order', 'contact', 'always', 'close', 'visible', 'arrived']
export const formations: SquadFormation[] = ['line', 'wedge', 'column']

interface Agent {
  unit: SquadMember
  heading: number
  points: Cell[]
  waypoint: number
  battery: number
  intelligence: ReturnType<typeof createPerception>
  contact?: Awareness
  goal?: Readonly<Cell>
  order?: Readonly<Cell>
  doing: string
  tag: boolean
}
const bindings: BrainBindings<Agent> = {
  tests: {
    hurt: a => a.battery < 100,
    order: a => !!a.order,
    contact: a => !!a.contact,
    always: () => true,
    close: a => !!a.contact?.visible && distance(a.unit.position, a.contact.position) < 0.65,
    visible: a => !!a.contact?.visible,
    arrived: a => distance(a.unit.position, a.points[a.waypoint]!) < 0.1,
  },
  actions: {
    patrol: {
      run(a) {
        a.goal = a.points[a.waypoint]
        a.doing = 'patrol'
        return 'running'
      },
    },
    turn: {
      run(a) {
        a.waypoint = (a.waypoint + 1) % a.points.length
        a.doing = 'turn'
        return 'success'
      },
    },
    chase: {
      run(a) {
        if (!a.contact?.visible) {
          return 'failure'
        }
        a.goal = a.contact.position
        a.doing = 'chase'
        return 'running'
      },
    },
    search: {
      run(a) {
        if (!a.contact) {
          return 'failure'
        }
        a.doing = 'search'
        a.goal = a.contact.position
        return 'running'
      },
    },
    capture: {
      run(a) {
        if (!bindings.tests.close!(a)) {
          return 'failure'
        }
        a.doing = 'capture'
        a.tag = true
        return 'success'
      },
    },
    retreat: {
      run(a, elapsed) {
        a.goal = a.points[0]
        a.doing = 'retreat'
        if (distance(a.unit.position, a.goal!) < 0.15) {
          a.battery = Math.min(100, a.battery + elapsed * 26)
        }
        return 'running'
      },
    },
    assemble: {
      run(a) {
        if (!a.order) {
          return 'failure'
        }
        a.doing = 'assemble'
        a.goal = a.order
        return 'running'
      },
    },
    hold: {
      run(a) {
        a.doing = 'hold'
        return 'running'
      },
    },
  },
}
export function validateWatch(p: BrainProject) {
  createBrain(p, bindings).dispose()
}

/** 固定 20 Hz，先感知、再决策、统一避让，最后结算本步发生的拦截。 */
export function createMission(initial: BrainProject) {
  let project = initial
  const mesh = createNavMesh(
    columns,
    rows,
    field
      .join('')
      .split('')
      .map(c => (c === '#' ? 0 : 1)),
  )
  const paths = route.map(path => path.map(([x, y]) => ({ x: x!, y: y! })))
  const squad = createSquad(
    mesh,
    paths.map((points, i) => ({ id: `G${i + 1}`, position: points[0]!, radius: 0.23, speed: 2 })),
  )
  const agents: Agent[] = squad.members.map((unit, i) => ({
    unit,
    points: paths[i]!,
    waypoint: 1,
    heading: i === 1 ? -Math.PI / 2 : Math.PI,
    battery: 100,
    doing: 'hold',
    tag: false,
    intelligence: createPerception(initial.perception),
  }))
  let brains = agents.map(() => createBrain(initial, bindings))
  const hero = { ...home }
  const intruder: TargetCandidate = { id: 'player', team: 'visitor', position: hero }
  let lure: TargetCandidate | undefined
  let expires = 0
  let hidden = false
  let step = 0
  let outcome: '' | 'arrived' | 'caught' = ''
  let plan: Cell[] = []
  let cursor = 0
  let order: SquadFormation | undefined
  const events: string[] = []
  let disposed = false
  function log(text: string) {
    events.unshift(`${(step * dt).toFixed(1)}s · ${text}`)
    if (events.length > 5) {
      events.pop()
    }
  }
  function move(to: Cell) {
    const path = mesh.findPath(hero, to, 0.23)
    if (outcome || !path.length) {
      return false
    }
    plan = path
    cursor = 1
    return true
  }
  function travel() {
    let left = dt * 3.4
    while (cursor < plan.length && left > 0) {
      const p = plan[cursor]!
      const d = distance(hero, p)
      if (d <= left) {
        hero.x = p.x
        hero.y = p.y
        left -= d
        cursor++
      }
      else {
        hero.x += ((p.x - hero.x) * left) / d
        hero.y += ((p.y - hero.y) * left) / d
        break
      }
    }
  }
  function rally(next?: SquadFormation) {
    if (next && !squad.rally(rallyPoint, 0, 1.05, next)) {
      return false
    }
    order = next
    for (const a of agents) {
      a.order = next && a.unit.goal ? { ...a.unit.goal } : undefined
    }
    log(order ? '收到集结令' : '恢复自主行动')
    return true
  }
  function beacon(index: number) {
    const a = agents[index]!
    const from = a.unit.position
    const dir = a.heading
    for (const r of [2.7, 1.8, 1.1, 0.75]) {
      const to = { x: from.x + Math.cos(dir) * r, y: from.y + Math.sin(dir) * r }
      if (!mesh.lineClear(from, to, 0.23)) {
        continue
      }
      lure = { id: 'beacon', team: 'visitor', position: to }
      for (const guard of agents) {
        guard.intelligence.provoke(lure, 42)
      }
      expires = step + 100
      log('信标发出强干扰')
      return true
    }
    return false
  }
  function tick() {
    if (disposed || outcome) {
      return
    }
    step++
    travel()
    if (step >= expires) {
      lure = undefined
    }
    const targets: TargetCandidate[] = hidden ? [] : [intruder]
    if (lure) {
      targets.push(lure)
    }
    for (const [i, a] of agents.entries()) {
      const { position, id } = a.unit
      const old = a.contact
      a.contact = a.intelligence.observe({ id, team: 'guard', position }, a.heading, targets, dt, mesh.lineClear)
      if (old?.id !== a.contact?.id || old?.visible !== a.contact?.visible) {
        log(
          `${id} ${!a.contact ? '失去线索' : a.contact.visible ? '发现' : '记住'}${a.contact ? (a.contact.id === 'player' ? '玩家' : '信标') : ''}`,
        )
      }
      a.goal = undefined
      a.tag = false
      a.doing = 'hold'
      const brain = brains[i]!
      brain.tick(a, dt)
      if (brain.lastEdge) {
        log(`${id} → ${title(brain.state)} · ${title(brain.lastEdge.when)}`)
      }
      squad.move(id, a.goal)
    }
    squad.step(dt)
    for (const a of agents) {
      const { position, velocity } = a.unit
      if (a.tag && a.contact) {
        if (a.contact.id === 'player') {
          outcome = 'caught'
          log(`${a.unit.id} 拦截了你`)
        }
        else if (lure) {
          lure = undefined
          log(`${a.unit.id} 拆除信标`)
        }
      }
      if (a.contact?.visible && a.doing === 'chase') {
        a.heading = Math.atan2(a.contact.position.y - position.y, a.contact.position.x - position.x)
      }
      else if (Math.hypot(velocity.x, velocity.y) > 0.05) {
        a.heading = Math.atan2(velocity.y, velocity.x)
      }
      else {
        a.heading += dt * 0.8
      }
    }
    if (!outcome && distance(hero, exit) < 0.38) {
      outcome = 'arrived'
      log('已通过北侧出口')
    }
  }
  return {
    hero,
    agents,
    events,
    mesh,
    get project() {
      return project
    },
    get brains() {
      return brains
    },
    get hidden() {
      return hidden
    },
    get order() {
      return order
    },
    get outcome() {
      return outcome
    },
    get lure() {
      return lure?.position
    },
    get path() {
      return plan
    },
    get cursor() {
      return cursor
    },
    get step() {
      return step
    },
    tick,
    move,
    rally,
    beacon,
    hide() {
      hidden = !hidden
      log(hidden ? '已隐身，只保留最后目击点' : '已现身')
    },
    provoke() {
      for (const a of agents) {
        a.intelligence.provoke(intruder, 85)
      }
      log('玩家发出强信号')
    },
    weaken(i: number) {
      agents[i]!.battery = 25
      log(`G${i + 1} 请求充电`)
    },
    configure(p: BrainProject) {
      const next = agents.map(() => createBrain(p, bindings))
      for (const brain of brains) {
        brain.dispose()
      }
      brains = next
      project = p
      for (const a of agents) {
        delete a.contact
        a.intelligence = createPerception(p.perception)
        a.doing = 'hold'
        squad.move(a.unit.id, undefined)
      }
      log('新行为已应用，重新感知')
    },
    dispose() {
      if (!disposed) {
        disposed = true
        for (const b of brains) {
          b.dispose()
        }
        squad.dispose()
      }
    },
  }
}
export type Mission = ReturnType<typeof createMission>
