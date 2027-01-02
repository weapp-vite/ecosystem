import type { QuestDefinition, QuestStatus } from './quests'
import type { StoryShot } from './shot'
import { readQuests, storyId } from './quests'
import { readStoryShot } from './shot'

/** 多个条件同时满足才可选择；条件中不能嵌入执行代码。 */
export type StoryCondition
  = | { readonly kind: 'flag', readonly id: string, readonly value: boolean }
    | { readonly kind: 'item', readonly id: string, readonly count: number }
    | { readonly kind: 'quest', readonly id: string, readonly status: QuestStatus }
export interface StoryChoice {
  readonly id: string
  readonly label: string
  readonly to: string
  readonly when: readonly StoryCondition[]
  readonly flag?: { readonly id: string, readonly value: boolean }
  readonly quest?: { readonly id: string, readonly action: 'accept' | 'claim' }
}
interface StoryBase {
  readonly id: string
  readonly backdrop: string
}
export type StoryNode = StoryBase
  & (
    | { readonly kind: 'talk', readonly speaker: string, readonly text: string, readonly choices: readonly StoryChoice[] }
    | { readonly kind: 'cutscene', readonly shot: StoryShot, readonly next: string }
    | { readonly kind: 'end', readonly title: string, readonly text: string }
  )
export interface StoryProject {
  readonly kind: 'wevu-story'
  readonly version: 1
  readonly id: string
  readonly title: string
  readonly start: string
  readonly quests: readonly QuestDefinition[]
  readonly nodes: readonly StoryNode[]
}
const valid = new WeakSet<StoryProject>()
function text(value: string, limit: number) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit) {
    throw new TypeError(`Expected 1–${limit} characters`)
  }
  return value.trim()
}
function flag(input: { id: string, value: boolean }) {
  if (typeof input.value !== 'boolean') {
    throw new TypeError('Expected flag value')
  }
  return Object.freeze({ id: storyId(input.id), value: input.value })
}
function list<T>(value: readonly T[], min: number, max: number) {
  if (!Array.isArray(value) || value.length < min || value.length > max) {
    throw new RangeError(`Expected ${min}–${max} entries`)
  }
  return value
}
/** 读取版本化剧情图；对话可回环，自动演出链必须到达对话或结局。 */
export function readStoryProject(input: unknown): StoryProject {
  if (typeof input === 'string' && input.length > 262144) {
    throw new RangeError('Story data too large')
  }
  const source: StoryProject = typeof input === 'string' ? JSON.parse(input) : (input as StoryProject)
  if (valid.has(source)) {
    return source
  }
  if (source?.kind !== 'wevu-story' || source.version !== 1) {
    throw new TypeError('Invalid story project')
  }
  const quests = readQuests(source.quests)
  const names = new Set(quests.map(q => q.id))
  const items = new Set(quests.flatMap(q => q.rewards.map(r => r.item)))
  const ids = new Set<string>()
  for (const n of list(source.nodes, 1, 96)) {
    const id = storyId(n?.id)
    if (ids.has(id)) {
      throw new TypeError(`Duplicate story node: ${id}`)
    }
    ids.add(id)
  }
  function ref(id: string, collection = ids) {
    if (!collection.has(id)) {
      throw new TypeError('Unknown story reference')
    }
    return id
  }
  function condition(c: StoryCondition): StoryCondition {
    const kind = c.kind
    if (kind === 'flag') {
      return Object.freeze({ kind, ...flag(c) })
    }
    if (kind === 'quest' && ['locked', 'available', 'active', 'ready', 'claimed'].includes(c.status)) {
      return Object.freeze({ kind, id: ref(c.id, names), status: c.status })
    }
    if (kind === 'item' && Number.isSafeInteger(c.count) && c.count > 0) {
      return Object.freeze({ kind, id: ref(c.id, items), count: c.count })
    }
    throw new TypeError('Invalid story condition')
  }
  const nodes = Array.from(source.nodes, (node): StoryNode => {
    const { id, kind } = node
    const backdrop = storyId(node.backdrop)
    if (kind === 'end') {
      return Object.freeze({ id, kind, backdrop, title: text(node.title, 48), text: text(node.text, 360) })
    }
    if (kind === 'cutscene') {
      return Object.freeze({ id, kind, backdrop, shot: readStoryShot(node.shot), next: ref(node.next) })
    }
    if (kind !== 'talk') {
      throw new TypeError('Invalid story node')
    }
    const used = new Set<string>()
    const choices = Array.from(list(node.choices, 1, 8), (choice) => {
      const key = storyId(choice.id)
      if (used.has(key)) {
        throw new TypeError('Duplicate dialogue option')
      }
      used.add(key)
      const q = choice.quest
      if (q !== undefined && q?.action !== 'accept' && q?.action !== 'claim') {
        throw new TypeError('Unknown quest action')
      }
      return Object.freeze({
        id: key,
        label: text(choice.label, 48),
        to: ref(choice.to),
        when: Object.freeze(Array.from(list(choice.when, 0, 8), condition)),
        ...(choice.flag === undefined ? {} : { flag: flag(choice.flag) }),
        ...(q ? { quest: Object.freeze({ id: ref(q.id, names), action: q.action }) } : {}),
      })
    })
    return Object.freeze({
      id,
      kind,
      backdrop,
      speaker: text(node.speaker, 32),
      text: text(node.text, 360),
      choices: Object.freeze(choices),
    })
  })
  const next = new Map<string, string>()
  for (const n of nodes) {
    if (n.kind === 'cutscene') {
      next.set(n.id, n.next)
    }
  }
  for (let node of next.keys()) {
    for (let depth = 0; next.has(node); depth++) {
      if (depth >= next.size) {
        throw new TypeError('Cyclic cutscene chain')
      }
      node = next.get(node)!
    }
  }
  const project = Object.freeze({
    kind: 'wevu-story',
    version: 1,
    id: storyId(source.id),
    title: text(source.title, 48),
    start: ref(source.start),
    quests,
    nodes: Object.freeze(nodes),
  } as const)
  if (JSON.stringify(project).length > 262144) {
    throw new RangeError('Story data too large')
  }
  valid.add(project)
  return project
}
