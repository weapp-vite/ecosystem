import type { CombatFighter, CombatSkill, CombatStats } from './types'
import { readCombatProject } from './project'
import { calculateDamage, createCombatVitals } from './stats'
import { combatStepMs } from './types'

export type CombatDenial
  = 'finished' | 'unknown' | 'defeated' | 'stunned' | 'casting' | 'recovery' | 'cooldown' | 'combo' | 'energy' | 'target'
export interface CombatEvent {
  readonly serial: number
  readonly tick: number
  readonly kind: 'cast' | 'damage' | 'heal' | 'aura' | 'expire' | 'interrupt' | 'defeat' | 'equip' | 'unequip' | 'finish'
  readonly source: string
  readonly target: string
  /** 技能、状态或装备标识。 */
  readonly cause: string
  readonly amount: number
  readonly absorbed: number
  readonly critical: boolean
}
export interface CombatUnit {
  readonly id: string
  readonly name: string
  readonly team: string
  readonly hp: number
  readonly mp: number
  readonly stats: CombatStats
  readonly shield: number
  readonly stunned: boolean
  readonly auras: ReturnType<typeof createCombatVitals>['auras']
  readonly equipment: ReturnType<typeof createCombatVitals>['equipment']
  readonly casting: string | undefined
  readonly remaining: number
  readonly recovery: number
  /** 最近一段已完整命中的技能。下一段技能的窗口由 comboRemaining 判定。 */
  readonly previous: string | undefined
}
interface Pending {
  readonly skill: CombatSkill
  readonly target: string
  readonly start: number
  cursor: number
}
interface Fighter {
  readonly spec: CombatFighter
  readonly vitals: ReturnType<typeof createCombatVitals>
  readonly ready: Map<string, number>
  cast: Pending | undefined
  recovery: number
  previous: string | undefined
  landed: number
}

