import type { DecisionNode } from '@wevu/pixijs/ai'
import { createBrainEditor } from '@wevu/pixijs/ai'
import { actions, tests, title, validateWatch } from './scenario'

export const senses = ['视距', '视角', '记忆秒数', '仇恨衰减', '换敌分差']
const fields = ['range', 'fov', 'memory', 'decay', 'switchMargin'] as const
const steps = [0.5, 15, 0.5, 1, 1]
const max = [64, 360, 60, 100, 100]
const labels = { guard: '守卫', condition: '判断', sequence: '依次执行', selector: '优先选择', wait: '等待', action: '动作' }
function describe(node: DecisionNode) {
  if (node.type === 'action') {
    return title(node.action)
  }
  if (node.type === 'condition' || node.type === 'guard') {
    return `若 ${title(node.test)}`
  }
  if (node.type === 'wait') {
    return `等待 ${node.seconds}s`
  }
  return labels[node.type]
}
interface Row {
  node: DecisionNode
  depth: number
  parent?: string
  index: number
}
function flatten(root: DecisionNode) {
  const rows: Row[] = []
  function visit(node: DecisionNode, depth: number, index: number, parent?: string) {
    rows.push({ node, depth, parent, index })
    if (node.type === 'guard') {
      visit(node.child, depth + 1, 0)
    }
    if (node.type === 'selector' || node.type === 'sequence') {
      node.children.forEach((child, i) => visit(child, depth + 1, i, node.id))
    }
  }
  visit(root, 0, 0)
  return rows
}
function cycle(names: readonly string[], value: string, delta: number) {
  return names[(names.indexOf(value) + names.length + delta) % names.length]!
}
export function watchEditor(source: unknown) {
  const editor = createBrainEditor(source, validateWatch)
  let edge = 0
  let state = 1
  let selected = 0
  let field = 0
  function model() {
    const { states, edges, perception } = editor.project
    state = Math.max(0, Math.min(state, states.length - 1))
    edge = Math.max(0, Math.min(edge, edges.length - 1))
    const branch = states[state]!
    const rows = flatten(branch.root)
    selected = Math.max(0, Math.min(selected, rows.length - 1))
    const item = rows[selected]!
    const link = edges[edge]
    return {
      field,
      value: perception[fields[field]!],
      stateName: title(branch.id),
      selected,
      nodeName: `${labels[item.node.type]} · ${item.node.id}`,
      canRaise: item.parent !== undefined && item.index > 0,
      canLower: item.parent !== undefined && rows.some(row => row.parent === item.parent && row.index > item.index),
      nodes: rows.map(r => ({ id: r.node.id, text: describe(r.node), offset: `padding-left: ${10 + r.depth * 13}px` })),
      link: link ? `${edge + 1}/${edges.length} · ${link.from === '*' ? '任意' : title(link.from)} → ${title(link.to)}` : '无转移',
      test: link ? title(link.when) : '—',
      after: link ? link.after : 0,
      hasLink: !!link,
      prev: edge > 0,
      next: edge + 1 < edges.length,
      undo: editor.canUndo,
      redo: editor.canRedo,
    }
  }
  function edit(key: string, i: number) {
    const { states, edges, perception } = editor.project
    const root = states[state]!.root
    const item = flatten(root)[selected]!
    const node = item.node
    const link = edges[edge]
    switch (key) {
      case 'node':
        selected = i
        break
      case 'branch':
        state = (state + states.length + i) % states.length
        selected = 0
        break
      case 'field':
        field = i
        break
      case 'tune': {
        const name = fields[field]!
        const value = Math.max(0, Math.min(max[field]!, perception[name] + i * steps[field]!))
        if (value !== perception[name]) {
          editor.tune({ [name]: value })
        }
        break
      }
      case 'link':
        if (link) {
          edge = (edge + edges.length + i) % edges.length
        }
        break
      case 'priority':
        if (link) {
          editor.moveEdge(edge, edge + i)
          edge += i
        }
        break
      case 'rule':
        if (link) {
          editor.edge(edge, { ...link, when: cycle(tests, link.when, i) })
        }
        break
      case 'to':
        if (link) {
          editor.edge(edge, {
            ...link,
            to: cycle(
              states.map(s => s.id),
              link.to,
              i,
            ),
          })
        }
        break
      case 'from':
        if (link) {
          editor.edge(edge, { ...link, from: cycle(['*', ...states.map(s => s.id)], link.from, i) })
        }
        break
      case 'delay':
        if (link) {
          editor.edge(edge, { ...link, after: Math.min(3600, Math.max(0, Number((link.after + 0.25 * i).toFixed(3)))) })
        }
        break
      case 'add':
        editor.edge(edges.length, { from: '*', to: states[state]!.id, when: 'always', after: 0 })
        edge = edges.length
        break
      case 'delete':
        if (link) {
          editor.removeEdge(edge)
        }
        break
      case 'shift':
        if (item.parent) {
          editor.moveChild(item.parent, item.index, item.index + i)
          selected = flatten(editor.project.states[state]!.root).findIndex(r => r.node.id === node.id)
        }
        break
      case 'change': {
        switch (node.type) {
          case 'selector':
          case 'sequence':
            editor.replace(node.id, { ...node, type: node.type === 'selector' ? 'sequence' : 'selector' })
            break
          case 'guard':
          case 'condition':
            editor.replace(node.id, { ...node, test: cycle(tests, node.test, i) })
            break
          case 'wait':
            editor.replace(node.id, { ...node, seconds: Math.min(3600, Math.max(0, Number((node.seconds + i * 0.2).toFixed(3)))) })
            break
          case 'action':
            editor.replace(node.id, { ...node, action: cycle(actions, node.action, i) })
            break
        }
        break
      }
      case 'undo':
        editor.undo()
        break
      case 'redo':
        editor.redo()
        break
    }
  }
  return { editor, model, edit }
}
