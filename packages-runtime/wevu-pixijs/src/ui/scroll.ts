import type { Container2D, Rect2D } from '../2d'
import type { UIFrame } from './layout'

/** 纵向滚动视口。偏移量与尺寸均为逻辑单位，子节点挂在 content 下。 */
export interface UIScrollView {
  readonly view: Container2D
  readonly content: Container2D
  /** 位于内容背后的透明拾取面，也覆盖内容不足一屏的空白区域。 */
  readonly surface: Rect2D
  readonly offset: number
  readonly maxOffset: number
  /** 布局、偏移或数据改变后递增，可用于取消旧内容上的按压。 */
  readonly revision: number
  setFrame: (frame: UIFrame) => void
  setContentHeight: (height: number) => void
  scrollTo: (offset: number) => void
  scrollBy: (delta: number) => void
  dispose: () => void
}

/** 行容器由列表定位和复用；绑定时应覆盖上一条数据的显示和交互状态。 */
export interface UIRow {
  bind: (index: number, width: number) => void
  dispose?: () => void
}

/** 定高虚拟列表。通过 scroll 调整视口和偏移，通过 setCount 更新内容高度。 */
export interface UIVirtualList {
  readonly scroll: UIScrollView
  /** 已创建的行数，包含暂时隐藏的复用行。 */
  readonly poolSize: number
  /** 首个可见行，不含预加载行；空视口为 -1。 */
  readonly first: number
  /** 最后一个可见行（含），空视口为 -1。 */
  readonly last: number
  setCount: (count: number) => void
  /** 原地修改数据后重新绑定当前行，包括预加载行。 */
  refresh: () => void
  scrollToIndex: (index: number, align?: 'start' | 'center' | 'end') => void
  dispose: () => void
}

function checkFrame({ x, y, width, height }: UIFrame): void {
  if (!Number.isFinite(x) || !Number.isFinite(y) || width < 0 || height < 0
    || !Number.isFinite(x + width) || !Number.isFinite(y + height)) {
    throw new RangeError('UI frame must have finite coordinates and non-negative finite dimensions')
  }
}

function checkHeight(height: number): void {
  if (!Number.isFinite(height) || height < 0) {
    throw new RangeError('UI content height must be non-negative and finite')
  }
}

class ScrollView implements UIScrollView {
  readonly view: Container2D
  readonly surface: Rect2D
  readonly content: Container2D
  offset = 0
  revision = 0
  private disposed = false

  constructor(
    private readonly parent: Container2D,
    frame: UIFrame,
    private contentHeight: number,
    private readonly layout?: (scroll: UIScrollView, refresh: boolean) => void,
    private readonly release?: (scroll: UIScrollView) => void,
  ) {
    checkFrame(frame)
    checkHeight(contentHeight)
    const { x, y, width, height } = frame
    this.view = parent.group({ x, y, clipRect: { width, height } })
    this.surface = this.view.rect({ width, height, color: '#00000000', pickable: true })
    this.content = this.view.group()
  }

  get maxOffset(): number {
    return Math.max(0, this.contentHeight - this.surface.height)
  }

  setFrame(frame: UIFrame): void {
    checkFrame(frame)
    const { x, y, width, height } = frame
    const { view, surface } = this
    if (view.x === x && view.y === y && surface.width === width && surface.height === height) {
      return
    }
    view.x = x
    view.y = y
    view.clipRect!.width = surface.width = width
    view.clipRect!.height = surface.height = height
    this.update(this.offset)
  }

  setContentHeight(height: number, rowsChanged = false): void {
    checkHeight(height)
    if (rowsChanged || height !== this.contentHeight) {
      this.contentHeight = height
      this.update(this.offset)
    }
  }

  scrollTo(offset: number): void {
    if (Number.isNaN(offset)) {
      throw new RangeError('UI scroll offset must be a number')
    }
    this.update(offset, false)
  }

  scrollBy(delta: number): void {
    this.scrollTo(this.offset + delta)
  }

  private update(offset: number, resized = true): void {
    const next = Math.max(0, Math.min(this.maxOffset, offset))
    if (resized || next !== this.offset) {
      this.offset = next
      this.content.y = -next
      this.invalidate(false)
    }
  }

  invalidate(refresh: boolean): void {
    if (!this.disposed) {
      this.revision++
      this.layout?.(this, refresh)
    }
  }

