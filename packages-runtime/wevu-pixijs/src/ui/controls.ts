import type { HitTarget2D, Point2D, Rect2D, Text2D } from '../2d'
import type { UIFrame } from './layout'
import type { UIScrollView } from './scroll'
import type { UIKeyboardHost, UITextField, UITextFieldOptions } from './text'
import { Container2D } from '../2d'
import { createTextField } from './text'

export interface UIControlOptions {
  label?: string
  disabled?: boolean
  color?: string
  pressedColor?: string
  disabledColor?: string
  textColor?: string
  font?: string
  radius?: number
  /** 如果控件位于滚动容器中，纵向拖动会把手势交给该容器。 */
  scroll?: UIScrollView
}

export interface UIButtonOptions extends UIControlOptions {
  onPress: () => void
}

export interface UIControl {
  readonly view: Container2D
  readonly surface: Rect2D
  readonly label: Text2D
  readonly disabled: boolean
  readonly pressed: boolean
  setFrame: (frame: UIFrame) => void
  setDisabled: (value: boolean) => void
  dispose: () => void
}

export interface UIInput extends UIControl {
  readonly field: UITextField
  focus: () => boolean
  blur: () => void
}

export interface UIModalOptions {
  dismissOnBackdrop?: boolean
  shade?: string
  panel?: string
  radius?: number
  onClose?: () => void
}

export interface UIModal {
  readonly content: Container2D
  readonly closed: boolean
  setFrame: (frame: UIFrame) => void
  /** 仅栈顶可以关闭，重复关闭不触发回调。 */
  close: () => boolean
}

export type UIPointerPhase = 'start' | 'move' | 'end' | 'cancel'

interface Interaction {
  readonly scroll?: UIScrollView
  press?: (active: boolean) => void
  activate?: (x: number, y: number) => void
}
interface Capture {
  id: number
  hit: Interaction
  x: number
  y: number
  scrollY: number
  offset: number
  revision: number
  cancelled: boolean
  dragging: boolean
}
interface Overlay {
  layer: Container2D
  shade: Rect2D
  modal: UIModal
}

function checkFrame({ x, y, width, height }: UIFrame) {
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(width) || !Number.isFinite(height) || width < 0 || height < 0) {
    throw new RangeError('Invalid UI frame')
  }
}

function setBox(view: Container2D, rect: Rect2D, frame: UIFrame) {
  checkFrame(frame)
  view.x = frame.x
  view.y = frame.y
  rect.width = frame.width
  rect.height = frame.height
}

