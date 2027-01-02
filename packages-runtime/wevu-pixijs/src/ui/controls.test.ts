import type { UIKeyboardSession } from './text'
import { describe, expect, it } from 'vitest'
import { Container2D } from '../2d'
import { createGameUI, createScrollView, createVirtualList } from '../ui'

const frame = { x: 10, y: 10, width: 100, height: 36 }

function tap(ui: ReturnType<typeof createGameUI>, x: number, y: number) {
  ui.pointer('start', x, y)
  ui.pointer('end', x, y)
}

describe('game UI capture', () => {
  it('picks through transformed parents, tracks one pointer and cannot activate outside the clip', () => {
    const stage = new Container2D()
    const panel = stage.group({ x: 23, y: 41, scaleX: 2, scaleY: 1.5 })
    const ui = createGameUI({ width: 160, height: 120 })
    panel.addChild(ui.root)
    const actions: string[] = []
    const group = ui.content.group({ x: 4, clipRect: { width: 80, height: 60 } })
    const button = ui.button(group, frame, { label: '装备', onPress: () => actions.push('equip') })
    const p = button.view.toGlobal(20, 18)
    const rest = button.surface.color
    ui.pointer('start', p.x, p.y, 1)
    expect(button.surface.color).not.toBe(rest)
    expect(ui.pointer('end', p.x, p.y, 2)).toBe(false)
    expect(button.pressed).toBe(true)
    ui.pointer('end', p.x, p.y, 1)
    expect(button.surface.color).toBe(rest)
    const clipped = button.view.toGlobal(86, 18)
    tap(ui, clipped.x, clipped.y)
    expect(actions).toEqual(['equip'])
  })

  it('cancels presses on escape, disable, removal, focus overlays and touch cancellation', () => {
    const ui = createGameUI({ width: 200, height: 130 })
    let calls = 0
    const action = () => calls++
    ui.button(ui.content, frame, { onPress: action })
    const top = ui.button(ui.content, frame, { onPress: action })
    ui.pointer('start', 30, 22)
    ui.pointer('move', 130, 22)
    ui.pointer('end', 30, 22)
    ui.pointer('start', 30, 22)
    top.setDisabled(true)
    ui.pointer('end', 30, 22)
    tap(ui, 30, 22)
    top.setDisabled(false)
    ui.pointer('start', 30, 22)
    ui.pointer('cancel', 30, 22)
    ui.pointer('end', 30, 22)
    ui.pointer('start', 30, 22)
    ui.modal(frame).close()
    ui.pointer('end', 30, 22)
    ui.pointer('start', 30, 22)
    top.dispose()
    ui.pointer('end', 30, 22)
    expect(calls).toBe(0)
    tap(ui, 30, 22)
    expect(calls).toBe(1)
    ui.dispose()
    expect(ui.pointer('start', 30, 22)).toBe(false)
  })

  it('lets a drag span many recycled rows, rejects stale releases and activates only the newly bound item', () => {
    const ui = createGameUI({ width: 200, height: 200 })
    const choices: number[] = []
    const list = createVirtualList(ui.content, { x: 0, y: 10, width: 180, height: 120 }, {
      rowHeight: 30,
      count: 10000,
      create(parent, scroll) {
        let item = 0
        const row = ui.button(parent, { x: 0, y: 0, width: 180, height: 30 }, { scroll, onPress: () => choices.push(item) })
        return {
          bind(index, width) {
            item = index
            row.setFrame({ x: 0, y: 0, width, height: 30 })
          },
        }
      },
    })
    ui.attachScroll(list.scroll)
    ui.pointer('start', 30, 112)
    ui.pointer('move', 30, 20)
    ui.pointer('move', 30, -120)
    ui.pointer('end', 30, -158)
    expect(list.first).toBe(9)
    expect(choices).toEqual([])
    ui.pointer('start', 20, 24)
    list.refresh()
    ui.pointer('end', 20, 24)
    expect(choices).toEqual([])
    tap(ui, 20, 24)
    expect(choices).toEqual([9])
    expect(ui.wheel(24, 50, 60)).toBe(true)
    tap(ui, 30, 24)
    expect(choices).toEqual([9, 11])
    expect(list.poolSize).toBeLessThanOrEqual(7)
  })

  it('scrolls from blank space using local distances and prevents scroll leakage through a dialog', () => {
    const ui = createGameUI({ width: 200, height: 260 })
    const scroll = createScrollView(ui.content, { x: 0, y: 0, width: 100, height: 120 }, 500)
    scroll.view.scaleY = 2
    const unlink = ui.attachScroll(scroll)
    ui.pointer('start', 50, 200)
    ui.pointer('end', 50, 100)
    expect(scroll.offset).toBe(50)
    const dialog = ui.modal(frame, { dismissOnBackdrop: true })
    ui.wheel(50, 80, 40)
    tap(ui, 40, 30)
    expect(ui.modalDepth).toBe(1)
    tap(ui, 80, 150)
    expect(dialog.closed).toBe(true)
    expect(scroll.offset).toBe(50)
    unlink()
    expect(ui.wheel(50, 80, 40)).toBe(false)
  })

  it('focuses the visible edge of a clipped input, restores it and skips it once fully scrolled away', () => {
    const ui = createGameUI({ width: 220, height: 190 })
    const scroll = createScrollView(ui.content, { x: 0, y: 0, width: 180, height: 40 }, 160)
    const field = ui.input(scroll.content, { x: 10, y: 20, width: 120, height: 40 }, { scroll })
    tap(ui, 30, 30)
    expect(ui.focused).toBe(field)
    ui.modal(frame).close()
    expect(ui.focused).toBe(field)
    const dialog = ui.modal(frame)
    scroll.scrollTo(95)
    dialog.close()
    expect(ui.focused).toBeUndefined()
  })

  it('can restore a scroll input after its old focus point has left the viewport', () => {
    const ui = createGameUI({ width: 220, height: 190 })
    const scroll = createScrollView(ui.content, { x: 0, y: 0, width: 180, height: 40 }, 160)
    const field = ui.input(scroll.content, { x: 10, y: 0, width: 120, height: 40 }, { scroll })
    tap(ui, 30, 5)
    const first = ui.modal(frame)
    scroll.scrollTo(10)
    first.close()
    expect(ui.focused).toBe(field)
    const second = ui.modal(frame)
    scroll.scrollTo(32)
    second.close()
    expect(ui.focused).toBe(field)
  })

  it('restores only eligible focus on modal pop and ignores late keyboard updates', () => {
    const sessions: UIKeyboardSession[] = []
    const releases: number[] = []
    const ui = createGameUI({ width: 230, height: 220, keyboard: { open(session) {
      const i = sessions.push(session)
      return () => releases.push(i)
    } } })
    const search = ui.input(ui.content, frame, { placeholder: '搜索' })
    tap(ui, 30, 24)
    sessions[0]!.change('长剑')
    expect(search.label.text).toBe('长剑')
    const first = ui.modal({ x: 5, y: 5, width: 180, height: 120 })
    expect(search.focus()).toBe(false)
    const name = ui.input(first.content, frame, { maxLength: 4 })
    tap(ui, 30, 24)
    const second = ui.modal(frame)
    expect(first.close()).toBe(false)
    expect(ui.modalDepth).toBe(2)
    second.close()
    expect(ui.focused).toBe(name)
    first.close()
    expect(ui.focused).toBe(search)
    sessions[0]!.change('错误会话')
    expect(search.field.value).toBe('长剑')
    expect(releases).toEqual([1, 2, 3])
    const overlay = ui.modal(frame)
    search.setDisabled(true)
    overlay.close()
    expect(ui.focused).toBeUndefined()
    expect(releases).toEqual([1, 2, 3, 4])
  })
})
