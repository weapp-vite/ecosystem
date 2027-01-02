import type { Cost, ItemDefinition, ItemStack, Recipe, TradeFailure } from './types'

interface Account {
  readonly definition: ItemDefinition
  amount: number
  stock: number | undefined
}

function validCount(count: number) {
  return Number.isSafeInteger(count) && count >= 1 && count <= 999
}

/** 从已校验的配置建立独立账本。所有操作先核对整笔交易，再一次性记账。 */
export function createLedger(items: readonly ItemDefinition[], initial: Cost) {
  const accounts = new Map<string, Account>()
  for (const definition of items) {
    accounts.set(definition.id, { definition, amount: 0, stock: definition.stock })
  }
  for (const { item, count } of initial.items) {
    accounts.get(item)!.amount = count
  }
  let gold = initial.gold
  let inventory: readonly ItemStack[] | undefined

  function trade(item: string, count: number, direction: 'buy' | 'sell'): TradeFailure | undefined {
    const account = accounts.get(item)
    const price = account?.definition[direction]
    if (!account || price === undefined || !validCount(count)) {
      return 'unavailable'
    }
    const change = direction === 'buy' ? count : -count
    const amount = account.amount + change
    const stock = account.stock === undefined ? undefined : account.stock - change
    const balance = gold - price * change
    if (stock !== undefined && stock < 0) {
      return 'stock'
    }
    if (balance < 0) {
      return 'gold'
    }
    if (amount < 0) {
      return 'items'
    }
    if (amount > account.definition.capacity) {
      return 'capacity'
    }
    if (!Number.isSafeInteger(balance) || (stock !== undefined && !Number.isSafeInteger(stock))) {
      return 'overflow'
    }
    gold = balance
    account.amount = amount
    account.stock = stock
    inventory = undefined
    return undefined
  }

  /** 正数倍率入账，负数倍率扣费。物品已按标识合并，合成产物不能抵扣本批材料。 */
  function apply(value: Cost, factor: number, output?: ItemStack): TradeFailure | undefined {
    const product = output && accounts.get(output.item)
    if (output && !product) {
      return 'unavailable'
    }
    const balance = gold + value.gold * factor
    if (!Number.isSafeInteger(balance)) {
      return 'overflow'
    }
    if (balance < 0) {
      return 'gold'
    }
    const produced = output ? output.count * -factor : 0
    let netOutput = produced
    for (const { item, count } of value.items) {
      const account = accounts.get(item)
      if (!account) {
        return 'unavailable'
      }
      const change = count * factor
      const amount = account.amount + change
      if (amount < 0) {
        return 'items'
      }
      if (amount > account.definition.capacity) {
        return 'capacity'
      }
      if (account === product) {
        netOutput += change
      }
    }
    if (product && product.amount + netOutput > product.definition.capacity) {
      return 'capacity'
    }
    gold = balance
    for (const { item, count } of value.items) {
      accounts.get(item)!.amount += count * factor
    }
    if (product) {
      product.amount += produced
    }
    if (product || value.items.length) {
      inventory = undefined
    }
    return undefined
  }

  return {
    get gold() {
      return gold
    },
    get inventory(): readonly ItemStack[] {
      if (!inventory) {
        const stacks: ItemStack[] = []
        for (const [item, { amount }] of accounts) {
          if (amount > 0) {
            stacks.push(Object.freeze({ item, count: amount }))
          }
        }
        inventory = Object.freeze(stacks)
      }
      return inventory
    },
    amount(id: string) {
      return accounts.get(id)?.amount ?? 0
    },
    stock(id: string) {
      return accounts.get(id)?.stock
    },
    buy(item: string, count: number) {
      return trade(item, count, 'buy')
    },
    sell(item: string, count: number) {
      return trade(item, count, 'sell')
    },
    craft(recipe: Recipe, count: number): TradeFailure | undefined {
      return validCount(count) ? apply(recipe.cost, -count, recipe.output) : 'unavailable'
    },
    spend(cost: Cost) {
      return apply(cost, -1)
    },
    deposit(value: Cost) {
      return apply(value, 1)
    },
  }
}
