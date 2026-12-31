import type { XYZ } from '../../3d/rotationTypes'
import type { ParticleOptions3D, ParticleSimulation3D } from './step'
import { add, difference, dot, set } from '../../3d/rigidMath'
import { particleGrid } from './grid'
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

export function fluid(options: FluidOptions3D, dt: number) {
  const { smoothingRadius: h, restDensity = 1.25, stiffness = 600, viscosity = 6 } = options
  if (!(h > 0 && h * h > 0 && restDensity >= 1 && stiffness >= 0 && viscosity >= 0 && Number.isFinite(h * h + restDensity + stiffness + viscosity))) {
    throw new RangeError('Invalid fluid parameters')
  }
  const { positions, velocities, run } = particles(options, dt)
  const count = positions.length
  const grid = particleGrid(positions, h)
  const densities = new Float64Array(count)
  const pressures = new Float64Array(count)
  const forces = buffers(count)
  const relative: XYZ = [0, 0, 0]
  const diffusion = Math.min(viscosity, 0.5 / dt)

  const separation: XYZ = [0, 0, 0]
  function withinKernel(visit: Pair) {
    return (i: number, j: number) => {
      difference(separation, positions[i]!, positions[j]!)
      const squared = dot(separation, separation)
      if (squared < h * h) {
        const distance = Math.sqrt(squared)
        visit(i, j, separation, distance, 1 - distance / h)
      }
    }
  }
  const contribute = withinKernel((i, j, _delta, _distance, weight) => {
    densities[i] = densities[i]! + weight * weight
    densities[j] = densities[j]! + weight * weight
  })
  function refresh() {
    grid.rebuild()
    densities.fill(1)
    grid.pairs(contribute)
    for (let i = 0; i < count; i++) {
      pressures[i] = stiffness * Math.max(0, densities[i]! - restDensity)
    }
  }
  const interact = withinKernel((i, j, delta, distance, weight) => {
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
  })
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
