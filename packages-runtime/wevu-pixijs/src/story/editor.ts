import type { StoryChoice, StoryNode, StoryProject } from './project'
import type { QuestDefinition } from './quests'
import { readStoryProject } from './project'

function replace<T extends { id: string }>(values: readonly T[], item: T) {
  const list = values.slice()
  const index = values.findIndex(v => v.id === item.id)
  if (index < 0) {
    list.push(item)
  }
  else {
    list[index] = item
  }
  return list
}

// 分别从起点向前和从所有结局向后遍历；分支条件取决于局内状态，静态检查不假设它们的值。
function routes(project: StoryProject) {
  const next = new Map<string, string[]>()
  const previous = new Map<string, string[]>()
  const endings: string[] = []
  for (const n of project.nodes) {
    if (n.kind === 'end') {
      endings.push(n.id)
      continue
    }
    const targets = n.kind === 'talk' ? n.choices.map(c => c.to) : [n.next]
    next.set(n.id, targets)
    for (const target of targets) {
      const inbound = previous.get(target)
      if (inbound) {
        inbound.push(n.id)
      }
      else {
        previous.set(target, [n.id])
      }
    }
  }
  function visit(graph: Map<string, string[]>, seeds: string[]) {
    const seen = new Set(seeds)
    for (const id of seen) {
      for (const target of graph.get(id) ?? []) {
        seen.add(target)
      }
    }
    return seen
  }
  const reachable = visit(next, [project.start])
  const leadsToEnd = visit(previous, endings)
  return Object.freeze({
    unreachable: Object.freeze(project.nodes.filter(n => !reachable.has(n.id)).map(n => n.id)),
    deadEnds: Object.freeze(project.nodes.filter(n => reachable.has(n.id) && !leadsToEnd.has(n.id)).map(n => n.id)),
  })
}

/** 编辑结果先完成全部引用与游戏资源校验，再提交历史。跨多个节点的操作可一次 importScene。 */
export function createStoryEditor(raw: unknown, validate?: (project: StoryProject) => void) {
  let project = readStoryProject(raw)
  validate?.(project)
  let links: ReturnType<typeof routes> | undefined
  const past: StoryProject[] = []
  const future: StoryProject[] = []
  function commit(input: unknown) {
    const next = readStoryProject(input)
    if (next === project) {
      return false
    }
    validate?.(next)
    if (past.length === 24) {
      past.shift()
    }
    past.push(project)
    project = next
    links = undefined
    future.length = 0
    return true
  }
  function swap(from: StoryProject[], to: StoryProject[]) {
    const next = from.pop()
    if (!next) {
      return false
    }
    to.push(project)
    project = next
    links = undefined
    return true
  }
  function putNode(node: StoryNode) {
    return commit({ ...project, nodes: replace(project.nodes, node) })
  }
  function dialogue(id: string) {
    const n = project.nodes.find(node => node.id === id)
    if (n?.kind !== 'talk') {
      throw new TypeError('Expected a dialogue node')
    }
    return n
  }
  return {
    /** 仅按连线判定：从起点不可达，以及可达但无法走到任何结局的节点。 */
    get routes() {
      return links ??= routes(project)
    },
    get project() {
      return project
    },
    get canUndo() {
      return !!past.length
    },
    get canRedo() {
      return !!future.length
    },
    importScene: commit,
    exportScene: () => JSON.stringify(project),
    undo: () => swap(past, future),
    redo: () => swap(future, past),
    putNode,
    setStart: (start: string) => commit({ ...project, start }),
    putQuest: (quest: QuestDefinition) => commit({ ...project, quests: replace(project.quests, quest) }),
    removeNode(id: string) {
      const nodes = project.nodes.filter(n => n.id !== id)
      return nodes.length !== project.nodes.length && commit({ ...project, nodes })
    },
    putChoice(id: string, choice: StoryChoice) {
      const node = dialogue(id)
      return putNode({ ...node, choices: replace(node.choices, choice) })
    },
    removeChoice(id: string, choice: string) {
      const node = dialogue(id)
      const choices = node.choices.filter(c => c.id !== choice)
      return choices.length !== node.choices.length && putNode({ ...node, choices })
    },
    moveChoice(id: string, choice: string, index: number) {
      const node = dialogue(id)
      const choices = node.choices.slice()
      const old = choices.findIndex(c => c.id === choice)
      if (old < 0 || !Number.isInteger(index) || index < 0 || index >= choices.length) {
        throw new RangeError('Invalid choice location')
      }
      const selected = choices.splice(old, 1)[0]!
      choices.splice(index, 0, selected)
      return putNode({ ...node, choices })
    },
  }
}
