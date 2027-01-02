import type { UIKeyboardSession, WeChatKeyboardAPI } from './text'
import { expect, it, vi } from 'vitest'
import { createTextField, createWeChatKeyboard } from './text'

function keyboard() {
  const sessions: UIKeyboardSession[] = []
  const released: UIKeyboardSession[] = []
  return {
    sessions,
    released,
    open(session: UIKeyboardSession) {
      sessions.push(session)
      return () => released.push(session)
    },
  }
}

it('edits a single line on canvas without splitting supplementary Chinese characters', () => {
  const changes: string[] = []
  const submitted: string[] = []
  const field = createTextField({
    value: '李\r\n𠮷文',
    placeholder: '输入名字',
    maxLength: 2,
    onChange: value => changes.push(value),
    onSubmit: value => submitted.push(value),
  })
  expect(field.display).toBe('李𠮷')
  field.focus()
  expect(field.focused).toBe(true)
  field.insert('满')
  field.backspace()
  field.backspace()
  field.backspace()
  expect(field.value).toBe('')
  expect(field.display).toBe('输入名字')
  field.insert('\n𠮷\u2028明\r天')
  field.setValue('𠮷明天')
  field.submit()
  field.submit()
  expect(field.focused).toBe(false)
  expect(changes).toEqual(['李', '', '𠮷明'])
  expect(submitted).toEqual(['𠮷明'])
})

it('allows an empty limit but rejects invalid code point bounds', () => {
  const field = createTextField({ value: '初始', maxLength: 0 })
  field.setValue('新的值')
  expect(field.value).toBe('')
  for (const maxLength of [-1, 1.5, Number.NaN, Infinity]) {
    expect(() => createTextField({ maxLength })).toThrow(RangeError)
  }
})

it('replaces entire IME values and submits only the confirmed, bounded value', () => {
  const host = keyboard()
  const events: string[] = []
  const field = createTextField({
    placeholder: '姓名',
    maxLength: 3,
    onChange: value => events.push(value),
    onSubmit: value => events.push(`submit:${value}`),
  })
  field.focus(host)
  field.focus(host)
  const [session] = host.sessions
  expect(session).toMatchObject({ value: '', maxLength: 3 })
  session.change('li')
  session.change('李')
  session.confirm('李\n𠮷明天')
  session.confirm('重复')
  expect(events).toEqual(['li', '李', '李𠮷明', 'submit:李𠮷明'])
  expect(field.focused).toBe(false)
  expect(host.sessions).toEqual([session])
  expect(host.released).toEqual([session])
})

it('ignores old callbacks across close, refocus and permanent disposal', () => {
  const host = keyboard()
  const onSubmit = vi.fn()
  const field = createTextField({ onSubmit })
  field.focus(host)
  const first = host.sessions[0]
  first.change('暂存')
  first.close()
  field.focus(host)
  const second = host.sessions[1]
  expect(second.value).toBe('暂存')
  first.change('迟到')
  first.confirm()
  first.close()
  expect(field.focused).toBe(true)
  expect(field.value).toBe('暂存')
  second.change('保留')
  field.dispose()
  field.dispose()
  second.confirm('迟到')
  field.focus(host)
  field.setValue('销毁后')
  field.backspace()
  field.insert('销毁后')
  field.submit()
  expect(field.focused).toBe(false)
  expect(field.value).toBe('保留')
  expect(onSubmit).not.toHaveBeenCalled()
  expect(host.sessions).toEqual([first, second])
  expect(host.released).toEqual([first, second])
})

it('does not submit or close a replacement session opened inside onChange', () => {
  const host = keyboard()
  const onSubmit = vi.fn()
  const field = createTextField({
    onChange() {
      field.blur()
      field.focus(host)
    },
    onSubmit,
  })
  field.focus(host)
  const [first] = host.sessions
  first.confirm('换一轮')
  expect(field.focused).toBe(true)
  expect(host.released).toEqual([first])
  expect(onSubmit).not.toHaveBeenCalled()
  host.sessions[1].confirm()
  expect(onSubmit).toHaveBeenCalledExactlyOnceWith('换一轮')
  expect(host.released).toEqual(host.sessions)
})

it('disarms a synchronously failed open and releases a synchronous close exactly once', () => {
  const field = createTextField()
  let failed!: UIKeyboardSession
  expect(() => field.focus({
    open(session) {
      failed = session
      throw new Error('open')
    },
  })).toThrow('open')
  expect(field.focused).toBe(false)
  const release = vi.fn()
  field.focus({
    open(session) {
      failed.confirm('迟到')
      session.change('现在')
      session.close()
      return release
    },
  })
  field.blur()
  expect(field.value).toBe('现在')
  expect(field.focused).toBe(false)
  expect(release).toHaveBeenCalledOnce()
})

it('ends the confirming session even if its final onChange throws', () => {
  const host = keyboard()
  const onSubmit = vi.fn()
  const field = createTextField({
    onChange() {
      throw new Error('change')
    },
    onSubmit,
  })
  field.focus(host)
  const [session] = host.sessions
  expect(() => session.confirm('最后的输入')).toThrow('change')
  expect(field.focused).toBe(false)
  expect(host.released).toEqual([session])
  expect(onSubmit).not.toHaveBeenCalled()
})

