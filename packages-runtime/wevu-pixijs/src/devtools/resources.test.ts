import { expect, it } from 'vitest'
import { createResourceMonitor } from './resources'

it('samples live pool bytes and does not let an expired detach callback remove a new owner', () => {
  const m = createResourceMonitor()
  let bytes = 500
  const source = {
    id: 'pool',
    label: '纹理',
    read: () => ({ bytes, pinnedBytes: 200, budgetBytes: 450, count: 2 }),
    trim() {
      bytes = 200
    },
  }
  const detach = m.attach(source)
  expect(m.sample().rows[0]?.overBudget).toBe(true)
  expect(m.collect('pool')).toBe(300)
  detach()
  m.attach(source)
  detach()
  expect(m.sample()).toMatchObject({ bytes: 200, peakBytes: 500, count: 2 })
  bytes = 100
  expect(() => m.sample()).toThrow('Pinned')
})

it('retains names and bound pool state when an adapter exposes prototype accessors', () => {
  class Sprites {
    bytes = 80
    get id() {
      return 'dots'
    }

    get label() {
      return '轨迹'
    }

    read() {
      return { bytes: this.bytes, budgetBytes: 100, count: 1 }
    }

    trim() {
      this.bytes = 20
    }
  }
  const p = createResourceMonitor()
  p.attach(new Sprites())
  const row = p.sample().rows[0]!
  expect(row.label).toBe('轨迹')
  expect(p.collect(row.id)).toBe(60)
})
