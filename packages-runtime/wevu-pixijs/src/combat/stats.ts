import type { CombatAura, CombatGear, CombatStats } from './types'
import { combatLimits, combatStepMs } from './types'

/** 倍率和固定伤害一并参与减伤、暴击；保留整数分子，最后只向下取整一次。 */
export function calculateDamage(attacker: CombatStats, defender: CombatStats, power: number, flat: number, roll: number) {
  const numerator = attacker.attack * power + flat * 100
  const critical = numerator > 0 && roll < attacker.crit / 100
  const multiplier = critical ? attacker.critPower : 100
  const amount = Math.floor(numerator * multiplier / ((100 + defender.defense) * 100))
  return { amount: numerator === 0 ? 0 : Math.max(1, amount), critical }
}

interface ActiveAura {
  aura: CombatAura
  source: string
  stacks: number
  shield: number
  start: number
  end: number
}

interface AuraView {
  readonly id: string
  readonly name: string
  readonly source: string
  readonly stacks: number
  readonly remaining: number
  readonly shield: number
}

type PulseHandler = (id: string, source: string, kind: 'damage' | 'heal' | 'expire', amount: number, absorbed: number) => void

function auraView({ aura, source, stacks, shield, end }: ActiveAura, tick: number) {
  return Object.freeze({ id: aura.id, name: aura.name, source, stacks, remaining: end - tick, shield })
}

function capped(stats: CombatStats): CombatStats {
  const result = { ...stats }
  let key: keyof CombatStats
  for (key in combatLimits) {
    const [min, max] = combatLimits[key]
    result[key] = Math.max(min, Math.min(max, stats[key]))
  }
  return Object.freeze(result)
}

/** 每名角色独立计时。仅初始穿戴时补满资源，之后改变上限只会截断超出部分。 */
export function createCombatVitals(base: CombatStats, initial: readonly CombatGear[]) {
  const totals = { ...base }
  const active = new Map<string, ActiveAura>()
  const slots = new Map<string, CombatGear>()
  let equipment: readonly CombatGear[] | undefined
  let auras: readonly AuraView[] | undefined
  let tick = 0
  let shield = 0
  let stuns = 0
  let modified = false

  // 保留未截断的加法总值，卸装或到期时才能精确撤销溢出的修正。
  function modify(delta: Partial<CombatStats>, factor: number) {
    let key: keyof CombatStats
    for (key in delta) {
      totals[key] += delta[key]! * factor
      modified = true
    }
  }

  for (const item of initial) {
    slots.set(item.slot, item)
    modify(item.stats, 1)
  }
  let stats = capped(totals)
  modified = false
  let hp = stats.maxHp
  let mp = stats.maxMp

  function refresh() {
    if (!modified) {
      return
    }
    modified = false
    stats = capped(totals)
    hp = Math.min(hp, stats.maxHp)
    mp = Math.min(mp, stats.maxMp)
  }

  function changeSlot(slot: string, item?: CombatGear) {
    const previous = slots.get(slot)
    if (previous?.id === item?.id || (!previous && slots.size >= 8)) {
      return false
    }
    if (previous) {
      modify(previous.stats, -1)
    }
    if (item) {
      slots.set(slot, item)
      modify(item.stats, 1)
    }
    else {
      slots.delete(slot)
    }
    equipment = undefined
    refresh()
    return true
  }

  function damage(amount: number) {
    const absorbed = Math.min(amount, shield)
    if (absorbed > 0) {
      let left = absorbed
      for (const state of active.values()) {
        const used = Math.min(state.shield, left)
        state.shield -= used
        left -= used
        if (!left) {
          break
        }
      }
      shield -= absorbed
      auras = undefined
    }
    const applied = Math.min(hp, amount - absorbed)
    hp -= applied
    return { applied, absorbed }
  }

  function heal(amount: number) {
    const applied = hp === 0 ? 0 : Math.min(amount, stats.maxHp - hp)
    hp += applied
    return applied
  }

  function apply(aura: CombatAura, source: string) {
    if (!hp) {
      return
    }
    let state = active.get(aura.id)
    if (!state) {
      state = { aura, source, stacks: 0, shield: 0, start: tick, end: tick + aura.duration }
      active.set(aura.id, state)
      if (aura.stun) {
        stuns++
      }
    }
    else {
      state.source = source
      state.end = tick + aura.duration
    }
    auras = undefined
    if (state.stacks < aura.maxStacks) {
      state.stacks++
      state.shield += aura.shield ?? 0
      shield += aura.shield ?? 0
      modify(aura.stats, 1)
      refresh()
    }
  }

  /** 按首次施加顺序结算周期，存活者按秒回能，最后同时撤销到期状态。 */
  function step(onPulse: PulseHandler) {
    if (!hp) {
      return
    }
    tick++
    let expired: ActiveAura[] | undefined
    if (active.size) {
      auras = undefined
      for (const state of active.values()) {
        const { aura, source, stacks } = state
        const pulse = aura.pulse
        if (pulse && (tick - state.start) % pulse.every === 0) {
          const amount = pulse.amount * stacks
          if (pulse.kind === 'damage') {
            const result = damage(amount)
            onPulse(aura.id, source, 'damage', result.applied, result.absorbed)
            if (!hp) {
              return
            }
          }
          else {
            onPulse(aura.id, source, 'heal', heal(amount), 0)
          }
        }
        if (state.end === tick) {
          expired ??= []
          expired.push(state)
        }
      }
    }
    if (tick % (1000 / combatStepMs) === 0) {
      mp = Math.min(stats.maxMp, mp + stats.regen)
    }
    if (expired) {
      for (const { aura, stacks, shield: remaining } of expired) {
        active.delete(aura.id)
        shield -= remaining
        if (aura.stun) {
          stuns--
        }
        modify(aura.stats, -stacks)
      }
      auras = undefined
      refresh()
      for (const { aura, source } of expired) {
        onPulse(aura.id, source, 'expire', 0, 0)
      }
    }
  }

  return {
    get hp() { return hp },
    get mp() { return mp },
    get stats() { return stats },
    get stunned() { return stuns > 0 },
    get shield() { return shield },
    get equipment() { return equipment ??= Object.freeze(Array.from(slots.values())) },
    get auras() { return auras ??= Object.freeze(Array.from(active.values(), state => auraView(state, tick))) },
    damage,
    heal,
    spend(cost: number) {
      if (!hp || cost > mp) {
        return false
      }
      mp -= cost
      return true
    },
    equip(item: CombatGear) { return changeSlot(item.slot, item) },
    unequip(slot: string) { return changeSlot(slot) },
    apply,
    step,
  }
}