/** 固定步长权威模拟。每步先统一处理状态，再按角色配置顺序结算到点的命中。所有时间查询返回剩余步数。 */
export function createBattle(input: unknown) {
  const project = readCombatProject(input)
  const gear = new Map(project.gear.map(g => [g.id, g]))
  const auras = new Map(project.auras.map(a => [a.id, a]))
  const skills = new Map(project.skills.map(s => [s.id, s]))
  const roster = new Map<string, Fighter>()
  const log: CombatEvent[] = []
  let seed = project.seed
  let tick = 0
  let fraction = 0
  let winner: string | undefined
  let serial = 0
  function emit(kind: CombatEvent['kind'], source: string, target: string, cause: string, amount = 0, absorbed = 0, critical = false) {
    if (log.length === 64) {
      log.shift()
    }
    log.push(Object.freeze({ serial: ++serial, tick, kind, source, target, cause, amount, absorbed, critical }))
  }
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
  function fighter(id: string) {
    const item = roster.get(id)
    if (!item) {
      throw new RangeError(`Unknown fighter: ${id}`)
    }
    return item
  }
  function stop(unit: Fighter, source: string) {
    const skill = unit.cast?.skill.id
    unit.previous = undefined
    unit.cast = undefined
    if (skill !== undefined) {
      emit('interrupt', source, unit.spec.id, skill)
    }
  }
  function down(unit: Fighter, source: string, cause: string) {
    stop(unit, source)
    unit.recovery = 0
    emit('defeat', source, unit.spec.id, cause)
  }
  function finish() {
    let team: string | undefined
    for (const unit of roster.values()) {
      if (!unit.vitals.hp) {
        continue
      }
      if (team !== undefined && team !== unit.spec.team) {
        return
      }
      team = unit.spec.team
    }
    winner = team ?? ''
    for (const unit of roster.values()) {
      unit.cast = undefined
      unit.previous = undefined
      unit.recovery = 0
    }
    emit('finish', '', '', winner)
  }
  function hit(source: Fighter, target: Fighter, skill: CombatSkill, cursor: number) {
    const self = source.spec.id
    const victim = target.spec.id
    const meter = target.vitals
    for (const effect of skill.hits[cursor]!.effects) {
      if (!meter.hp) {
        break
      }
      switch (effect.kind) {
        case 'damage': {
          const { amount, critical } = calculateDamage(source.vitals.stats, meter.stats, effect.power, effect.flat, random())
          const receipt = meter.damage(amount)
          emit('damage', self, victim, skill.id, receipt.applied, receipt.absorbed, critical)
          if (!meter.hp) {
            down(target, self, skill.id)
          }
          break
        }
        case 'heal': {
          const value = Math.floor((source.vitals.stats.attack * effect.power) / 100 + effect.flat)
          emit('heal', self, victim, skill.id, meter.heal(value))
          break
        }
        case 'interrupt':
          stop(target, self)
          break
        case 'aura': {
          const aura = auras.get(effect.id)!
          meter.apply(aura, self)
          emit('aura', self, victim, effect.id)
          if (meter.stunned) {
            stop(target, self)
          }
          break
        }
      }
    }
  }
  function resolve(unit: Fighter) {
    const cast = unit.cast
    if (!cast) {
      return
    }
    const { skill, cursor, start } = cast
    if (tick - start < skill.hits[cursor]!.at) {
      return
    }
    let landed = false
    if (skill.target === 'enemies') {
      for (const enemy of roster.values()) {
        if (enemy.spec.team !== unit.spec.team && enemy.vitals.hp) {
          hit(unit, enemy, skill, cursor)
          landed = true
        }
      }
    }
    else {
      const victim = fighter(cast.target)
      if (victim.vitals.hp) {
        hit(unit, victim, skill, cursor)
        landed = true
      }
    }
    if (unit.cast !== cast) {
      return
    }
    cast.cursor++
    if (!landed || cast.cursor === skill.hits.length) {
      unit.cast = undefined
      unit.recovery = tick + skill.recovery
      unit.previous = landed ? skill.id : undefined
      unit.landed = tick
    }
  }
  function comboRemaining(id: string, skillId: string) {
    const unit = fighter(id)
    const link = skills.get(skillId)?.combo
    return link && unit.previous === link.from && unit.spec.skills.includes(skillId)
      ? Math.max(0, unit.landed + link.window - tick)
      : 0
  }
  function cooldown(id: string, skillId: string) {
    return Math.max(0, (fighter(id).ready.get(skillId) ?? 0) - tick)
  }
  function check(id: string, skillId: string, target?: string): CombatDenial | undefined {
    if (winner !== undefined) {
      return 'finished'
    }
    const unit = roster.get(id)
    const skill = skills.get(skillId)
    if (!unit || !skill || !unit.spec.skills.includes(skillId)) {
      return 'unknown'
    }
    if (!unit.vitals.hp) {
      return 'defeated'
    }
    if (unit.vitals.stunned) {
      return 'stunned'
    }
    if (unit.cast) {
      return 'casting'
    }
    if (skill.combo) {
      if (!comboRemaining(id, skillId)) {
        return 'combo'
      }
    }
    else if (unit.recovery > tick) {
      return 'recovery'
    }
    if (cooldown(id, skillId)) {
      return 'cooldown'
    }
    if (unit.vitals.mp < skill.cost) {
      return 'energy'
    }
    if (skill.target === 'ally' || skill.target === 'enemy') {
      const t = roster.get(target ?? '')
      if (!t?.vitals.hp || (t.spec.team === unit.spec.team) !== (skill.target === 'ally')) {
        return 'target'
      }
    }
  }
  function cast(id: string, skillId: string, target?: string) {
    if (check(id, skillId, target)) {
      return false
    }
    const unit = fighter(id)
    const skill = skills.get(skillId)!
    const actual = skill.target === 'self' ? id : skill.target === 'enemies' ? '' : target!
    unit.vitals.spend(skill.cost)
    unit.previous = undefined
    unit.recovery = 0
    unit.ready.set(skill.id, tick + skill.cooldown)
    unit.cast = { skill, target: actual, start: tick, cursor: 0 }
    emit('cast', id, actual, skill.id, skill.cost)
    resolve(unit)
    finish()
    return true
  }
  function step() {
    if (winner !== undefined) {
      return
    }
    tick++
    for (const unit of roster.values()) {
      if (!unit.vitals.hp) {
        continue
      }
      unit.vitals.step((cause, source, kind, amount, absorbed) => {
        emit(kind, source, unit.spec.id, cause, amount, absorbed)
        if (kind === 'damage' && !unit.vitals.hp) {
          down(unit, source, cause)
        }
      })
    }
    finish()
    if (winner !== undefined) {
      return
    }
    for (const unit of roster.values()) {
      if (unit.cast) {
        resolve(unit)
        finish()
        if (winner !== undefined) {
          break
        }
      }
    }
  }
  function reset() {
    roster.clear()
    log.length = 0
    seed = project.seed
    serial = tick = fraction = 0
    winner = undefined
    for (const spec of project.fighters) {
      roster.set(spec.id, {
        spec,
        vitals: createCombatVitals(
          spec.stats,
          spec.equipment.map(id => gear.get(id)!),
        ),
        ready: new Map(),
        cast: undefined,
        recovery: 0,
        previous: undefined,
        landed: 0,
      })
    }
  }
  function mayEquip(unit: Fighter) {
    return winner === undefined && unit.vitals.hp > 0 && !unit.vitals.stunned && !unit.cast && unit.recovery <= tick
  }
  reset()
  return {
    project,
    get tick() {
      return tick
    },
    /** undefined 表示对局进行中，空字符串表示同时阵亡。 */
    get winner() {
      return winner
    },
    get events(): readonly CombatEvent[] {
      return log.slice()
    },
    get serial() {
      return serial
    },
    unit(id: string): CombatUnit {
      const u = fighter(id)
      const { vitals: v, spec, cast } = u
      return {
        id,
        name: spec.name,
        team: spec.team,
        hp: v.hp,
        mp: v.mp,
        stats: v.stats,
        shield: v.shield,
        stunned: v.stunned,
        auras: v.auras,
        equipment: v.equipment,
        casting: cast?.skill.id,
        remaining: cast ? cast.start + cast.skill.hits[cast.cursor]!.at - tick : 0,
        recovery: Math.max(0, u.recovery - tick),
        previous: u.previous,
      }
    },
    equip(id: string, itemId: string) {
      const u = fighter(id)
      const item = gear.get(itemId)
      if (!item || !mayEquip(u) || !u.vitals.equip(item)) {
        return false
      }
      u.previous = undefined
      emit('equip', id, id, itemId)
      return true
    },
    unequip(id: string, slot: string) {
      const u = fighter(id)
      if (!mayEquip(u) || !u.vitals.unequip(slot)) {
        return false
      }
      u.previous = undefined
      emit('unequip', id, id, slot)
      return true
    },
    check,
    cast,
    cooldown,
    comboRemaining,
    step,
    reset,
    /** 每次最多推进一分钟；未满一步的时间留给下次。 */
    advance(ms: number) {
      if (!Number.isFinite(ms) || ms < 0 || ms > 60000) {
        throw new RangeError('Invalid combat interval')
      }
      if (winner !== undefined) {
        return
      }
      fraction += ms
      while (fraction >= combatStepMs) {
        fraction -= combatStepMs
        step()
        if (winner !== undefined) {
          break
        }
      }
    },
  }
}
export type Battle = ReturnType<typeof createBattle>
