import type { CombatStats } from '../combat/types'

/** 整数增量；基础属性和天赋加到角色，装备强化仅加到对应装备。 */
export type StatBonus = Readonly<Partial<CombatStats>>
export interface ItemStack {
  readonly item: string
  readonly count: number
}
export interface Cost {
  readonly gold: number
  readonly items: readonly ItemStack[]
}
export interface LevelStep {
  /** 累计经验门槛，首级为零。 */
  readonly xp: number
  /** 到达该等级时新增的点数与属性。 */
  readonly points: number
  readonly bonus: StatBonus
}
export interface Talent {
  readonly id: string
  readonly name: string
  readonly level: number
  readonly requires: readonly { readonly id: string, readonly rank: number }[]
  readonly ranks: readonly { readonly cost: number, readonly bonus: StatBonus }[]
}
export interface ItemDefinition {
  readonly id: string
  readonly name: string
  /** 单种物品最大持有量。 */
  readonly capacity: number
  /** 整数单价；不提供对应字段时禁止该方向交易。 */
  readonly buy?: number
  readonly sell?: number
  /** 初始库存，省略表示不限量；出售给有限商店会补货。 */
  readonly stock?: number
}
export interface Recipe {
  readonly id: string
  readonly name: string
  readonly level: number
  readonly cost: Cost
  readonly output: ItemStack
}
export interface Enhancement {
  /** 对应角色已拥有的 CombatGear.id。 */
  readonly gear: string
  readonly name: string
  readonly ranks: readonly { readonly level: number, readonly cost: Cost, readonly bonus: StatBonus }[]
}
export interface LootTable {
  readonly id: string
  readonly name: string
  readonly xp: number
  readonly gold: number
  readonly guaranteed: readonly ItemStack[]
  /** 权重抽样有放回；每次抽取数量为 [min, max] 闭区间。 */
  readonly rolls: number
  readonly pool: readonly { readonly item: string, readonly weight: number, readonly min: number, readonly max: number }[]
}
export interface ProgressionProject {
  readonly kind: 'wevu-progression'
  readonly version: 1
  readonly id: string
  readonly seed: number
  readonly initial: Cost
  readonly levels: readonly LevelStep[]
  readonly talents: readonly Talent[]
  readonly items: readonly ItemDefinition[]
  readonly recipes: readonly Recipe[]
  readonly enhancements: readonly Enhancement[]
  readonly loot: readonly LootTable[]
}
export type TradeFailure = 'gold' | 'items' | 'capacity' | 'stock' | 'unavailable' | 'overflow'
