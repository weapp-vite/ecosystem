import type { Container2D } from '@wevu/pixijs/2d'
import type { UIControl, UIFrame, UIInput, UIKeyboardSession, UIModal } from '@wevu/pixijs/ui'
import { createGameUI, createVirtualList, layoutUI } from '@wevu/pixijs/ui'
import { expectError, expectType } from 'tsd'

const ui = createGameUI({ width: 375, height: 812, keyboard: { open(session) {
  expectType<UIKeyboardSession>(session)
  return session.close
} } })
expectType<Container2D>(ui.root)
const frame = { x: 0, y: 0, width: 120, height: 44 }
const b = ui.button(ui.content, frame, { label: '使用', onPress: ui.blur })
expectType<UIControl>(b)
layoutUI(frame, { direction: 'row', children: [{ grow: 1, apply: b.setFrame }] })
const field = ui.input(ui.content, frame, { maxLength: 12 })
expectType<UIInput>(field)
expectType<UIInput | undefined>(ui.focused)
expectType<UIModal>(ui.modal(frame))
expectType<boolean>(ui.pointer('end', 0, 0, 9))
expectError(ui.pointer('up', 0, 0))
expectError(ui.input(ui.content, frame, { maxLength: '12' }))
expectError(ui.button(ui.content, frame, { label: 'ok' }))
const list = createVirtualList(ui.content, frame, {
  count: 20,
  rowHeight: 32,
  create(parent) {
    const label = parent.text('')
    return {
      bind(index) {
        label.text = index
      },
    }
  },
})
expectType<number>(list.first)
expectType<(frame: UIFrame) => void>(list.scroll.setFrame)
expectError(list.scrollToIndex(4, 'nearest'))
