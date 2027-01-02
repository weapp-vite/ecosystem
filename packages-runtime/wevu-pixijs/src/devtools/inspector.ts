/** 数值由游戏实时提供。未提供 write 即只读；step 只用于界面微调，不限制输入精度。 */
export interface DebugField {
  readonly key: string
  readonly label: string
  readonly min: number
  readonly max: number
  readonly step: number
  read: () => number
  write?: (value: number) => void
}

/** 按绘制顺序注册，parent 只描述树形关系，hit 使用场景坐标。 */
export interface DebugNode {
  readonly id: string
  readonly label: string
  readonly parent?: string
  readonly fields?: readonly DebugField[]
  hit?: (x: number, y: number) => boolean
}

interface Entry {
  node: DebugNode
  depth: number
  fields?: Map<string, DebugField>
}

interface Edit {
  node: DebugNode
  field: DebugField
  before: number
  after: number
}

// min/max 约束用户输入，碰撞反射等运行时变化不受输入控件范围限制。
function liveValue(field: DebugField) {
  const value = field.read()
  if (!Number.isFinite(value)) {
    throw new RangeError(`Invalid live value for ${field.key}`)
  }
  return value
}
function checkValue(field: DebugField, value: number) {
  if (!Number.isFinite(value) || value < field.min || value > field.max) {
    throw new RangeError(`Invalid debug value for ${field.key}`)
  }
  return value
}

function indexScene(nodes: readonly DebugNode[]) {
  const byId = new Map<string, Entry>()
  const children = new Map<string | undefined, Entry[]>()
  const hits: DebugNode[] = []
  // 逆序入栈，既保留同级节点的声明顺序，也让拾取从最上层开始。
  for (let i = nodes.length - 1; i >= 0; i--) {
    const node = nodes[i]!
    const { id, parent } = node
    if (!id.trim() || byId.has(id)) {
      throw new RangeError(`Invalid or duplicate debug node: ${id}`)
    }
    const entry: Entry = { node, depth: 0 }
    if (node.fields?.length) {
      entry.fields = new Map()
      for (const field of node.fields) {
        const { key, min, max, step } = field
        if (
          !key.trim()
          || entry.fields.has(key)
          || !Number.isFinite(min)
          || !Number.isFinite(max)
          || min > max
          || !Number.isFinite(step)
          || step <= 0
        ) {
          throw new RangeError(`Invalid or duplicate debug field: ${id}.${key}`)
        }
        entry.fields.set(key, field)
      }
    }
    byId.set(id, entry)
    if (node.hit) {
      hits.push(node)
    }
    const siblings = children.get(parent)
    if (siblings) {
      siblings.push(entry)
    }
    else {
      children.set(parent, [entry])
    }
  }

  const order: Entry[] = []
  const stack = children.get(undefined) ?? []
  while (stack.length) {
    const entry = stack.pop()!
    order.push(entry)
    const group = children.get(entry.node.id)
    if (group) {
      for (const child of group) {
        child.depth = entry.depth + 1
        stack.push(child)
      }
    }
  }
  // 每个节点最多有一个父节点，因此从根不可达的节点必有缺失或成环的祖先。
  if (order.length !== byId.size) {
    throw new RangeError('Missing parent or cycle in debug scene')
  }
  return { byId, order, hits }
}

/**
 * 按 id 保留选择；刷新后仅保留节点和字段对象均未替换的编辑记录。
 * 撤销和重做选中被修改的节点，只恢复该字段的编辑前后值，不回滚游戏时间。
 */
export function createSceneInspector(nodes: readonly DebugNode[], historyLimit = 40) {
  if (!Number.isSafeInteger(historyLimit) || historyLimit < 0) {
    throw new RangeError('Expected a non-negative debug history limit')
  }
  let scene = indexScene(nodes)
  let selected: Entry | undefined
  let disposed = false
  const undo: Edit[] = []
  const redo: Edit[] = []
  let busy = false

  function checkIdle() {
    if (busy) {
      throw new Error('Cannot re-enter the scene inspector from a game callback')
    }
  }

  // 回调期间不能替换绑定或改写历史，否则一次编辑可能跨越两个场景。
  function guarded<Args extends unknown[], Result>(action: (...args: Args) => Result) {
    return (...args: Args) => {
      checkIdle()
      busy = true
      try {
        return action(...args)
      }
      finally {
        busy = false
      }
    }
  }

  function prune(stack: Edit[]) {
    let kept = 0
    for (const edit of stack) {
      const entry = scene.byId.get(edit.node.id)
      if (entry?.node === edit.node && entry.fields?.get(edit.field.key) === edit.field) {
        stack[kept++] = edit
      }
    }
    stack.length = kept
  }

  function restore(from: Edit[], to: Edit[], side: 'before' | 'after') {
    const edit = from[from.length - 1]
    if (!edit) {
      return false
    }
    edit.field.write!(edit[side])
    from.pop()
    to.push(edit)
    selected = scene.byId.get(edit.node.id)
    return true
  }

  return {
    get selected() { return selected?.node.id },
    get canUndo() { return undo.length > 0 },
    get canRedo() { return redo.length > 0 },
    replace(next: readonly DebugNode[]) {
      checkIdle()
      if (disposed) {
        throw new Error('Scene inspector is disposed')
      }
      scene = indexScene(next)
      selected = selected && scene.byId.get(selected.node.id)
      prune(undo)
      prune(redo)
    },
    select(id: string) {
      checkIdle()
      const entry = scene.byId.get(id)
      if (!entry) {
        throw new RangeError(`Unknown debug node: ${id}`)
      }
      selected = entry
    },
    pick: guarded((x: number, y: number) => {
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        throw new RangeError('Expected finite scene coordinates')
      }
      for (const node of scene.hits) {
        if (node.hit!(x, y)) {
          selected = scene.byId.get(node.id)
          return node.id
        }
      }
    }),
    tree() {
      return scene.order.map(entry => ({
        id: entry.node.id,
        label: entry.node.label,
        depth: entry.depth,
        selected: entry === selected,
      }))
    },
    fields: guarded(() => {
      if (!selected?.fields) {
        return []
      }
      return Array.from(selected.fields.values(), field => ({
        key: field.key,
        label: field.label,
        value: liveValue(field),
        min: field.min,
        max: field.max,
        step: field.step,
        writable: !!field.write,
      }))
    }),
    set: guarded((key: string, value: number) => {
      const field = selected?.fields?.get(key)
      if (!selected || !field?.write) {
        throw new RangeError(`Unknown or read-only debug field: ${key}`)
      }
      checkValue(field, value)
      const before = liveValue(field)
      if (before === value) {
        return
      }
      field.write(value)
      redo.length = 0
      if (historyLimit) {
        undo.push({ node: selected.node, field, before, after: value })
        if (undo.length > historyLimit) {
          undo.shift()
        }
      }
    }),
    undo: guarded(() => restore(undo, redo, 'before')),
    redo: guarded(() => restore(redo, undo, 'after')),
    dispose() {
      checkIdle()
      disposed = true
      selected = undefined
      scene.byId.clear()
      scene.order.length = 0
      scene.hits.length = 0
      undo.length = 0
      redo.length = 0
    },
  }
}
