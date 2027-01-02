import type { CombatGear, CombatStats } from '../combat/types'
import type { Progression } from './profile'
import { combatLimits } from '../combat/types'

/** 从角色模板计算下一场的基础属性。使用原始模板，不把上一场已经应用的数值再次累加。 */
export function progressionStats(profile: Progression, base: CombatStats): CombatStats {
  const values = { ...base }
  const bonus = profile.bonus
  for (const key of Object.keys(bonus) as (keyof CombatStats)[]) {
    const [lo, hi] = combatLimits[key]
    values[key] = Math.min(hi, Math.max(lo, base[key] + bonus[key]!))
  }
  return Object.freeze(values)
}

/** 强化只写入装备副本，穿脱由 combat 结算。不同角色应使用各自的装备实例 ID。 */
export function progressionGear(profile: Progression, base: CombatGear): CombatGear {
  if (!profile.gearRank(base.id)) {
    return base
  }
  const bonus = profile.gearBonus(base.id)
  const stats = { ...base.stats }
  for (const key of Object.keys(bonus) as (keyof CombatStats)[]) {
    stats[key] = Math.max(-100000, Math.min(100000, (base.stats[key] ?? 0) + bonus[key]!))
  }
  return Object.freeze({ ...base, stats: Object.freeze(stats) })
}