/** 挂载 root 后传入画布逻辑坐标。一次捕获一根手指，按下和松开必须仍是同一控件及数据版本。 */
export function createGameUI(options: { width: number, height: number, keyboard?: UIKeyboardHost, dragThreshold?: number }) {
  const root = new Container2D()
  const content = root.group()
  const bindings = new WeakMap<HitTarget2D, Interaction>()
  const overlays: Overlay[] = []
  const local: Point2D = { x: 0, y: 0 }
  const threshold = options.dragThreshold ?? 7
  if (!(threshold >= 0 && Number.isFinite(threshold))) {
    throw new RangeError('Invalid UI drag threshold')
  }
  let focused: UIInput | undefined
  let active: Capture | undefined
  let disposed = false

  function live() {
    if (disposed) {
      throw new Error('Game UI is disposed')
    }
  }
  function cancel() {
    const previous = active
    active = undefined
    previous?.hit.press?.(false)
  }
  function blur() {
    const input = focused
    focused = undefined
    input?.field.blur()
  }
  function resize(width: number, height: number) {
    live()
    checkFrame({ x: 0, y: 0, width, height })
    cancel()
    root.clipRect = { width, height }
    for (const { shade } of overlays) {
      shade.width = width
      shade.height = height
    }
  }
  resize(options.width, options.height)
  const interactive = (node: HitTarget2D) => bindings.has(node)
  function pick(x: number, y: number) {
    const layer = overlays[overlays.length - 1]?.layer ?? content
    const point = root.toLocal(x, y, local)
    const node = point && layer.hitTest(point.x, point.y, interactive)
    return node && bindings.get(node)
  }

  function pointer(phase: UIPointerPhase, x: number, y: number, id = 0): boolean {
    if (disposed || (active && active.id !== id)) {
      return false
    }
    if (phase === 'cancel' || !Number.isFinite(x) || !Number.isFinite(y)) {
      const had = !!active
      cancel()
      return had
    }
    if (phase === 'start') {
      if (active) {
        return false
      }
      const hit = pick(x, y)
      if (!hit) {
        blur()
        return overlays.length > 0
      }
      const scroll = hit.scroll
      active = { id, hit, x, y, scrollY: scroll?.view.toLocal(x, y, local)?.y ?? 0, offset: scroll?.offset ?? 0, revision: scroll?.revision ?? 0, cancelled: false, dragging: false }
      hit.press?.(true)
      return true
    }
    if (!active) {
      return false
    }
    const state = active
    const { hit } = state
    const scroll = hit.scroll
    if (scroll && state.revision !== scroll.revision) {
      cancel()
      return true
    }
    const moved = Math.hypot(x - state.x, y - state.y) > threshold
    if (!state.cancelled && (moved || pick(x, y) !== hit)) {
      state.cancelled = true
      hit.press?.(false)
    }
    if (scroll && (state.dragging || moved)) {
      state.dragging = true
      const point = scroll.view.toLocal(x, y, local)
      if (point) {
        scroll.scrollTo(state.offset + state.scrollY - point.y)
        state.revision = scroll.revision
      }
    }
    if (phase === 'end') {
      cancel()
      if (!state.cancelled) {
        hit.activate?.(x, y)
      }
    }
    return true
  }

  function attachScroll(scroll: UIScrollView) {
    live()
    const hit = { scroll, activate: blur }
    bindings.set(scroll.surface, hit)
    return () => {
      if (active?.hit.scroll === scroll) {
        cancel()
      }
      if (bindings.get(scroll.surface) === hit) {
        bindings.delete(scroll.surface)
      }
    }
  }

  function make(parent: Container2D, frame: UIFrame, style: UIControlOptions, activate: (x: number, y: number) => void): UIControl {
    live()
    checkFrame(frame)
    const view = parent.group()
    const color = style.color ?? '#21324f'
    const surface = view.rect({ width: frame.width, height: frame.height, color, cornerRadius: style.radius ?? 8 })
    const label = view.text(style.label ?? '', { align: 'center', baseline: 'middle', color: style.textColor ?? '#f5f8ff', font: style.font ?? 'bold 14px sans-serif' })
    let disabled = !!style.disabled
    let pressed = false
    let removed = false
    function press(value: boolean) {
      pressed = !disabled && !removed && value
      surface.color = disabled ? style.disabledColor ?? '#192943' : pressed ? style.pressedColor ?? '#385575' : color
      label.alpha = disabled ? 0.52 : 1
    }
    const hit: Interaction = {
      scroll: style.scroll,
      press,
      activate(x, y) {
        if (!disabled && !removed) {
          activate(x, y)
        }
      },
    }
    function setFrame(next: UIFrame) {
      setBox(view, surface, next)
      label.x = next.width / 2
      label.y = next.height / 2
      label.maxWidth = Math.max(1, next.width - 12)
      view.clipRect = { width: next.width, height: next.height }
      if (active?.hit === hit && !active.dragging) {
        cancel()
      }
    }
    setFrame(frame)
    press(false)
    bindings.set(surface, hit)
    return {
      view,
      surface,
      label,
      get pressed() { return pressed },
      get disabled() { return disabled },
      setFrame,
      setDisabled(value) {
        if (disabled !== value) {
          disabled = value
          if (active?.hit === hit && !active.dragging) {
            cancel()
          }
          press(false)
        }
      },
      dispose() {
        if (active?.hit === hit && !active.dragging) {
          cancel()
        }
        removed = true
        bindings.delete(surface)
        parent.removeChild(view)
      },
    }
  }
  function button(parent: Container2D, frame: UIFrame, opts: UIButtonOptions) {
    return make(parent, frame, opts, () => {
      blur()
      opts.onPress()
    })
  }
  function input(parent: Container2D, frame: UIFrame, opts: UIControlOptions & UITextFieldOptions = {}): UIInput {
    let result: UIInput
    let anchorX = 0.5
    let anchorY = 0.5
    const control = make(parent, frame, opts, (x, y) => {
      const at = result.view.toLocal(x, y, local)
      if (at) {
        // 记住实际可见的点击位置。输入框中心可能已被滚动视口裁掉。
        anchorX = at.x / result.surface.width
        anchorY = at.y / result.surface.height
        result.focus()
      }
    })
    const { view, surface, label } = control
    const field = createTextField({ ...opts, onChange(text) {
      label.text = text || opts.placeholder || ''
      label.color = text ? opts.textColor ?? '#f5f8ff' : '#a7b9d7'
      opts.onChange?.(text)
    } })
    label.align = 'left'
    label.text = field.display
    label.color = field.value ? opts.textColor ?? '#f5f8ff' : '#a7b9d7'
    function setFrame(next: UIFrame) {
      control.setFrame(next)
      label.x = 12
      label.maxWidth = Math.max(1, next.width - 24)
    }
    function canFocus(binding: Interaction) {
      const point = view.toGlobal(surface.width * anchorX, surface.height * anchorY, local)
      if (pick(point.x, point.y) === binding) {
        return true
      }
      // 弹窗期间可能发生滚动：原触点已移出时，重新寻找控件仍能收到输入的位置。
      const center = view.toGlobal(surface.width / 2, surface.height / 2)
      if (pick(center.x, center.y) === binding) {
        return true
      }
      const scroll = opts.scroll
      const offset = scroll?.view.toLocal(center.x, center.y, local)
      if (!scroll || !offset) {
        return false
      }
      const x = Math.max(0, Math.min(scroll.surface.width - 0.01, offset.x))
      const y = Math.max(0, Math.min(scroll.surface.height - 0.01, offset.y))
      const edge = scroll.view.toGlobal(x, y, local)
      return pick(edge.x, edge.y) === binding
    }
    setFrame(frame)
    result = {
      field,
      view,
      surface,
      label,
      get pressed() { return control.pressed },
      get disabled() { return control.disabled },
      setFrame,
      focus() {
        const binding = bindings.get(surface)
        if (disposed || control.disabled || !binding || !canFocus(binding)) {
          return false
        }
        if (focused !== result) {
          blur()
        }
        focused = result
        field.focus(options.keyboard)
        return field.focused
      },
      blur() {
        if (focused === result) {
          blur()
        }
      },
      setDisabled(value) {
        if (value) {
          result.blur()
        }
        control.setDisabled(value)
      },
      dispose() {
        result.blur()
        field.dispose()
        control.dispose()
      },
    }
    return result
  }
  function modal(frame: UIFrame, opts: UIModalOptions = {}): UIModal {
    live()
    checkFrame(frame)
    cancel()
    const previous = focused?.field.focused ? focused : undefined
    blur()
    const layer = root.group()
    const shade = layer.rect({ width: root.clipRect!.width, height: root.clipRect!.height, color: opts.shade ?? 'rgba(3, 10, 26, 0.76)' })
    const panel = layer.group()
    const body = panel.rect({ width: frame.width, height: frame.height, color: opts.panel ?? '#1b2c49', cornerRadius: opts.radius ?? 16 })
    const inner = panel.group()
    let closed = false
    function setFrame(next: UIFrame) {
      setBox(panel, body, next)
      inner.clipRect = { width: next.width, height: next.height }
      cancel()
    }
    setFrame(frame)
    const dialog: UIModal = {
      content: inner,
      get closed() { return closed },
      setFrame,
      close() {
        if (closed || overlays[overlays.length - 1]?.modal !== dialog) {
          return false
        }
        closed = true
        cancel()
        blur()
        overlays.pop()
        root.removeChild(layer)
        if (!disposed) {
          previous?.focus()
        }
        opts.onClose?.()
        return true
      },
    }
    bindings.set(shade, { activate: opts.dismissOnBackdrop ? dialog.close : blur })
    bindings.set(body, { activate: blur })
    overlays.push({ layer, shade, modal: dialog })
    return dialog
  }
  return {
    root,
    content,
    button,
    input,
    attachScroll,
    modal,
    pointer,
    cancel,
    resize,
    blur,
    get focused() { return focused?.field.focused ? focused : undefined },
    get modalDepth() { return overlays.length },
    wheel(x: number, y: number, delta: number) {
      if (disposed) {
        return false
      }
      const scroll = pick(x, y)?.scroll
      if (scroll) {
        cancel()
        scroll.scrollBy(delta)
      }
      return !!scroll || overlays.length > 0
    },
    dispose() {
      if (disposed) {
        return
      }
      disposed = true
      cancel()
      blur()
      while (overlays.length) {
        overlays[overlays.length - 1]!.modal.close()
      }
      root.removeChild(content)
    },
  }
}

export type GameUI = ReturnType<typeof createGameUI>
