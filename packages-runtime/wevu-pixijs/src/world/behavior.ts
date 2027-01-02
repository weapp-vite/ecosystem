import type { Cell } from './navigation'

/** 本次执行的结果；仅 running 会保留进度到下一帧。 */
export type BehaviorStatus = 'success' | 'failure' | 'running'

/** 可复用的行为定义。顺序节点记住进度，选择节点和守卫每帧重新判断。 */
export type BehaviorNode<C>
  = | { type: 'action', run: (context: C, seconds: number) => BehaviorStatus, abort?: (context: C) => void }
    | { type: 'condition', test: (context: C) => boolean }
    | { type: 'sequence' | 'selector', children: readonly BehaviorNode<C>[] }
    | { type: 'wait', seconds: number }
    | { type: 'guard', test: (context: C) => boolean, child: BehaviorNode<C> }

interface Step<C> {
  tick: (context: C) => BehaviorStatus
  reset?: () => void
}

const idle = Symbol('idle')

function checkSeconds(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) {
    throw new RangeError('Invalid behavior time')
  }
}

/**
 * 每个实例独立保存执行进度。等待节点扣除本帧用时，动作收到剩余秒数。
 * 抢占、守卫失效或 reset 时，以运行中动作上次收到的上下文调用一次 abort。
 */
export function createBehaviorTree<C>(definition: BehaviorNode<C>): {
  tick: (context: C, seconds: number) => BehaviorStatus
  reset: () => void
} {
  let budget = 0

  function compile(node: BehaviorNode<C>): Step<C> {
    if (node.type === 'condition') {
      return { tick: context => node.test(context) ? 'success' : 'failure' }
    }
    if (node.type === 'action') {
      let active: C | typeof idle = idle
      return {
        tick(context) {
          const status = node.run(context, budget)
          if (status !== 'running' && status !== 'success' && status !== 'failure') {
            throw new TypeError('Invalid behavior status')
          }
          active = status === 'running' && node.abort ? context : idle
          return status
        },
        reset() {
          if (active !== idle) {
            const context = active
            active = idle
            node.abort?.(context)
          }
        },
      }
    }
    if (node.type === 'wait') {
      const duration = node.seconds
      checkSeconds(duration)
      let remaining = duration
      let rounding = 0
      function reset() {
        remaining = duration
        rounding = 0
      }
      return {
        tick() {
          // 补偿连续小步的舍入误差，避免整秒等待多占一帧。
          const spent = budget - rounding
          const left = remaining - spent
          if (left > Number.EPSILON * duration) {
            rounding = (remaining - left) - spent
            remaining = left
            budget = 0
            return 'running'
          }
          budget = Math.max(0, -left)
          reset()
          return 'success'
        },
        reset,
      }
    }
    if (node.type === 'guard') {
      const child = compile(node.child)
      return {
        tick(context) {
          if (node.test(context)) {
            return child.tick(context)
          }
          child.reset?.()
          return 'failure'
        },
        reset: child.reset,
      }
    }

    const children = node.children.map(compile)
    const sequence = node.type === 'sequence'
    const advance = sequence ? 'success' : 'failure'
    let active = -1
    function reset() {
      if (active >= 0) {
        const child = children[active]
        active = -1
        child.reset?.()
      }
    }
    return {
      tick(context) {
        const start = sequence && active >= 0 ? active : 0
        for (let i = start; i < children.length; i++) {
          const status = children[i].tick(context)
          if (status === advance) {
            continue
          }
          // 只有更高优先级的分支接管时才中断旧分支，自然结束不触发 abort。
          if (i < active) {
            reset()
          }
          active = status === 'running' ? i : -1
          return status
        }
        active = -1
        return advance
      },
      reset,
    }
  }

  const root = compile(definition)
  return {
    tick(context, seconds) {
      checkSeconds(seconds)
      budget = seconds
      return root.tick(context)
    },
    reset() { root.reset?.() },
  }
}

/** 参与索敌的角色；未指定 active 时视为活跃。 */
export interface TargetCandidate {
  readonly id: string
  readonly team: string
  readonly position: Readonly<Cell>
  readonly active?: boolean
}

function checkPosition(position: Readonly<Cell>) {
  if (!Number.isFinite(position.x) || !Number.isFinite(position.y)) {
    throw new RangeError('Invalid target position')
  }
}

/**
 * 选择范围内最近的可见敌人，等距时按 id 字典序选择，返回原对象。
 * currentId 对应的可见敌人在 retainRange 内优先保留，该半径默认等于 range，不能更小。
 */
export function selectTarget<T extends TargetCandidate>(self: TargetCandidate, candidates: readonly T[], options: {
  range: number
  visible?: (from: Readonly<Cell>, to: Readonly<Cell>) => boolean
  currentId?: string
  retainRange?: number
}): T | undefined {
  const { range, visible, currentId, retainRange = range } = options
  if (!Number.isFinite(range) || range < 0 || !Number.isFinite(retainRange) || retainRange < range) {
    throw new RangeError('Invalid target range')
  }
  if (self.active === false) {
    return undefined
  }
  checkPosition(self.position)
  let nearest: T | undefined
  let bestDistance = range
  for (const candidate of candidates) {
    if (candidate.id === self.id || candidate.team === self.team || candidate.active === false) {
      continue
    }
    checkPosition(candidate.position)
    const current = candidate.id === currentId
    const distance = Math.hypot(candidate.position.x - self.position.x, candidate.position.y - self.position.y)
    if (distance > (current ? retainRange : bestDistance)
      || (!current && distance === bestDistance && nearest && candidate.id >= nearest.id)) {
      continue
    }
    if (visible && !visible(self.position, candidate.position)) {
      continue
    }
    if (current) {
      return candidate
    }
    nearest = candidate
    bestDistance = distance
  }
  return nearest
}
