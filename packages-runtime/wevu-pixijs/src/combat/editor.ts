import type { CombatAura, CombatEffect, CombatProject, CombatSkill } from './types'
import { readCombatProject } from './project'

/** 技能草稿独立于战斗实例；每次提交都会重新校验连招关系和所有命中时刻。 */
export function createCombatEditor(raw: unknown, validate?: (p: CombatProject) => void) {
  let project = readCombatProject(raw)
  validate?.(project)
  const past: CombatProject[] = []
  const future: CombatProject[] = []
  function commit(value: unknown) {
    const next = readCombatProject(value)
    if (next === project) {
      return false
    }
    validate?.(next)
    if (past.length >= 32) {
      past.shift()
    }
    past.push(project)
    future.length = 0
    project = next
    return true
  }
  function swap(from: CombatProject[], to: CombatProject[]) {
    const next = from.pop()
    if (!next) {
      return false
    }
    to.push(project)
    project = next
    return true
  }
  function skill(id: string) {
    const s = project.skills.find(v => v.id === id)
    if (!s) {
      throw new Error('Unknown combat skill')
    }
    return s
  }
  function put(s: CombatSkill) {
    return commit({ ...project, skills: project.skills.map(v => (v.id === s.id ? s : v)) })
  }
  function retime(id: string, windup: number) {
    const s = skill(id)
    return put({ ...s, windup, hits: s.hits.map(h => ({ ...h, at: h.at + windup - s.windup })) })
  }
  function hit(id: string, index: number, at: number, effects: readonly CombatEffect[]) {
    const s = skill(id)
    const hits = s.hits.slice()
    if (!Number.isInteger(index) || index < 0 || index > hits.length) {
      throw new RangeError('Invalid hit index')
    }
    hits[index] = { at, effects }
    return put({ ...s, hits, windup: hits[0]!.at })
  }
  return {
    get project() {
      return project
    },
    get canUndo() {
      return !!past.length
    },
    get canRedo() {
      return !!future.length
    },
    importProject: commit,
    exportProject: () => JSON.stringify(project),
    undo: () => swap(past, future),
    redo: () => swap(future, past),
    retime,
    hit,
    change(id: string, patch: Partial<Omit<CombatSkill, 'id' | 'hits' | 'windup'>>) {
      const s = skill(id)
      return put({ ...s, ...patch, id, hits: s.hits, windup: s.windup })
    },
    removeHit(id: string, index: number) {
      const s = skill(id)
      if (!Number.isInteger(index) || index < 0 || index >= s.hits.length || s.hits.length === 1) {
        throw new RangeError('A skill needs a hit')
      }
      const hits = s.hits.filter((_, i) => i !== index)
      return put({ ...s, hits, windup: hits[0]!.at })
    },
    aura(id: string, patch: Partial<Omit<CombatAura, 'id'>>) {
      if (!project.auras.some(a => a.id === id)) {
        throw new RangeError('Unknown combat aura')
      }
      return commit({ ...project, auras: project.auras.map(a => (a.id === id ? { ...a, ...patch, id } : a)) })
    },
  }
}
