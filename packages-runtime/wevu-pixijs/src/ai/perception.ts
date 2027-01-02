import type { TargetCandidate } from '../world/behavior'
import type { Cell } from '../world/navigation'

/** 感知半径（格）、完整视角（度）、记忆时长（秒）、每秒衰减的仇恨分及换目标所需的分差。 */
export interface PerceptionConfig {
  range: number
  fov: number
  memory: number
  decay: number
  switchMargin: number
}

/** 一次观测的不可变快照。失去视野后保留最后可见坐标，age 为距上次可见的秒数。 */
export interface Awareness {
  readonly id: string
  readonly position: Readonly<Cell>
  readonly visible: boolean
  readonly threat: number
  readonly age: number
}

function bounded(input: Record<string, unknown>, field: keyof PerceptionConfig, max: number): number {
  const value = input[field]
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > max) {
    throw new RangeError(`Invalid perception ${field}`)
  }
  return value
}

/** 从外部数据读取配置，拒绝缺失、越界或非有限数值，仅复制支持的字段。 */
export function readPerception(input: unknown): PerceptionConfig {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError('Invalid perception config')
  }
  const fields = input as Record<string, unknown>
  return Object.freeze({
    range: bounded(fields, 'range', 64),
    fov: bounded(fields, 'fov', 360),
    memory: bounded(fields, 'memory', 60),
    decay: bounded(fields, 'decay', 100),
    switchMargin: bounded(fields, 'switchMargin', 100),
  })
}

const limit = 128
const empty: readonly Awareness[] = Object.freeze([])

interface Hostility {
  team: string
  amount: number
  age: number
}

function checkPosition({ x, y }: Readonly<Cell>) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    throw new RangeError('Invalid target position')
  }
}

/**
 * 每个观察者使用一个实例，候选 id 唯一。朝向为弧度，从 +X 向 +Y 增大；视角和半径含边界。
 * 威胁为 max(0, 半径 - 到最后可见位置的距离) 加仇恨。可见优先，同组内当前目标享有换目标分差，
 * 修正分相同则按 id 升序。保留前 128 个快照，失去视野满 memory 秒即遗忘。
 * provoke 只累加仇恨，下次观测先按经过秒数衰减再计分；仇恨最多保留 128 个 id，超出淘汰最早加入者。
 */
export function createPerception(config: PerceptionConfig) {
  const { range, fov, memory, decay, switchMargin } = readPerception(config)
  const minCos = Math.cos(fov * Math.PI / 360)
  const unseen = new Map<string, Awareness>()
  const hostility = new Map<string, Hostility>()
  const updates = new Map<string, 'visible' | 'forget'>()
  let contacts = empty
  let locked: string | undefined
  let team: string | undefined

  function reset() {
    unseen.clear()
    hostility.clear()
    updates.clear()
    contacts = empty
    locked = undefined
    team = undefined
  }

  function provoke(candidate: TargetCandidate, amount: number) {
    if (!Number.isFinite(amount) || amount < 0) {
      throw new RangeError('Invalid provocation amount')
    }
    if (amount === 0 || candidate.active === false || candidate.team === team) {
      return
    }
    const prior = hostility.get(candidate.id)
    if (prior) {
      prior.amount = Math.min(Number.MAX_VALUE, prior.amount + amount)
    }
    else {
      if (hostility.size === limit) {
        hostility.delete(hostility.keys().next().value!)
      }
      hostility.set(candidate.id, { team: candidate.team, amount, age: 0 })
    }
  }

  function retain(next: Awareness[], id: string, position: Readonly<Cell>, visible: boolean, threat: number, age: number) {
    const score = threat + (id === locked ? switchMargin : 0)
    let low = 0
    let high = next.length
    while (low < high) {
      const middle = (low + high) >>> 1
      const other = next[middle]
      const otherScore = other.threat + (other.id === locked ? switchMargin : 0)
      if (visible !== other.visible ? visible : score > otherScore || (score === otherScore && id < other.id)) {
        high = middle
      }
      else {
        low = middle + 1
      }
    }
    if (low === limit) {
      return
    }
    if (next.length === limit) {
      next.pop()
    }
    const snapshot = visible ? Object.freeze({ x: position.x, y: position.y }) : position
    next.splice(low, 0, Object.freeze({ id, position: snapshot, visible, threat, age }))
  }

  function observe(
    self: TargetCandidate,
    heading: number,
    candidates: readonly TargetCandidate[],
    seconds: number,
    lineClear?: (from: Readonly<Cell>, to: Readonly<Cell>) => boolean,
  ): Awareness | undefined {
    if (!Number.isFinite(heading) || !Number.isFinite(seconds) || seconds < 0) {
      throw new RangeError('Invalid perception heading or time')
    }
    if (self.active === false) {
      reset()
      return undefined
    }
    checkPosition(self.position)
    if (team !== undefined && team !== self.team) {
      reset()
    }
    team = self.team
    const facingX = Math.cos(heading)
    const facingY = Math.sin(heading)
    const loss = seconds * decay
    unseen.clear()
    updates.clear()
    for (const contact of contacts) {
      unseen.set(contact.id, contact)
    }

    const next: Awareness[] = []
    for (const candidate of candidates) {
      const { id, position } = candidate
      if (id === self.id || candidate.team === team || candidate.active === false) {
        unseen.delete(id)
        if (hostility.has(id)) {
          updates.set(id, 'forget')
        }
        continue
      }
      checkPosition(position)
      const dx = position.x - self.position.x
      const dy = position.y - self.position.y
      const distance = Math.hypot(dx, dy)
      if (distance > range
        || (fov < 360 && dx * facingX + dy * facingY < distance * (minCos - Number.EPSILON))
        || (lineClear && !lineClear(self.position, position))) {
        continue
      }
      unseen.delete(id)
      const boost = hostility.get(id)
      if (boost) {
        updates.set(id, 'visible')
      }
      retain(next, id, position, true, range - distance + Math.max(0, (boost?.amount ?? 0) - loss), 0)
    }
    for (const prior of unseen.values()) {
      const age = prior.age + seconds
      if (age >= memory) {
        updates.set(prior.id, 'forget')
        continue
      }
      const { id, position } = prior
      const distance = Math.hypot(position.x - self.position.x, position.y - self.position.y)
      const boost = Math.max(0, (hostility.get(id)?.amount ?? 0) - loss)
      retain(next, id, position, false, Math.max(0, range - distance) + boost, age)
    }
    unseen.clear()
    for (const [id, boost] of hostility) {
      boost.amount -= loss
      const update = updates.get(id)
      boost.age = update === 'visible' ? 0 : boost.age + seconds
      if (boost.amount <= 0 || update === 'forget' || id === self.id || boost.team === team || (!update && boost.age >= memory)) {
        hostility.delete(id)
      }
    }
    contacts = Object.freeze(next)
    locked = contacts[0]?.id
    return contacts[0]
  }

  return {
    observe,
    provoke,
    reset,
    get contacts(): readonly Awareness[] { return contacts },
  }
}
