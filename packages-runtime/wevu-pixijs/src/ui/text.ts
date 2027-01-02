/** 一次聚焦对应一个会话。宿主负责输入法、光标和选区，回传整段文本而非按键。 */
export interface UIKeyboardSession {
  /** 打开键盘时的值，不含占位文字。 */
  readonly value: string
  readonly maxLength: number
  change: (value: string) => void
  /** 可附带最后一次输入；确认会结束本次聚焦。 */
  confirm: (value?: string) => void
  /** 收起键盘，保留已输入的值但不提交。 */
  close: () => void
}

/** 打开原生键盘或页面输入框，返回只清理本次会话的函数。 */
export interface UIKeyboardHost {
  open: (session: UIKeyboardSession) => () => void
}

export interface UITextFieldOptions {
  value?: string
  /** 最多保留的 Unicode 码点数，默认 140；允许为 0。 */
  maxLength?: number
  placeholder?: string
  /** 仅在去掉换行并截断后的值发生变化时触发。 */
  onChange?: (value: string) => void
  onSubmit?: (value: string) => void
}

/** 单行文本状态；绘制和多个输入框之间的焦点切换由调用方负责。 */
export interface UITextField {
  readonly value: string
  /** 值为空时显示占位文字，聚焦后也一样。 */
  readonly display: string
  readonly focused: boolean
  /** 不传宿主时可配合画布键盘；重复聚焦不会重开键盘。 */
  focus: (host?: UIKeyboardHost) => void
  blur: () => void
  setValue: (text: string) => void
  /** 在末尾追加文本。 */
  insert: (text: string) => void
  /** 删除末尾的一个码点，不拆分代理对；组合字符可能需要多次退格。 */
  backspace: () => void
  /** 结束当前聚焦并提交；未聚焦时无效。 */
  submit: () => void
  /** 失焦并停止接受输入，保留最后的文本供读取。 */
  dispose: () => void
}

function singleLine(text: string, maxLength: number) {
  const line = text.replace(/[\r\n\u2028\u2029]/g, '')
  if (line.length <= maxLength) {
    return line
  }
  let end = 0
  for (let count = 0; count < maxLength && end < line.length; count++) {
    end += line.codePointAt(end)! > 0xFFFF ? 2 : 1
  }
  return line.slice(0, end)
}

/** 创建单行输入框。按码点而非字形簇计数，不做拼音转换或多行编辑。 */
export function createTextField({ value: initial = '', maxLength = 140, placeholder = '', onChange, onSubmit }: UITextFieldOptions = {}): UITextField {
  if (!Number.isSafeInteger(maxLength) || maxLength < 0) {
    throw new RangeError('Text field maxLength must be a non-negative safe integer')
  }
  let value = singleLine(initial, maxLength)
  const hint = singleLine(placeholder, placeholder.length)
  let disposed = false
  let current: { release?: () => void } | undefined

  function setValue(text: string) {
    if (disposed || text === value) {
      return
    }
    const next = singleLine(text, maxLength)
    if (next !== value) {
      value = next
      onChange?.(value)
    }
  }

  function blur() {
    const previous = current
    current = undefined
    previous?.release?.()
  }

  function submit() {
    if (!current) {
      return
    }
    const submitted = value
    blur()
    if (!disposed) {
      onSubmit?.(submitted)
    }
  }

  return {
    get value() { return value },
    get display() { return value || hint },
    get focused() { return current !== undefined },
    focus(host) {
      if (disposed || current) {
        return
      }
      const binding: { release?: () => void } = {}
      current = binding
      if (!host) {
        return
      }
      function close() {
        if (current === binding) {
          blur()
        }
      }
      try {
        const release = host.open({
          value,
          maxLength,
          change(text) {
            if (current === binding) {
              setValue(text)
            }
          },
          confirm(text) {
            if (current !== binding) {
              return
            }
            try {
              if (text !== undefined) {
                setValue(text)
              }
            }
            catch (error) {
              close()
              throw error
            }
            // onChange 可能已失焦、销毁，甚至开启了另一轮编辑。
            if (current === binding) {
              submit()
            }
          },
          close,
        })
        // open 内可能同步确认或关闭，此时才拿到旧会话的释放函数。
        if (current === binding) {
          binding.release = release
        }
        else {
          release()
        }
      }
      catch (error) {
        close()
        throw error
      }
    },
    blur,
    setValue,
    insert(text) {
      if (!disposed && text) {
        setValue(value + text)
      }
    },
    backspace() {
      const end = value.length
      if (!disposed && end) {
        const pair = end >= 2 && value.codePointAt(end - 2)! > 0xFFFF
        value = value.slice(0, pair ? -2 : -1)
        onChange?.(value)
      }
    },
    submit,
    dispose() {
      disposed = true
      blur()
    },
  }
}

