import type { ItemStack, LootTable } from './types'

export interface LootReward {
  readonly table: string
  readonly receipt: string
  readonly gold: number
  readonly xp: number
  readonly items: readonly ItemStack[]
}

/** 每次从已提交的种子副本抽取；背包满或重复结算不消耗随机序列。 */
export function drawLoot(table: LootTable, receipt: string, seed: number) {
  function below(limit: number) {
    // 32 位整数拒绝采样，避免权重与取模偏差。这里只用于本地游戏掉落。
    const end = 4294967296 - (4294967296 % limit)
    let value: number
    do {
      seed = (seed + 0x9E3779B9) >>> 0
      value = seed
      value = Math.imul(value ^ (value >>> 16), 0x21F0AAAD)
      value = Math.imul(value ^ (value >>> 15), 0x735A2D97)
      value = (value ^ (value >>> 15)) >>> 0
    } while (value >= end)
    return value % limit
  }
  const counts = new Map<string, number>()
  for (const g of table.guaranteed) {
    counts.set(g.item, g.count)
  }
  if (table.rolls) {
    const total = table.pool.reduce((sum, item) => sum + item.weight, 0)
    for (let i = 0; i < table.rolls; i++) {
      let selected = below(total)
      for (const row of table.pool) {
        selected -= row.weight
        if (selected < 0) {
          const amount = row.min + below(row.max - row.min + 1)
          counts.set(row.item, (counts.get(row.item) ?? 0) + amount)
          break
        }
      }
    }
  }
  const items = Object.freeze(Array.from(counts, ([item, count]) => Object.freeze({ item, count })))
  return { reward: Object.freeze({ table: table.id, receipt, gold: table.gold, xp: table.xp, items }), seed }
}
