import type { LootReward } from './loot'
import type { ProgressionProject, StatBonus, TradeFailure } from './types'
import { createLedger } from './ledger'
import { drawLoot } from './loot'
import { progressionId, readProgressionProject } from './project'

export type ProgressionFailure = TradeFailure | 'level' | 'requires' | 'points' | 'maximum' | 'duplicate' | 'limit'
export type ProgressionResult = { readonly ok: true } | { readonly ok: false, readonly reason: ProgressionFailure }

type Action
  = | readonly ['buy' | 'sell' | 'craft', string, number]
    | readonly ['enhance' | 'learn', string]
    | readonly ['refund']
    | readonly ['award', string, string]
const limit = 4096
function initial(project: ProgressionProject) {
  return {
    ledger: createLedger(project.items, project.initial),
    level: 1,
    xp: 0,
    seed: project.seed,
    points: project.levels[0]!.points,
    spent: 0,
    learned: new Map<string, number>(),
    upgrades: new Map<string, number>(),
    claimed: new Set<string>(),
    history: [] as Action[],
    last: undefined as LootReward | undefined,
    bonus: undefined as StatBonus | undefined,
  }
}
function sumModifiers(rows: readonly { readonly bonus: StatBonus }[], n: number, out: Partial<Record<keyof StatBonus, number>>) {
  for (let i = 0; i < n; i++) {
    const modifiers = rows[i]!.bonus
    for (const key of Object.keys(modifiers) as (keyof StatBonus)[]) {
      out[key] = (out[key] ?? 0) + modifiers[key]!
    }
  }
}
/** 一个角色一份状态，所有操作先校验后提交。只保存成功指令，读档时重新核算经验、奖励与余额。 */
export function createProgression(raw: unknown) {
  const project = readProgressionProject(raw)
  const canonical = JSON.stringify(project)
  const talents = new Map(project.talents.map(t => [t.id, t]))
  const gear = new Map(project.enhancements.map(e => [e.gear, e]))
  const recipes = new Map(project.recipes.map(r => [r.id, r]))
  const loot = new Map(project.loot.map(t => [t.id, t]))
  const cap = project.levels[project.levels.length - 1]!.xp
  let state = initial(project)
  function eligible(s: typeof state, id: string): ProgressionFailure | undefined {
    const talent = talents.get(id)
    if (!talent) {
      return 'unavailable'
    }
    const rank = talent.ranks[s.learned.get(id) ?? 0]
    if (!rank) {
      return 'maximum'
    }
    if (talent.level > s.level) {
      return 'level'
    }
    if (talent.requires.some(r => (s.learned.get(r.id) ?? 0) < r.rank)) {
      return 'requires'
    }
    if (rank.cost > s.points) {
      return 'points'
    }
  }
  function apply(s: typeof state, command: Action): ProgressionFailure | undefined {
    if (s.history.length >= limit) {
      return 'limit'
    }
    const tag = command[0]
    switch (tag) {
      case 'learn': {
        if (command.length !== 2) {
          return 'unavailable'
        }
        const id = command[1]
        const denied = eligible(s, id)
        if (denied) {
          return denied
        }
        const rank = s.learned.get(id) ?? 0
        const cost = talents.get(id)!.ranks[rank]!.cost
        s.learned.set(id, rank + 1)
        s.points -= cost
        s.spent += cost
        s.bonus = undefined
        break
      }
      case 'refund': {
        if (command.length !== 1 || !s.spent) {
          return 'unavailable'
        }
        s.points += s.spent
        s.spent = 0
        s.learned.clear()
        s.bonus = undefined
        break
      }
      case 'enhance': {
        const item = gear.get(command[1])
        if (command.length !== 2 || !item) {
          return 'unavailable'
        }
        const index = s.upgrades.get(item.gear) ?? 0
        const next = item.ranks[index]
        if (!next) {
          return 'maximum'
        }
        if (next.level > s.level) {
          return 'level'
        }
        const failure = s.ledger.spend(next.cost)
        if (failure) {
          return failure
        }
        s.upgrades.set(item.gear, index + 1)
        break
      }
      case 'award': {
        const table = loot.get(command[1])
        if (command.length !== 3 || !table) {
          return 'unavailable'
        }
        const receipt = progressionId(command[2])
        if (s.claimed.has(receipt)) {
          return 'duplicate'
        }
        const roll = drawLoot(table, receipt, s.seed)
        const failure = s.ledger.deposit(roll.reward)
        if (failure) {
          return failure
        }
        const earned = Math.min(cap - s.xp, table.xp)
        s.last = earned === table.xp ? roll.reward : Object.freeze({ ...roll.reward, xp: earned })
        s.seed = roll.seed
        s.claimed.add(receipt)
        s.xp += earned
        while (s.level < project.levels.length && s.xp >= project.levels[s.level]!.xp) {
          s.points += project.levels[s.level]!.points
          s.level++
          s.bonus = undefined
        }
        break
      }
      case 'buy':
      case 'sell':
      case 'craft': {
        if (command.length !== 3) {
          return 'unavailable'
        }
        const [, id, count] = command
        let failure: TradeFailure | undefined
        if (tag === 'craft') {
          const recipe = recipes.get(id)
          if (!recipe) {
            return 'unavailable'
          }
          if (recipe.level > s.level) {
            return 'level'
          }
          failure = s.ledger.craft(recipe, count)
        }
        else {
          failure = s.ledger[tag](id, count)
        }
        if (failure) {
          return failure
        }
        break
      }
      default:
        return 'unavailable'
    }
    s.history.push(command)
  }
  function run(command: Action): ProgressionResult {
    const reason = apply(state, command)
    return reason ? { ok: false, reason } : { ok: true }
  }
  function restore(text: string) {
    if (typeof text !== 'string' || text.length > 1048576) {
      throw new RangeError('Invalid progression save length')
    }
    const parsed = JSON.parse(text)
    if (
      parsed?.kind !== 'wevu-progress-save'
      || parsed.version !== 1
      || JSON.stringify(parsed.project) !== canonical
      || !Array.isArray(parsed.history)
      || parsed.history.length > limit
    ) {
      throw new TypeError('Incompatible progression save')
    }
    const candidate = initial(project)
    for (const action of parsed.history) {
      if (!Array.isArray(action) || apply(candidate, action as unknown as Action)) {
        throw new TypeError('Invalid progression history')
      }
    }
    state = candidate
  }
  return {
    project,
    get level() {
      return state.level
    },
    get xp() {
      return state.xp
    },
    get nextXp() {
      return project.levels[state.level]?.xp
    },
    get points() {
      return state.points
    },
    get gold() {
      return state.ledger.gold
    },
    get inventory() {
      return state.ledger.inventory
    },
    /** 当前存档还可记录的成功操作数。 */
    get remainingActions() {
      return limit - state.history.length
    },
    get wins() {
      return state.claimed.size
    },
    get lastReward() {
      return state.last
    },
    get bonus(): StatBonus {
      if (!state.bonus) {
        const out: Partial<Record<keyof StatBonus, number>> = {}
        sumModifiers(project.levels, state.level, out)
        for (const [id, rank] of state.learned) {
          sumModifiers(talents.get(id)!.ranks, rank, out)
        }
        state.bonus = Object.freeze(out)
      }
      return state.bonus
    },
    gearBonus(id: string): StatBonus {
      const out: Partial<Record<keyof StatBonus, number>> = {}
      const item = gear.get(id)
      if (item) {
        sumModifiers(item.ranks, state.upgrades.get(id) ?? 0, out)
      }
      return Object.freeze(out)
    },
    rank: (id: string) => state.learned.get(id) ?? 0,
    gearRank: (id: string) => state.upgrades.get(id) ?? 0,
    amount: (id: string) => state.ledger.amount(id),
    stock: (id: string) => state.ledger.stock(id),
    claimed: (receipt: string) => state.claimed.has(receipt),
    canLearn: (id: string) => eligible(state, id),
    award: (table: string, receipt: string) => run(['award', table, receipt]),
    learn: (id: string) => run(['learn', id]),
    refund: () => run(['refund']),
    buy: (item: string, count = 1) => run(['buy', item, count]),
    sell: (item: string, count = 1) => run(['sell', item, count]),
    craft: (recipe: string, count = 1) => run(['craft', recipe, count]),
    enhance: (id: string) => run(['enhance', id]),
    save: () => JSON.stringify({ kind: 'wevu-progress-save', version: 1, project, history: state.history }),
    restore,
  }
}
export type Progression = ReturnType<typeof createProgression>
