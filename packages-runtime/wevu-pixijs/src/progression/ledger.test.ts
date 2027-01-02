import { expect, it } from 'vitest'
import { createLedger } from './ledger'

const items = [
  { id: 'ore', name: '矿石', capacity: 6, buy: 5, sell: 2, stock: 3 },
  { id: 'leaf', name: '草叶', capacity: 999, buy: 0, sell: 0 },
  { id: 'key', name: '钥匙', capacity: 1, buy: 10 },
]
const recipe = {
  id: 'refine',
  name: '提炼',
  level: 2,
  cost: { gold: 3, items: [{ item: 'leaf', count: 1 }, { item: 'ore', count: 2 }] },
  output: { item: 'ore', count: 3 },
}

it('有限库存随买卖增减，往返损失差价，历史背包按物品顺序冻结', () => {
  const ledger = createLedger(items, { gold: 15, items: [{ item: 'leaf', count: 1 }] })
  expect(ledger.buy('ore', 3)).toBeUndefined()
  expect(ledger.gold).toBe(0)
  expect(ledger.stock('ore')).toBe(0)
  const snapshot = ledger.inventory
  expect(Object.isFrozen(snapshot)).toBe(true)
  expect(Object.isFrozen(snapshot[0])).toBe(true)
  expect(ledger.buy('ore', 1)).toBe('stock')
  expect(ledger.sell('ore', 4)).toBe('items')
  expect(ledger.sell('ore', 3)).toBeUndefined()
  expect(ledger.gold).toBe(6)
  expect(ledger.stock('ore')).toBe(3)
  expect(ledger.inventory).toEqual([{ item: 'leaf', count: 1 }])
  expect(snapshot).toEqual([{ item: 'ore', count: 3 }, { item: 'leaf', count: 1 }])
})

it('零价与禁售分开处理，无限库存不因出售变为有限库存', () => {
  const ledger = createLedger(items, { gold: 0, items: [{ item: 'key', count: 1 }] })
  expect(ledger.sell('key', 1)).toBe('unavailable')
  expect(ledger.buy('leaf', 999)).toBeUndefined()
  expect(ledger.amount('leaf')).toBe(999)
  expect(ledger.sell('leaf', 999)).toBeUndefined()
  expect(ledger.stock('leaf')).toBeUndefined()
  expect(ledger.gold).toBe(0)
  expect(ledger.inventory).toEqual([{ item: 'key', count: 1 }])
})

it('非法批量和未知物品不产生任何交易', () => {
  const initial = { gold: 20, items: [{ item: 'ore', count: 2 }, { item: 'leaf', count: 1 }] }
  const ledger = createLedger(items, initial)
  for (const count of [-1, 0, 0.5, Number.NaN, 1000]) {
    expect(ledger.buy('ore', count)).toBe('unavailable')
    expect(ledger.sell('ore', count)).toBe('unavailable')
    expect(ledger.craft(recipe, count)).toBe('unavailable')
  }
  expect(ledger.buy('missing', 1)).toBe('unavailable')
  expect(ledger.sell('missing', 1)).toBe('unavailable')
  expect(ledger.craft({ ...recipe, output: { item: 'missing', count: 1 } }, 1)).toBe('unavailable')
  expect(ledger.gold).toBe(20)
  expect(ledger.stock('ore')).toBe(3)
  expect(ledger.inventory).toEqual(initial.items)
})

it('同种产物不能抵扣批量材料，但腾出的背包容量可以复用', () => {
  const ledger = createLedger(items, { gold: 6, items: [{ item: 'ore', count: 3 }, { item: 'leaf', count: 2 }] })
  expect(ledger.craft(recipe, 2)).toBe('items')
  expect(ledger.deposit({ gold: 0, items: [{ item: 'ore', count: 2 }] })).toBeUndefined()
  expect(ledger.craft(recipe, 2)).toBe('capacity')
  expect(ledger.amount('ore')).toBe(5)
  expect(ledger.amount('leaf')).toBe(2)
  expect(ledger.gold).toBe(6)
  expect(ledger.spend({ gold: 0, items: [{ item: 'ore', count: 1 }] })).toBeUndefined()
  expect(ledger.craft(recipe, 2)).toBeUndefined()
  expect(ledger.inventory).toEqual([{ item: 'ore', count: 6 }])
  expect(ledger.gold).toBe(0)
  expect(ledger.stock('ore')).toBe(3)
})

it('金币不足、末项缺料或超容都不会部分扣款、入包或改变库存', () => {
  const initial = { gold: 5, items: [{ item: 'ore', count: 1 }, { item: 'leaf', count: 1 }] }
  const ledger = createLedger(items, initial)
  expect(ledger.buy('ore', 2)).toBe('gold')
  expect(ledger.spend(recipe.cost)).toBe('items')
  expect(ledger.deposit({ gold: 9, items: [{ item: 'key', count: 1 }, { item: 'ore', count: 6 }] })).toBe('capacity')
  expect(ledger.inventory).toEqual(initial.items)
  expect(ledger.gold).toBe(5)
  expect(ledger.stock('ore')).toBe(3)
  expect(ledger.deposit({ gold: 5, items: [{ item: 'ore', count: 5 }] })).toBeUndefined()
  expect(ledger.buy('ore', 1)).toBe('capacity')
  expect(ledger.gold).toBe(10)
  expect(ledger.stock('ore')).toBe(3)
  expect(ledger.amount('ore')).toBe(6)
})

it('补货可超过初始库存上限，金币到安全整数边界后拒绝整笔出售和奖励', () => {
  const price = 1_000_000_000
  const sales = Math.floor(Number.MAX_SAFE_INTEGER / price)
  const ledger = createLedger([{ id: 'gem', name: '宝石', capacity: price, sell: price, stock: price }], {
    gold: Number.MAX_SAFE_INTEGER % price,
    items: [{ item: 'gem', count: sales + 1 }],
  })
  for (let remaining = sales; remaining > 0; remaining -= 999) {
    ledger.sell('gem', Math.min(remaining, 999))
  }
  expect(ledger.gold).toBe(Number.MAX_SAFE_INTEGER)
  expect(ledger.sell('gem', 1)).toBe('overflow')
  expect(ledger.deposit({ gold: 1, items: [{ item: 'gem', count: 1 }] })).toBe('overflow')
  expect(ledger.gold).toBe(Number.MAX_SAFE_INTEGER)
  expect(ledger.stock('gem')).toBe(price + sales)
  expect(ledger.amount('gem')).toBe(1)
})
