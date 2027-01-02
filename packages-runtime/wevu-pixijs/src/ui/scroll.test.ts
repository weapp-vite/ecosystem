import type { Rect2D } from '../2d'
import { expect, it } from 'vitest'
import { Container2D } from '../2d'
import { createScrollView, createVirtualList } from './scroll'

const frame = { x: 10, y: 20, width: 80, height: 30 }

it('clips translated content above a stationary hit surface and clamps after resizing', () => {
  const stage = new Container2D()
  const scroll = createScrollView(stage, frame, 100)
  const item = scroll.content.rect({ y: 40, width: 40, height: 30, color: '#fff' })
  expect(stage.hitTest(11, 21)).toBe(scroll.surface)
  expect(stage.hitTest(11, 65)).toBeUndefined()
  scroll.scrollBy(50)
  expect(stage.hitTest(11, 19)).toBeUndefined()
  expect(stage.hitTest(11, 20)).toBe(item)
  expect(stage.hitTest(50, 20)).toBe(scroll.surface)
  expect(stage.hitTest(11, 49)).toBe(scroll.surface)
  expect(stage.hitTest(11, 50)).toBeUndefined()

  scroll.scrollTo(1000)
  expect(scroll.offset).toBe(70)
  const revision = scroll.revision
  scroll.scrollBy(1)
  scroll.setFrame({ ...frame })
  expect(scroll.revision).toBe(revision)
  scroll.setFrame({ x: 15, y: 0, width: 100, height: 60 })
  expect(scroll.revision).toBeGreaterThan(revision)
  expect(scroll.offset).toBe(40)
  expect(stage.hitTest(15, 0)).toBe(item)
  expect(stage.hitTest(114, 59)).toBe(scroll.surface)
  expect(stage.hitTest(115, 59)).toBeUndefined()
  scroll.setContentHeight(0)
  expect(scroll.maxOffset).toBe(0)
  expect(scroll.offset).toBe(0)
  expect(stage.hitTest(15, 0)).toBe(scroll.surface)
  scroll.dispose()
  expect(stage.hitTest(15, 0)).toBeUndefined()
})

it('recycles a bounded window over a million rows without rebinding overlapping rows', () => {
  const stage = new Container2D()
  const items: Rect2D[] = []
  const bound: number[] = []
  const list = createVirtualList(stage, frame, {
    count: 1_000_000,
    rowHeight: 10,
    overscan: 1,
    create(group, scroll) {
      const item = group.rect({ width: 0, height: 10, color: '#fff' })
      items.push(item)
      return {
        bind(index, width) {
          expect(group.toGlobal(0, 0).y).toBe(frame.y + index * 10 - scroll.offset)
          item.width = width
          bound.push(index)
        },
      }
    },
  })
  expect([list.first, list.last]).toEqual([0, 2])
  expect(bound).toEqual([0, 1, 2, 3])
  list.scroll.scrollTo(1005)
  expect([list.first, list.last]).toEqual([100, 103])
  const retained = stage.hitTest(11, 25)
  expect(items).toContain(retained)
  bound.length = 0
  list.scroll.scrollBy(0.25)
  expect(bound).toEqual([])
  list.scroll.scrollBy(10)
  expect(bound).toEqual([105])
  expect(stage.hitTest(11, 20)).toBe(retained)
  expect(stage.hitTest(11, 19)).toBeUndefined()
  list.scrollToIndex(999_999)
  expect([list.first, list.last]).toEqual([999_997, 999_999])
  expect(list.scroll.offset).toBe(9_999_970)
  list.scrollToIndex(100, 'center')
  expect(list.scroll.offset).toBe(990)
  list.scrollToIndex(100, 'end')
  expect(list.scroll.offset).toBe(980)
  expect(items).toHaveLength(6)
  expect(list.poolSize).toBe(6)
})

it('rebinds live data and width, hides surplus rows and disposes every pooled row once', () => {
  const stage = new Container2D()
  let active = 1
  const disposed = new Set<Rect2D>()
  const items: Rect2D[] = []
  const list = createVirtualList(stage, frame, {
    count: 20,
    rowHeight: 10,
    overscan: 0,
    create(group) {
      const item = group.rect({ width: 0, height: 10, color: '#fff' })
      items.push(item)
      return {
        bind(index, width) {
          item.width = width
          item.pickable = index === active
        },
        dispose() {
          expect(disposed.has(item)).toBe(false)
          disposed.add(item)
        },
      }
    },
  })
  const { scroll } = list
  expect(stage.hitTest(15, 35)).toBe(items[1])
  active = 2
  const revision = scroll.revision
  list.refresh()
  expect(scroll.revision).toBeGreaterThan(revision)
  expect(stage.hitTest(15, 35)).toBe(scroll.surface)
  expect(stage.hitTest(15, 45)).toBe(items[2])
  scroll.setFrame({ ...frame, width: 120 })
  expect(stage.hitTest(129, 45)).toBe(items[2])
  scroll.scrollTo(170)
  scroll.setFrame({ ...frame, height: 55 })
  expect(scroll.offset).toBe(145)
  expect([list.first, list.last]).toEqual([14, 19])
  active = 1
  list.setCount(2)
  expect(scroll.offset).toBe(0)
  expect([list.first, list.last]).toEqual([0, 1])
  expect(items).toContain(stage.hitTest(15, 35))
  const beforeEmpty = scroll.revision
  list.setCount(0)
  expect(scroll.revision).toBeGreaterThan(beforeEmpty)
  expect([list.first, list.last]).toEqual([-1, -1])
  expect(stage.hitTest(15, 35)).toBe(scroll.surface)
  scroll.setContentHeight(30)
  const beforeFill = scroll.revision
  list.setCount(3)
  expect(scroll.revision).toBeGreaterThan(beforeFill)
  expect(items).toContain(stage.hitTest(15, 35))
  scroll.setFrame({ ...frame, height: 0 })
  expect([list.first, list.last]).toEqual([-1, -1])
  expect(stage.hitTest(15, 20)).toBeUndefined()
  scroll.setFrame(frame)
  expect(items).toContain(stage.hitTest(15, 35))
  expect(items).toHaveLength(6)
  list.dispose()
  scroll.dispose()
  list.refresh()
  expect(disposed).toEqual(new Set(items))
  expect(list.poolSize).toBe(0)
  expect(scroll.content.hitTest(5, 15)).toBeUndefined()
  expect(stage.hitTest(15, 35)).toBeUndefined()
})

it('rejects invalid row geometry before mounting and preserves the window on invalid changes', () => {
  const stage = new Container2D()
  const options = {
    count: 5,
    rowHeight: 10,
    create(group: Container2D) {
      const item = group.rect({ width: 0, height: 10, color: '#fff' })
      return {
        bind(index: number, width: number) {
          item.width = width - index
        },
      }
    },
  }
  expect(() => createVirtualList(stage, frame, { ...options, rowHeight: 0 })).toThrow(RangeError)
  expect(() => createVirtualList(stage, frame, { ...options, overscan: -1 })).toThrow(RangeError)
  expect(stage.hitTest(10, 20)).toBeUndefined()
  const list = createVirtualList(stage, frame, options)
  expect(() => list.setCount(-1)).toThrow(RangeError)
  expect(() => list.scroll.setFrame({ ...frame, width: Number.NaN })).toThrow(RangeError)
  list.scrollToIndex(4)
  expect([list.first, list.last]).toEqual([2, 4])
  expect(stage.hitTest(87, 20)).toMatchObject({ width: 78 })
  expect(stage.hitTest(88, 20)).toBe(list.scroll.surface)
})
