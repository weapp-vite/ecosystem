import type { BehaviorNode, BehaviorStatus } from '../world/behavior'
import type { BrainEdge, BrainProject, DecisionNode } from './program'
import { createBehaviorTree } from '../world/behavior'
import { readBrainProject } from './program'

export interface BrainBindings<C> {
  readonly tests: Readonly<Record<string, (context: C) => boolean>>
  readonly actions: Readonly<Record<string, { run: (context: C, seconds: number) => BehaviorStatus, abort?: (context: C) => void }>>
  readonly enter?: (context: C, state: string) => void
  readonly exit?: (context: C, state: string) => void
}

function lookup<T>(table: Readonly<Record<string, T>>, key: string): T {
  if (!Object.prototype.hasOwnProperty.call(table, key)) {
    throw new TypeError(`Unregistered AI binding: ${key}`)
  }
  return table[key]!
}

/** 将纯数据编译到 world 行为树。每个 NPC 拥有独立时钟；按上一帧结束时的驻留时间判断，先终止旧动作再进入新状态。 */
export function createBrain<C>(input: BrainProject, bindings: BrainBindings<C>) {
  const project = readBrainProject(input)
  let state = project.initial
  let elapsed = 0
  let compensation = 0
  let leaf: string | undefined
  let lastEdge: BrainEdge | undefined
  let result: BehaviorStatus | undefined
  let interruptions = 0
  let disposed = false
  let stepping = false
  const empty = Symbol('initial')
  let previous: C | typeof empty = empty
  function predicate(key: string) {
    const test = lookup(bindings.tests, key)
    if (typeof test !== 'function') {
      throw new TypeError(`Expected AI predicate: ${key}`)
    }
    return test
  }
  function compile(node: DecisionNode): BehaviorNode<C> {
    const { type, id } = node
    switch (type) {
      case 'action': {
        const entry = lookup(bindings.actions, node.action)
        if (typeof entry?.run !== 'function' || (entry.abort !== undefined && typeof entry.abort !== 'function')) {
          throw new TypeError(`Expected AI action: ${node.action}`)
        }
        return {
          type,
          run(context, seconds) {
            leaf = id
            return entry.run(context, seconds)
          },
          abort(context) {
            interruptions++
            entry.abort?.(context)
          },
        }
      }
      case 'guard':
        return { type, test: predicate(node.test), child: compile(node.child) }
      case 'selector':
      case 'sequence':
        return { type, children: node.children.map(compile) }
      case 'condition': {
        const test = predicate(node.test)
        return {
          type,
          test(context) {
            leaf = id
            return test(context)
          },
        }
      }
      case 'wait':
        // 保持原有等待节点的剩余时间语义，通过同一入口记录等待中的叶节点。
        return {
          type: 'guard',
          test() {
            leaf = id
            return true
          },
          child: { type, seconds: node.seconds },
        }
    }
  }
  const states = new Map(project.states.map(s => [s.id, createBehaviorTree(compile(s.root))]))
  const edges = project.edges.map(edge => ({ edge, check: predicate(edge.when) }))
  function release() {
    if (previous !== empty) {
      const old = previous
      previous = empty
      states.get(state)!.reset()
      bindings.exit?.(old, state)
    }
  }
  function restart(dispose: boolean) {
    if (stepping) {
      throw new Error('Cannot reset AI during a callback')
    }
    if (disposed) {
      return
    }
    stepping = true
    try {
      release()
    }
    finally {
      stepping = false
      disposed = dispose
      state = project.initial
      elapsed = compensation = interruptions = 0
      lastEdge = leaf = result = undefined
    }
  }
  function tick(context: C, seconds: number) {
    if (stepping || disposed) {
      throw new Error('AI controller unavailable')
    }
    if (!Number.isFinite(seconds) || seconds < 0) {
      throw new RangeError('Invalid AI time')
    }
    stepping = true
    try {
      lastEdge = undefined
      leaf = undefined
      if (previous === empty) {
        bindings.enter?.(context, state)
        previous = context
      }
      for (const { edge, check } of edges) {
        // 指向当前状态的规则只保持优先级，不重新进入；否则计时归零会让次级规则立即抢走状态。
        if ((edge.from !== '*' && edge.from !== state) || (edge.to !== state && elapsed < edge.after) || !check(context)) {
          continue
        }
        if (edge.to !== state) {
          release()
          state = edge.to
          elapsed = compensation = 0
          lastEdge = edge
          bindings.enter?.(context, state)
        }
        break
      }
      previous = context
      result = states.get(state)!.tick(context, seconds)
      const add = seconds - compensation
      const next = elapsed + add
      compensation = next - elapsed - add
      elapsed = next
      return result
    }
    finally {
      stepping = false
    }
  }
  return {
    tick,
    reset: () => restart(false),
    dispose: () => restart(true),
    get state() {
      return state
    },
    get elapsed() {
      return elapsed
    },
    get lastEdge() {
      return lastEdge
    },
    /** 本帧最后访问的动作、条件或等待节点。 */
    get leaf() {
      return leaf
    },
    get result() {
      return result
    },
    get interruptions() {
      return interruptions
    },
  }
}
