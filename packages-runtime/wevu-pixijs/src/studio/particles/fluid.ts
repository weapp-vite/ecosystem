import type { XYZ } from '../../3d/rotationTypes'
import type { ParticleOptions3D, ParticleSimulation3D } from './step'
import { add, difference, dot, set } from '../../3d/rigidMath'
import { buffers, particles, standalone } from './step'

export interface FluidOptions3D extends ParticleOptions3D {
  /** 邻域半径 h，也是空间网格的格宽。 */
  smoothingRadius: number
  /** 无量纲静止密度（含自身的 1），默认 1.25。 */
  restDensity?: number
  /** 超出静止密度后的排斥强度，非负，默认 600。 */
  stiffness?: number
  /** 邻域速度扩散率，非负，默认 6；每步最多扩散一半速度（上限 30）。 */
  viscosity?: number
}

export interface Fluid3D extends ParticleSimulation3D {
  /** 当前位置的密度，半径内每粒贡献 (1 - r/h)²，自身贡献 1。 */
  readonly densities: Readonly<Float64Array>
  /** 当前位置的非负压力，等于刚度乘以超出静止密度的部分。 */
  readonly pressures: Readonly<Float64Array>
}

type Pair = (i: number, j: number, delta: XYZ, distance: number, weight: number) => void

// 固定大小哈希桶 + 逆序单链表。逐格核对坐标，哈希碰撞不会重复计入邻居。
function spatialGrid(positions: XYZ[], h: number) {
  const count = positions.length
  const heads = new Int32Array(2 ** Math.ceil(Math.log2(4 * count)))
  const next = new Int32Array(count)
  const x = new Int32Array(count)
  const y = new Int32Array(count)
  const z = new Int32Array(count)
  const delta: XYZ = [0, 0, 0]
  function bucket(a: number, b: number, c: number) {
    return (Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791)) & (heads.length - 1)
  }
  function rebuild() {
    heads.fill(-1)
    for (let i = 0; i < count; i++) {
      const p = positions[i]!
      x[i] = Math.floor(p[0] / h)
      y[i] = Math.floor(p[1] / h)
      z[i] = Math.floor(p[2] / h)
      const key = bucket(x[i]!, y[i]!, z[i]!)
      next[i] = heads[key]!
      heads[key] = i
    }
  }
  function pairs(visit: Pair) {
    for (let i = 0; i < count; i++) {
      for (let dx = -1; dx <= 1; dx++) {
        const a = (x[i]! + dx) | 0
        for (let dy = -1; dy <= 1; dy++) {
          const b = (y[i]! + dy) | 0
          for (let dz = -1; dz <= 1; dz++) {
            const c = (z[i]! + dz) | 0
            for (let j = heads[bucket(a, b, c)]!; j > i; j = next[j]!) {
              if (x[j] !== a || y[j] !== b || z[j] !== c) {
                continue
              }
              difference(delta, positions[i]!, positions[j]!)
              const squared = dot(delta, delta)
              if (squared < h * h) {
                const distance = Math.sqrt(squared)
                visit(i, j, delta, distance, 1 - distance / h)
              }
            }
          }
        }
      }
    }
  }
  return { rebuild, pairs }
}

export function fluid(options: FluidOptions3D, dt: number) {
  const { smoothingRadius: h, restDensity = 1.25, stiffness = 600, viscosity = 6 } = options
  if (!(h > 0 && h * h > 0 && restDensity >= 1 && stiffness >= 0 && viscosity >= 0 && Number.isFinite(h * h + restDensity + stiffness + viscosity))) {
    throw new RangeError('Invalid fluid parameters')
  }
  const { positions, velocities, run } = particles(options, dt)
  const count = positions.length
  const grid = spatialGrid(positions, h)
  const densities = new Float64Array(count)
  const pressures = new Float64Array(count)
  const forces = buffers(count)
  const relative: XYZ = [0, 0, 0]
  const diffusion = Math.min(viscosity, 0.5 / dt)

  function contribute(i: number, j: number, _delta: XYZ, _distance: number, weight: number) {
    densities[i] = densities[i]! + weight * weight
    densities[j] = densities[j]! + weight * weight
  }
  function refresh() {
    grid.rebuild()
    densities.fill(1)
    grid.pairs(contribute)
    for (let i = 0; i < count; i++) {
      pressures[i] = stiffness * Math.max(0, densities[i]! - restDensity)
    }
  }
  function interact(i: number, j: number, delta: XYZ, distance: number, weight: number) {
    const di = densities[i]!
    const dj = densities[j]!
    const pressure = h * (pressures[i]! + pressures[j]!) * weight / (di * dj)
    // 重合时没有几何法线，按粒子下标确定分离方向，避免随机扰动和除零。
    if (!distance) {
      set(delta, 0, 0, 0)
      delta[(i + j) % 3] = 1
    }
    const scale = pressure / (distance || 1)
    difference(relative, velocities[j]!, velocities[i]!)
    const drag = diffusion * weight * weight / Math.max(di, dj)
    add(forces[i]!, delta, scale)
    add(forces[j]!, delta, -scale)
    add(forces[i]!, relative, drag)
    add(forces[j]!, relative, -drag)
  }
  function accelerate() {
    for (let i = 0; i < count; i++) {
      forces[i]!.fill(0)
    }
    grid.pairs(interact)
    for (let i = 0; i < count; i++) {
      add(velocities[i]!, forces[i]!, dt)
    }
  }
  return run({ accelerate, refresh, maxSpeed: 0.4 * h / dt }, { densities, pressures })
}

/** 等质量粒子的弱可压缩水体。成对累加压力和黏性冲量，每步位移最多 0.4h。 */
export function createFluid3D(options: FluidOptions3D): Fluid3D {
  return standalone(fluid(options, 1 / 60))
}
