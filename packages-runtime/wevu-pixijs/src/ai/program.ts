import type { PerceptionConfig } from './perception'
import { readPerception } from './perception'

/** 纯数据行为树。节点名跨状态唯一；引用的条件和动作只能由游戏注册。 */
export type DecisionNode
  = | { readonly id: string, readonly type: 'selector' | 'sequence', readonly children: readonly DecisionNode[] }
    | { readonly id: string, readonly type: 'guard', readonly test: string, readonly child: DecisionNode }
    | { readonly id: string, readonly type: 'condition', readonly test: string }
    | { readonly id: string, readonly type: 'wait', readonly seconds: number }
    | { readonly id: string, readonly type: 'action', readonly action: string }

export interface BrainState {
  readonly id: string
  readonly root: DecisionNode
}
export interface BrainEdge {
  /** * 匹配任意源状态。按数组顺序匹配，同一帧最多转换一次。 */
  readonly from: string
  readonly to: string
  readonly when: string
  /** 最短驻留秒数。 */
  readonly after: number
}
export interface BrainProject {
  readonly kind: 'wevu-brain'
  readonly version: 1
  readonly initial: string
  readonly perception: Readonly<PerceptionConfig>
  readonly states: readonly BrainState[]
  readonly edges: readonly BrainEdge[]
}

const checked = new WeakSet<BrainProject>()
function name(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-z][\w-]{0,39}$/i.test(value) || value === 'constructor' || value === 'prototype') {
    throw new TypeError('Invalid AI identifier')
  }
  return value
}
function duration(n: number) {
  if (!Number.isFinite(n) || n < 0 || n > 3600) {
    throw new RangeError('Invalid AI duration')
  }
  return n
}
function list<T>(data: readonly T[], min: number, max: number) {
  if (!Array.isArray(data) || data.length < min || data.length > max) {
    throw new RangeError('Invalid AI list length')
  }
  return data
}

/** 规范化为独立的只读快照。最多 16 个状态、64 条边、128 个节点、16 层；拒绝重复标识和悬空边。 */
export function readBrainProject(input: unknown): BrainProject {
  if (typeof input === 'string' && input.length > 65536) {
    throw new RangeError('Brain JSON too large')
  }
  const source: BrainProject = typeof input === 'string' ? JSON.parse(input) : (input as BrainProject)
  if (checked.has(source)) {
    return source
  }
  if (source?.kind !== 'wevu-brain' || source.version !== 1) {
    throw new TypeError('Invalid brain kind or version')
  }
  const nodes = new Set<string>()
  const keys = new Set<string>()
  function visit(node: DecisionNode, depth: number): DecisionNode {
    const id = name(node?.id)
    if (depth > 16 || nodes.size >= 128 || nodes.has(id)) {
      throw new RangeError(`Duplicate or excessive brain node: ${id}`)
    }
    nodes.add(id)
    const { type } = node
    switch (type) {
      case 'sequence':
      case 'selector':
        return Object.freeze({
          id,
          type,
          children: Object.freeze(Array.from(list(node.children, 1, 16), child => visit(child, depth + 1))),
        })
      case 'guard':
        return Object.freeze({ id, type, test: name(node.test), child: visit(node.child, depth + 1) })
      case 'condition':
        return Object.freeze({ id, type, test: name(node.test) })
      case 'wait':
        return Object.freeze({ id, type, seconds: duration(node.seconds) })
      case 'action':
        return Object.freeze({ id, type, action: name(node.action) })
      default:
        throw new TypeError('Unknown brain node')
    }
  }
  const states = Array.from(list(source.states, 1, 16), (state) => {
    const id = name(state?.id)
    if (keys.has(id)) {
      throw new TypeError(`Duplicate AI state: ${id}`)
    }
    keys.add(id)
    return Object.freeze({ id, root: visit(state.root, 1) })
  })
  function stateId(value: string) {
    if (!keys.has(value)) {
      throw new TypeError(`Unknown AI state: ${String(value)}`)
    }
    return value
  }
  const edges = Array.from(list(source.edges, 0, 64), edge =>
    Object.freeze({
      from: edge.from === '*' ? '*' : stateId(edge.from),
      to: stateId(edge.to),
      when: name(edge.when),
      after: duration(edge.after),
    }))
  const project = Object.freeze({
    kind: 'wevu-brain',
    version: 1,
    initial: stateId(source.initial),
    perception: readPerception(source.perception),
    states: Object.freeze(states),
    edges: Object.freeze(edges),
  } as const)
  checked.add(project)
  return project
}