type KeyboardListener = (event: { value: string }) => void

/** 微信小游戏键盘所需的 wx 方法子集，不依赖全局对象或微信类型包。 */
export interface WeChatKeyboardAPI {
  showKeyboard: (options: {
    defaultValue: string
    maxLength: number
    multiple: false
    confirmHold: false
    confirmType: 'done'
    keyboardType: 'text'
    fail: (error: unknown) => void
  }) => void
  hideKeyboard: (options: { fail: (error: unknown) => void }) => void
  onKeyboardInput: (listener: KeyboardListener) => void
  offKeyboardInput: (listener: KeyboardListener) => void
  onKeyboardConfirm: (listener: KeyboardListener) => void
  offKeyboardConfirm: (listener: KeyboardListener) => void
  onKeyboardComplete: (listener: KeyboardListener) => void
  offKeyboardComplete: (listener: KeyboardListener) => void
}

/** 将微信小游戏的单个原生键盘接入输入框。同一 UI 内应共享此宿主并独占焦点。 */
export function createWeChatKeyboard(api: WeChatKeyboardAPI): UIKeyboardHost {
  let owner: UIKeyboardSession | undefined
  function hide() {
    if (!owner) {
      api.hideKeyboard({
        fail(error) {
          // eslint-disable-next-line no-console -- 旧会话已结束，异步失败不能关闭新键盘。
          console.error('Could not hide WeChat keyboard', error)
        },
      })
    }
  }
  return {
    open(session) {
      const detach: (() => void)[] = []
      const input: KeyboardListener = ({ value }) => {
        if (owner === session) {
          session.change(value)
        }
      }
      const confirm: KeyboardListener = ({ value }) => {
        if (owner === session) {
          session.confirm(value)
        }
      }
      const complete: KeyboardListener = ({ value }) => {
        if (owner === session) {
          owner = undefined
          try {
            session.change(value)
          }
          finally {
            session.close()
          }
        }
      }
      function release(failure?: { error: unknown }) {
        if (owner === session) {
          owner = undefined
          detach.push(hide)
        }
        // 逐个解绑，即使某个原生方法抛错，也保留首错并完成其余清理。
        for (const stop of detach) {
          try {
            stop()
          }
          catch (error) {
            failure ??= { error }
          }
        }
        detach.length = 0
        if (failure) {
          throw failure.error
        }
      }
      try {
        detach.push(() => api.offKeyboardInput(input))
        api.onKeyboardInput(input)
        detach.push(() => api.offKeyboardConfirm(confirm))
        api.onKeyboardConfirm(confirm)
        detach.push(() => api.offKeyboardComplete(complete))
        api.onKeyboardComplete(complete)
        owner = session
        api.showKeyboard({
          defaultValue: session.value,
          maxLength: session.maxLength,
          multiple: false,
          confirmHold: false,
          confirmType: 'done',
          keyboardType: 'text',
          fail() {
            if (owner === session) {
              owner = undefined
              session.close()
            }
          },
        })
      }
      catch (error) {
        release({ error })
      }
      return release
    },
  }
}