it('detaches before cleanup can reenter or throw, and keeps the next focus usable', () => {
  const field = createTextField({ value: '保留' })
  const host = keyboard()
  const release = vi.fn((session: UIKeyboardSession) => {
    field.focus(host)
    session.confirm('旧会话')
    throw new Error('release')
  })
  field.focus({ open: session => () => release(session) })
  expect(field.blur).toThrow('release')
  expect(field.focused).toBe(true)
  expect(field.value).toBe('保留')
  field.blur()
  expect(host.released).toEqual(host.sessions)
  expect(release).toHaveBeenCalledOnce()
})

function channel() {
  type Listener = Parameters<WeChatKeyboardAPI['onKeyboardInput']>[0]
  const listeners = new Set<Listener>()
  return {
    on: (listener: Listener) => listeners.add(listener),
    off: (listener: Listener) => listeners.delete(listener),
    emit: (value: string) => listeners.forEach(listener => listener({ value })),
    listeners,
  }
}

function weChat() {
  const input = channel()
  const confirm = channel()
  const complete = channel()
  const api = {
    showKeyboard: vi.fn<WeChatKeyboardAPI['showKeyboard']>(),
    hideKeyboard: vi.fn<WeChatKeyboardAPI['hideKeyboard']>(),
    onKeyboardInput: input.on,
    offKeyboardInput: input.off,
    onKeyboardConfirm: confirm.on,
    offKeyboardConfirm: confirm.off,
    onKeyboardComplete: complete.on,
    offKeyboardComplete: complete.off,
  }
  const counts = () => [input.listeners.size, confirm.listeners.size, complete.listeners.size]
  return { api, input, confirm, complete, counts }
}

it('keeps the final WeChat value on dismissal without submitting or removing unrelated listeners', () => {
  const { api, input, confirm, complete, counts } = weChat()
  const other = vi.fn()
  input.on(other)
  const onSubmit = vi.fn()
  const field = createTextField({ value: '初始', maxLength: 4, onSubmit })
  const host = createWeChatKeyboard(api)
  field.focus(host)
  expect(api.showKeyboard.mock.calls[0][0]).toMatchObject({
    defaultValue: '初始',
    maxLength: 4,
    multiple: false,
    confirmHold: false,
    confirmType: 'done',
    keyboardType: 'text',
  })
  input.emit('暂')
  expect(field.value).toBe('暂')
  complete.emit('暂存')
  expect(field.value).toBe('暂存')
  expect(field.focused).toBe(false)
  expect(onSubmit).not.toHaveBeenCalled()
  expect(counts()).toEqual([1, 0, 0])
  field.focus(host)
  confirm.emit('提交')
  complete.emit('迟到')
  input.emit('无关')
  expect(onSubmit).toHaveBeenCalledExactlyOnceWith('提交')
  expect(field.value).toBe('提交')
  expect(other).toHaveBeenLastCalledWith({ value: '无关' })
  expect(counts()).toEqual([1, 0, 0])
})

it('does not hide a new keyboard when showKeyboard synchronously confirms the old session', () => {
  const { api, input, confirm, counts } = weChat()
  const host = createWeChatKeyboard(api)
  const field = createTextField({ onSubmit: () => field.focus(host) })
  api.showKeyboard.mockImplementationOnce(() => {
    const [listener] = confirm.listeners
    listener({ value: '第一轮' })
  })
  field.focus(host)
  api.showKeyboard.mock.calls[0][0].fail(new Error('stale'))
  expect(counts()).toEqual([1, 1, 1])
  expect(api.hideKeyboard).not.toHaveBeenCalled()
  input.emit('第二轮')
  field.blur()
  field.dispose()
  expect(field.value).toBe('第二轮')
  expect(api.hideKeyboard).toHaveBeenCalledOnce()
  expect(counts()).toEqual([0, 0, 0])
})

it('unwinds partial WeChat registration and a failed show even when one detach throws', () => {
  const { api, confirm, counts } = weChat()
  const field = createTextField()
  expect(() => field.focus(createWeChatKeyboard({
    ...api,
    onKeyboardConfirm(listener) {
      confirm.on(listener)
      throw new Error('attach')
    },
  }))).toThrow('attach')
  expect(counts()).toEqual([0, 0, 0])
  expect(api.showKeyboard).not.toHaveBeenCalled()
  api.showKeyboard.mockImplementationOnce(() => {
    throw new Error('show')
  })
  expect(() => field.focus(createWeChatKeyboard({
    ...api,
    offKeyboardConfirm(listener) {
      confirm.off(listener)
      throw new Error('detach')
    },
  }))).toThrow('show')
  expect(field.focused).toBe(false)
  expect(counts()).toEqual([0, 0, 0])
  field.focus(createWeChatKeyboard(api))
  api.showKeyboard.mock.calls[1][0].fail(new Error('unavailable'))
  expect(field.focused).toBe(false)
  expect(counts()).toEqual([0, 0, 0])
})
