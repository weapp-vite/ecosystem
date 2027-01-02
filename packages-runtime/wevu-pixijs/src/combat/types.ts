/** 固定步长 50 毫秒。所有素材时间均为整数步，不依赖渲染帧率。 */
export const combatStepMs = 50

export interface CombatStats {
  readonly maxHp: number
  readonly maxMp: number
  readonly attack: number
  readonly defense: number
  /** 暴击概率，单位为百分点，范围 0–100。 */
  readonly crit: number
  /** 暴击伤害百分比，150 表示 1.5 倍。 */
  readonly critPower: number
  /** 每秒恢复的整数能量。 */
  readonly regen: number
}

/** 同一栏位只能穿一件；属性采用加法，放大系数用技能表达。 */
export interface CombatGear {
  readonly id: string
  readonly name: string
  readonly slot: string
  readonly stats: Readonly<Partial<CombatStats>>
}

/** 同 ID 状态共用持续时间。续层会刷新结束时间，但不推迟已有的周期结算。 */
export interface CombatAura {
  readonly id: string
  readonly name: string
  readonly duration: number
  readonly maxStacks: number
  readonly stats: Readonly<Partial<CombatStats>>
  readonly stun?: boolean
  /** 每层护盾额；打破后不因单纯刷新而补满。 */
  readonly shield?: number
  /** 周期伤害忽略防御但受护盾吸收；末次跳数恰逢到期时先结算。 */
  readonly pulse?: { readonly every: number, readonly kind: 'damage' | 'heal', readonly amount: number }
}

export type CombatEffect
  = | { readonly kind: 'damage' | 'heal', readonly power: number, readonly flat: number }
    | { readonly kind: 'aura', readonly id: string }
    | { readonly kind: 'interrupt' }

export interface CombatSkill {
  readonly id: string
  readonly name: string
  readonly target: 'enemy' | 'enemies' | 'ally' | 'self'
  readonly cost: number
  readonly cooldown: number
  readonly windup: number
  readonly recovery: number
  /** 从施放开始计时。首击等于 windup，后续连击严格递增；效果按声明顺序生效。 */
  readonly hits: readonly { readonly at: number, readonly effects: readonly CombatEffect[] }[]
  /** 仅在前置技能实际命中后可接，窗口含起点、不含终点，可取消前招后摇。 */
  readonly combo?: { readonly from: string, readonly window: number }
}

export interface CombatFighter {
  readonly id: string
  readonly name: string
  readonly team: string
  readonly stats: CombatStats
  readonly skills: readonly string[]
  readonly equipment: readonly string[]
}

export interface CombatProject {
  readonly kind: 'wevu-combat'
  readonly version: 1
  readonly seed: number
  readonly fighters: readonly CombatFighter[]
  readonly skills: readonly CombatSkill[]
  readonly auras: readonly CombatAura[]
  readonly gear: readonly CombatGear[]
}

/** 素材校验与装备、状态结算共享的数值上限和下限。 */
export const combatLimits = {
  maxHp: [1, 1000000],
  maxMp: [0, 1000000],
  attack: [0, 100000],
  defense: [0, 100000],
  regen: [0, 100000],
  crit: [0, 100],
  critPower: [100, 500],
} as const
