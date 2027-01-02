/** 同一 UI 图层中的绝对逻辑坐标和尺寸，不含像素倍率。 */
export interface UIFrame {
  x: number
  y: number
  width: number
  height: number
}

/** 子项的主轴尺寸是基础值，未指定时为零；剩余空间按 grow 权重追加。 */
export interface UILayout {
  width?: number
  height?: number
  grow?: number
  /** 子项默认从上到下排列。 */
  direction?: 'row' | 'column'
  padding?: number
  gap?: number
  /** 默认 stretch，仅拉伸未指定交叉轴尺寸的子项；其他对齐方式下未指定的尺寸为零。 */
  align?: 'start' | 'center' | 'end' | 'stretch'
  /** 默认 start；没有子项参与增长时分配主轴余量。 */
  justify?: 'start' | 'center' | 'end' | 'space-between'
  children?: readonly UILayout[]
  apply?: (frame: UIFrame) => void
}

function checkSize(value: number | undefined, name: string): void {
  if (value !== undefined && (!Number.isFinite(value) || value < 0)) {
    throw new RangeError(`UI layout ${name} must be non-negative and finite`)
  }
}

function checkNode(node: UILayout): void {
  if (!node || typeof node !== 'object' || Array.isArray(node)) {
    throw new TypeError('UI layout node must be an object')
  }
  const { direction, align, justify, children, apply } = node
  checkSize(node.width, 'width')
  checkSize(node.height, 'height')
  checkSize(node.grow, 'grow')
  checkSize(node.padding, 'padding')
  checkSize(node.gap, 'gap')
  if (direction !== undefined && direction !== 'row' && direction !== 'column') {
    throw new TypeError('Invalid UI layout direction')
  }
  if (align !== undefined && align !== 'start' && align !== 'center' && align !== 'end' && align !== 'stretch') {
    throw new TypeError('Invalid UI layout align')
  }
  if (justify !== undefined && justify !== 'start' && justify !== 'center' && justify !== 'end' && justify !== 'space-between') {
    throw new TypeError('Invalid UI layout justify')
  }
  if (children !== undefined && !Array.isArray(children)) {
    throw new TypeError('UI layout children must be an array')
  }
  if (apply !== undefined && typeof apply !== 'function') {
    throw new TypeError('UI layout apply must be a function')
  }
}

function offset(space: number, alignment: UILayout['align'] | UILayout['justify']): number {
  if (alignment === 'center') {
    return space / 2
  }
  return alignment === 'end' ? space : 0
}

/**
 * 根节点占满传入的 frame。整棵树计算成功后才按父子顺序调用 apply，每次传入独立的绝对坐标。
 * 小屏下各轴内边距最多占该轴的一半；主轴先缩小间距，再等比缩小基础尺寸，交叉轴尺寸不超过可用空间。
 */
export function layoutUI(frame: UIFrame, root: UILayout): void {
  checkNode(root)
  const ancestors = new Set<UILayout>()
  const updates: { apply: (frame: UIFrame) => void, frame: UIFrame }[] = []

  function place(node: UILayout, x: number, y: number, width: number, height: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(width) || !Number.isFinite(height)
      || width < 0 || height < 0 || !Number.isFinite(x + width) || !Number.isFinite(y + height)) {
      throw new RangeError('UI frame must have finite coordinates and non-negative finite dimensions')
    }
    const { apply, children, padding = 0, align = 'stretch', justify } = node
    if (apply) {
      updates.push({ apply, frame: { x, y, width, height } })
    }
    if (!children?.length) {
      return
    }
    if (ancestors.has(node)) {
      throw new TypeError('UI layout contains a cycle')
    }
    ancestors.add(node)
    const row = node.direction === 'row'
    const mainSize = row ? 'width' : 'height'
    const crossSize = row ? 'height' : 'width'
    let base = 0
    let weight = 0
    for (const child of children) {
      checkNode(child)
      base += child[mainSize] ?? 0
      weight += child.grow ?? 0
    }
    if (!Number.isFinite(base) || !Number.isFinite(weight)) {
      throw new RangeError('UI layout size and grow totals must be finite')
    }

    const main = row ? width : height
    const cross = row ? height : width
    const inset = Math.min(padding, main / 2)
    const side = Math.min(padding, cross / 2)
    const available = main - inset * 2
    const breadth = cross - side * 2
    const gaps = children.length - 1
    const extra = Math.max(0, available - base)
    let gap = gaps ? Math.min(node.gap ?? 0, extra / gaps) : 0
    const free = Math.max(0, extra - gap * gaps)
    const scale = base > available ? available / base : 1
    let cursor = (row ? x : y) + inset
    if (!weight) {
      cursor += offset(free, justify)
      if (justify === 'space-between' && gaps) {
        gap += free / gaps
      }
    }
    for (const child of children) {
      const size = (child[mainSize] ?? 0) * scale + (weight ? ((child.grow ?? 0) / weight) * free : 0)
      const span = Math.min(breadth, child[crossSize] ?? (align === 'stretch' ? breadth : 0))
      const edge = (row ? y : x) + side + offset(breadth - span, align)
      if (row) {
        place(child, cursor, edge, size, span)
      }
      else {
        place(child, edge, cursor, span, size)
      }
      cursor += size + gap
    }
    ancestors.delete(node)
  }

  place(root, frame.x, frame.y, frame.width, frame.height)
  for (const { apply, frame } of updates) {
    apply(frame)
  }
}
