import type { PerceptionConfig } from './perception'
import type { BrainEdge, BrainProject, DecisionNode } from './program'
import { readBrainProject } from './program'

function at(length: number, index: number) {
  if (!Number.isInteger(index) || index < 0 || index >= length) {
    throw new RangeError('Invalid AI index')
  }
  return index
}
function reorder<T>(values: readonly T[], from: number, to: number) {
  const copy = values.slice()
  const value = copy[at(copy.length, from)]!
  at(copy.length, to)
  copy.splice(from, 1)
  copy.splice(to, 0, value)
  return copy
}

/** 可选校验函数可在提交前尝试绑定游戏规则。导入、替换、重排与撤销都以完整项目为单位。 */
export function createBrainEditor(source: unknown, validate?: (value: BrainProject) => void) {
  let project = readBrainProject(source)
  validate?.(project)
  const past: BrainProject[] = []
  const future: BrainProject[] = []
  function commit(raw: unknown) {
    const next = readBrainProject(raw)
    if (next === project) {
      return false
    }
    validate?.(next)
    if (past.length === 32) {
      past.shift()
    }
    past.push(project)
    project = next
    future.length = 0
    return true
  }
  function swap(from: BrainProject[], to: BrainProject[]) {
    const item = from.pop()
    if (!item) {
      return false
    }
    to.push(project)
    project = item
    return true
  }
  function edit(id: string, apply: (node: DecisionNode) => DecisionNode) {
    let found = false
    function visit(node: DecisionNode): DecisionNode {
      if (found) {
        return node
      }
      if (node.id === id) {
        found = true
        return apply(node)
      }
      if (node.type === 'guard') {
        return { ...node, child: visit(node.child) }
      }
      if (node.type === 'sequence' || node.type === 'selector') {
        return { ...node, children: node.children.map(visit) }
      }
      return node
    }
    const states = project.states.map(s => ({ ...s, root: visit(s.root) }))
    if (!found) {
      throw new TypeError(`Unknown node: ${id}`)
    }
    return commit({ ...project, states })
  }
  function children(id: string, change: (list: readonly DecisionNode[]) => readonly DecisionNode[]) {
    return edit(id, (node) => {
      if (node.type !== 'selector' && node.type !== 'sequence') {
        throw new TypeError('Expected composite node')
      }
      return { ...node, children: change(node.children) }
    })
  }
  return {
    get project() {
      return project
    },
    get canUndo() {
      return past.length > 0
    },
    get canRedo() {
      return future.length > 0
    },
    undo: () => swap(past, future),
    redo: () => swap(future, past),
    exportScene: () => JSON.stringify(project),
    importScene: commit,
    initial: (id: string) => commit({ ...project, initial: id }),
    tune: (patch: Partial<PerceptionConfig>) => commit({ ...project, perception: { ...project.perception, ...patch } }),
    edge(index: number, value: BrainEdge) {
      const edges = project.edges.slice()
      edges[at(edges.length + 1, index)] = value
      return commit({ ...project, edges })
    },
    removeEdge(index: number) {
      const edges = project.edges.slice()
      edges.splice(at(edges.length, index), 1)
      return commit({ ...project, edges })
    },
    moveEdge: (from: number, to: number) => commit({ ...project, edges: reorder(project.edges, from, to) }),
    replace: (id: string, node: DecisionNode) => edit(id, () => node),
    moveChild: (id: string, from: number, to: number) => children(id, list => reorder(list, from, to)),
    insert: (id: string, index: number, node: DecisionNode) =>
      children(id, (list) => {
        const copy = list.slice()
        copy.splice(at(copy.length + 1, index), 0, node)
        return copy
      }),
    removeChild: (id: string, index: number) =>
      children(id, (list) => {
        const copy = list.slice()
        copy.splice(at(copy.length, index), 1)
        return copy
      }),
  }
}