  dispose(): void {
    if (!this.disposed) {
      this.disposed = true
      this.revision++
      this.parent.removeChild(this.view)
      this.release?.(this)
    }
  }
}

/** 创建纵向滚动视口，绘制和拾取使用同一个局部裁剪框。 */
export function createScrollView(parent: Container2D, frame: UIFrame, contentHeight: number): UIScrollView {
  return new ScrollView(parent, frame, contentHeight)
}

interface RowSlot {
  group: Container2D
  row: UIRow
  index: number
}

function listHeight(count: number, rowHeight: number): number {
  const height = count * rowHeight
  if (!Number.isSafeInteger(count) || count < 0 || !Number.isFinite(height)) {
    throw new RangeError('UI list requires a non-negative integer count and finite content height')
  }
  return height
}

/** 按需创建可见行和上下各 overscan 行（默认一行），滚动时只绑定新进入的行。 */
export function createVirtualList(parent: Container2D, frame: UIFrame, options: {
  count: number
  rowHeight: number
  overscan?: number
  create: (parent: Container2D, scroll: UIScrollView) => UIRow
}): UIVirtualList {
  const { rowHeight, overscan = 1, create } = options
  if (!Number.isFinite(rowHeight) || rowHeight <= 0 || !Number.isSafeInteger(overscan) || overscan < 0) {
    throw new RangeError('UI list requires a positive finite rowHeight and non-negative integer overscan')
  }
  let count = options.count
  let first = -1
  let last = -1
  let start = 0
  let end = 0
  let boundWidth = 0
  const pool: RowSlot[] = []
  const free: RowSlot[] = []

  function release(scroll: UIScrollView): void {
    first = last = -1
    for (const slot of pool) {
      scroll.content.removeChild(slot.group)
      slot.row.dispose?.()
    }
    pool.length = free.length = 0
  }

  function layout(scroll: UIScrollView, refresh: boolean): void {
    const { offset, surface: { width, height } } = scroll
    const visible = width > 0 && height > 0 && offset < count * rowHeight
    first = visible ? Math.floor(offset / rowHeight) : -1
    last = visible ? Math.min(count, Math.ceil((offset + height) / rowHeight)) - 1 : -1
    const from = Math.max(0, first - overscan)
    const to = visible ? Math.min(count, last + 1 + overscan) : 0
    if (!refresh && width === boundWidth && from === start && to === end) {
      return
    }

    // 先回收离开的行，保留重叠区内的节点和交互状态，再补齐新窗口。
    for (const slot of pool) {
      if (slot.index < 0) {
        continue
      }
      if (slot.index < from || slot.index >= to) {
        slot.index = -1
        slot.group.visible = false
        free.push(slot)
      }
      else if (refresh || width !== boundWidth) {
        slot.row.bind(slot.index, width)
      }
    }
    for (let index = from; index < to; index++) {
      if (index >= start && index < end) {
        continue
      }
      let slot = free.pop()
      if (slot) {
        slot.index = index
        slot.group.y = index * rowHeight
        slot.group.visible = true
      }
      else {
        const group = scroll.content.group({ y: index * rowHeight })
        slot = { group, row: create(group, scroll), index }
        pool.push(slot)
      }
      slot.row.bind(index, width)
    }
    start = from
    end = to
    boundWidth = width
  }

  const scroll = new ScrollView(parent, frame, listHeight(count, rowHeight), layout, release)
  try {
    layout(scroll, false)
  }
  catch (error) {
    scroll.dispose()
    throw error
  }
  return {
    scroll,
    get poolSize() { return pool.length },
    get first() { return first },
    get last() { return last },
    setCount(next) {
      const height = listHeight(next, rowHeight)
      const changed = next !== count
      count = next
      scroll.setContentHeight(height, changed)
    },
    refresh() {
      scroll.invalidate(true)
    },
    scrollToIndex(index, align = 'start') {
      if (!Number.isSafeInteger(index)) {
        throw new RangeError('UI list index must be an integer')
      }
      if (count === 0) {
        return
      }
      const top = Math.max(0, Math.min(index, count - 1)) * rowHeight
      const space = scroll.surface.height - rowHeight
      scroll.scrollTo(top - (align === 'center' ? space / 2 : align === 'end' ? space : 0))
    },
    dispose() {
      scroll.dispose()
    },
  }
}
