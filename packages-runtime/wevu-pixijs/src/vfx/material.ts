/**
 * 节点 id 非空白，最长 64 个 UTF-16 码元；画布坐标 x、y 均为 0–1。
 * 常量和 RGB 分量须为有限数。加、乘、1−input 和正弦（弧度）仅接受标量。
 * mix 按权重 t（限制在 0–1）从颜色 a 线性过渡到 b。
 */
export type VfxNode = {
  readonly id: string
  readonly x: number
  readonly y: number
} & (
  | { readonly kind: 'age' | 'random' | 'time' }
  | { readonly kind: 'number', readonly value: number }
  | { readonly kind: 'color', readonly value: readonly [number, number, number] }
  | { readonly kind: 'add' | 'multiply', readonly a: string, readonly b: string }
  | { readonly kind: 'invert' | 'sine', readonly input: string }
  | { readonly kind: 'mix', readonly a: string, readonly b: string, readonly t: string }
)

/** 最多 32 个节点，可任意排序；未接入输出的节点也必须满足连线类型且无环。 */
export interface VfxGraph {
  readonly nodes: readonly VfxNode[]
  readonly color: string
  readonly opacity: string
  readonly scale: string
}

type ValueType = 'color' | 'number'

interface Entry {
  node: VfxNode
  type: ValueType
  slot?: number
}

function check(ok: unknown, field: string): asserts ok {
  if (!ok) {
    throw new RangeError(`Invalid VFX material ${field}`)
  }
}

function record(value: unknown): asserts value is Record<string, unknown> {
  check(value && typeof value === 'object' && !Array.isArray(value), 'object')
}

function id(value: unknown): string {
  check(typeof value === 'string' && value.length <= 64 && value.trim(), 'node id')
  return value
}

function finite(value: unknown): number {
  check(typeof value === 'number' && Number.isFinite(value), 'constant')
  return value
}

function unit(value: unknown): value is number {
  return typeof value === 'number' && value >= 0 && value <= 1
}

function copyNode(input: unknown): VfxNode {
  record(input)
  const { kind, x, y } = input
  check(unit(x) && unit(y), 'node position')
  const base = { id: id(input.id), x, y }
  switch (kind) {
    case 'age':
    case 'random':
    case 'time':
      return Object.freeze({ ...base, kind })
    case 'number':
      return Object.freeze({ ...base, kind, value: finite(input.value) })
    case 'color': {
      const rgb = input.value
      check(Array.isArray(rgb) && rgb.length === 3, 'RGB')
      const value = Object.freeze([finite(rgb[0]), finite(rgb[1]), finite(rgb[2])] as const)
      return Object.freeze({ ...base, kind, value })
    }
    case 'add':
    case 'multiply':
      return Object.freeze({ ...base, kind, a: id(input.a), b: id(input.b) })
    case 'invert':
    case 'sine':
      return Object.freeze({ ...base, kind, input: id(input.input) })
    case 'mix':
      return Object.freeze({ ...base, kind, a: id(input.a), b: id(input.b), t: id(input.t) })
    default:
      throw new RangeError('Invalid VFX material node kind')
  }
}

function clamp(value: number) {
  return Math.min(1, Math.max(0, value))
}

// 有限操作数相加或相乘仍可能溢出，保留符号并避免下游出现 sin(∞) 或 0 × ∞。
function saturate(value: number) {
  return Math.max(-Number.MAX_VALUE, Math.min(Number.MAX_VALUE, value))
}

/**
 * 编译并冻结材质图，按依赖顺序复用数值槽，不改变编辑器中的节点顺序。
 * sample 接受 0–1 的寿命进度、0–1 的随机值和以秒计的时间，
 * 从 offset 起连续写入 RGB、透明度（均为 0–1）和缩放（0–4）。
 */
export function compileVfxMaterial(input: unknown) {
  record(input)
  check(Array.isArray(input.nodes) && input.nodes.length <= 32, 'node count')
  const nodes = Object.freeze(Array.from(input.nodes, copyNode))
  const graph: VfxGraph = Object.freeze({ nodes, color: id(input.color), opacity: id(input.opacity), scale: id(input.scale) })
  const entries = new Map<string, Entry>()
  for (const node of nodes) {
    check(!entries.has(node.id), `duplicate node ${node.id}`)
    const type = node.kind === 'color' || node.kind === 'mix' ? 'color' : 'number'
    entries.set(node.id, { node, type })
  }

  // 前三个槽由采样参数共享，每个计算节点最多占用三个连续槽。
  const values = new Float64Array(3 + 3 * nodes.length)
  let next = 3
  const steps: (() => void)[] = []

  function resolve(key: string, type: ValueType): number {
    const entry = entries.get(key)
    check(entry, `missing node ${key}`)
    check(entry.type === type, `expected ${type} at ${key}`)
    check(entry.slot !== -1, `cycle at ${key}`)
    if (entry.slot !== undefined) {
      return entry.slot
    }
    const { node } = entry
    if (node.kind === 'age') {
      return 0
    }
    if (node.kind === 'random') {
      return 1
    }
    if (node.kind === 'time') {
      return 2
    }
    entry.slot = -1
    const dst = next
    next += type === 'color' ? 3 : 1
    switch (node.kind) {
      case 'number':
        values[dst] = node.value
        break
      case 'color':
        values.set(node.value, dst)
        break
      case 'add':
      case 'multiply': {
        const a = resolve(node.a, 'number')
        const b = resolve(node.b, 'number')
        steps.push(node.kind === 'add'
          ? () => { values[dst] = saturate(values[a] + values[b]) }
          : () => { values[dst] = saturate(values[a] * values[b]) })
        break
      }
      case 'invert':
      case 'sine': {
        const src = resolve(node.input, 'number')
        steps.push(node.kind === 'invert'
          ? () => { values[dst] = 1 - values[src] }
          : () => { values[dst] = Math.sin(values[src]) })
        break
      }
      case 'mix': {
        const a = resolve(node.a, 'color')
        const b = resolve(node.b, 'color')
        const t = resolve(node.t, 'number')
        steps.push(() => {
          const weight = clamp(values[t])
          for (let i = 0; i < 3; i++) {
            values[dst + i] = saturate((1 - weight) * values[a + i] + weight * values[b + i])
          }
        })
        break
      }
    }
    entry.slot = dst
    return dst
  }

  const rgb = resolve(graph.color, 'color')
  const opacity = resolve(graph.opacity, 'number')
  const scale = resolve(graph.scale, 'number')
  // 游离子图同样校验，但不进入粒子采样循环。
  const count = steps.length
  for (const { node, type } of entries.values()) {
    resolve(node.id, type)
  }
  steps.length = count

  function sample(age: number, random: number, time: number, out: Float32Array, offset = 0): void {
    check(unit(age) && unit(random) && Number.isFinite(time), 'sample input')
    check(out instanceof Float32Array && Number.isInteger(offset) && offset >= 0 && offset + 5 <= out.length, 'sample output')
    values[0] = age
    values[1] = random
    values[2] = time
    for (let i = 0; i < count; i++) {
      steps[i]()
    }
    out[offset] = clamp(values[rgb])
    out[offset + 1] = clamp(values[rgb + 1])
    out[offset + 2] = clamp(values[rgb + 2])
    out[offset + 3] = clamp(values[opacity])
    out[offset + 4] = Math.min(4, Math.max(0, values[scale]))
  }

  return Object.freeze({ graph, sample, typeOf: (key: string) => entries.get(key)?.type })
}
