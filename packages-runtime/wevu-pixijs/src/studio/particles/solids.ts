import type { XYZ } from '../../3d/rotationTypes'
import type { ParticleOptions3D, ParticleSimulation3D } from './step'
import { add, cross, difference, dot, set } from '../../3d/rigidMath'
import { checkIndex, particles, standalone } from './step'

interface SolidOptions extends ParticleOptions3D {
  /** 固定在初始位置的粒子下标。 */
  pinned?: readonly number[]
  /** 每个固定步的投影次数，1 到 32，默认 6。 */
  iterations?: number
  /** 每轮恢复边长的比例，范围 0 到 1。 */
  stiffness?: number
}

export interface ClothOptions3D extends SolidOptions {
  /** positions 按行排列，至少两行两列；横、纵、对角和跨一格的边均从初态取长。 */
  columns: number
  /** 跨格弯曲约束的刚度，默认 0.08，设为 0 可自由折叠。 */
  bending?: number
}

export interface SoftBodyOptions3D extends SolidOptions {
  /** 四面体体网格，每项为四个顶点下标，允许各单元独立选择绕序。 */
  tetrahedra: readonly (readonly [number, number, number, number])[]
  /** 每轮恢复有向体积的比例，范围 0 到 1，默认 1。 */
  volumeStiffness?: number
}

export interface SoftBody3D extends ParticleSimulation3D {
  /** 初始各单元体积之和。 */
  readonly restVolume: number
  /** 当前各单元体积之和，按需计算。 */
  readonly volume: number
}

function stiffness(value: number) {
  if (!(value >= 0 && value <= 1)) {
    throw new RangeError('Expected stiffness between 0 and 1')
  }
  return value
}

function solid(options: SolidOptions, dt: number) {
  const { iterations = 6 } = options
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > 32) {
    throw new RangeError('Expected 1 to 32 constraint iterations')
  }
  const { positions, weights, run } = particles(options, dt, options.pinned)
  const edges: { a: XYZ, b: XYZ, length: number, wa: number, wb: number }[] = []
  const delta: XYZ = [0, 0, 0]
  function edge(i: number, j: number, strength: number) {
    const a = positions[i]!
    const b = positions[j]!
    const wi = weights[i]!
    const wj = weights[j]!
    if (!strength || !(wi + wj)) {
      return
    }
    difference(delta, b, a)
    const length = Math.sqrt(dot(delta, delta))
    if (!length || !Number.isFinite(length)) {
      throw new RangeError('Expected a finite nonzero rest length')
    }
    const scale = strength / (wi + wj)
    edges.push({ a, b, length, wa: scale * wi, wb: scale * wj })
  }
  function projectEdges() {
    for (let i = 0; i < edges.length; i++) {
      const { a, b, length, wa, wb } = edges[i]!
      difference(delta, b, a)
      const distance = Math.sqrt(dot(delta, delta))
      if (!distance) {
        set(delta, 1, 0, 0)
      }
      const correction = (distance - length) / (distance || 1)
      add(a, delta, correction * wa)
      add(b, delta, -correction * wb)
    }
  }
  return { positions, weights, edge, projectEdges, run, iterations }
}

export function cloth(options: ClothOptions3D, dt: number) {
  const { columns } = options
  const count = options.positions.length
  if (!Number.isInteger(columns) || columns < 2 || count < columns * 2 || count % columns !== 0) {
    throw new RangeError('Expected a rectangular cloth grid')
  }
  const stretch = stiffness(options.stiffness ?? 0.9)
  const bend = stiffness(options.bending ?? 0.08)
  const { edge, projectEdges, run, iterations } = solid(options, dt)
  for (let i = 0; i < count; i++) {
    const column = i % columns
    if (column) {
      edge(i, i - 1, stretch)
      if (i >= columns) {
        edge(i, i - columns - 1, stretch * 0.5)
        edge(i - 1, i - columns, stretch * 0.5)
      }
    }
    if (i >= columns) {
      edge(i, i - columns, stretch)
    }
    if (column > 1) {
      edge(i, i - 2, bend)
    }
    if (i >= columns * 2) {
      edge(i, i - columns * 2, bend)
    }
  }
  return run({ iterations, project: projectEdges }, {})
}

/** 创建可任意摆放的三维布料，按初始网格约束拉伸、剪切和弯曲。 */
export function createCloth3D(options: ClothOptions3D): ParticleSimulation3D {
  return standalone(cloth(options, 1 / 60))
}

export function softBody(options: SoftBodyOptions3D, dt: number) {
  const stretch = stiffness(options.stiffness ?? 0.15)
  const preserve = stiffness(options.volumeStiffness ?? 1)
  const { positions, weights, edge, projectEdges, run, iterations } = solid(options, dt)
  const count = positions.length
  const pairs = new Set<number>()
  const ab: XYZ = [0, 0, 0]
  const ac: XYZ = [0, 0, 0]
  const ad: XYZ = [0, 0, 0]
  const ga: XYZ = [0, 0, 0]
  const gb: XYZ = [0, 0, 0]
  const gc: XYZ = [0, 0, 0]
  const gd: XYZ = [0, 0, 0]
  // 行列式为体积的六倍；投影和梯度沿用同一比例，免去逐项除法。
  function determinant(a: XYZ, b: XYZ, c: XYZ, d: XYZ) {
    difference(ab, b, a)
    difference(ac, c, a)
    difference(ad, d, a)
    cross(gb, ac, ad)
    return dot(ab, gb)
  }
  if (!options.tetrahedra.length) {
    throw new RangeError('Expected at least one tetrahedron')
  }
  let restVolume = 0
  const cells = options.tetrahedra.map((cell) => {
    for (let i = 0; i < 4; i++) {
      const u = cell[i]!
      checkIndex(u, count)
      for (let j = 0; j < i; j++) {
        const v = cell[j]!
        const key = Math.min(u, v) * count + Math.max(u, v)
        if (!pairs.has(key)) {
          edge(u, v, stretch)
          pairs.add(key)
        }
      }
    }
    const [i, j, k, l] = cell
    const a = positions[i]!
    const b = positions[j]!
    const c = positions[k]!
    const d = positions[l]!
    const rest = determinant(a, b, c, d)
    if (!rest || !Number.isFinite(rest)) {
      throw new RangeError('Degenerate tetrahedron')
    }
    restVolume += Math.abs(rest) / 6
    const limit = Math.cbrt(Math.abs(rest))
    return { a, b, c, d, rest, limit, wa: weights[i]!, wb: weights[j]!, wc: weights[k]!, wd: weights[l]! }
  })
  function project() {
    projectEdges()
    for (let i = 0; i < cells.length; i++) {
      const { a, b, c, d, rest, limit, wa, wb, wc, wd } = cells[i]!
      const error = rest - determinant(a, b, c, d)
      cross(gc, ad, ab)
      cross(gd, ab, ac)
      set(ga, -gb[0] - gc[0] - gd[0], -gb[1] - gc[1] - gd[1], -gb[2] - gc[2] - gd[2])
      const norm = wa * dot(ga, ga) + wb * dot(gb, gb) + wc * dot(gc, gc) + wd * dot(gd, gd)
      if (norm) {
        // 单元接近压成一点时梯度趋零，把单轮修正限制在初始特征长度内。
        const target = preserve * error
        const lambda = target * target > limit * limit * norm ? Math.sign(target) * limit / Math.sqrt(norm) : target / norm
        add(a, ga, lambda * wa)
        add(b, gb, lambda * wb)
        add(c, gc, lambda * wc)
        add(d, gd, lambda * wd)
      }
    }
  }
  return run({ iterations, project: preserve ? project : projectEdges }, {
    restVolume,
    get volume() {
      let total = 0
      for (let i = 0; i < cells.length; i++) {
        const { a, b, c, d } = cells[i]!
        total += Math.abs(determinant(a, b, c, d)) / 6
      }
      return total
    },
  })
}

/** 以共享边保持形状，以每个四面体的有向体积抵抗局部压缩和翻转。 */
export function createSoftBody3D(options: SoftBodyOptions3D): SoftBody3D {
  return standalone(softBody(options, 1 / 60))
}
