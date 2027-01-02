const materials = ['auto', 'grass', 'sand', 'rock', 'snow'] as const

/** 顶点材质；auto 由渲染时的高度和坡度决定。 */
export type TerrainPaint = typeof materials[number]

/** 以原点为中心的正方形地形，按 Z 行、X 列存放顶点。 */
export interface TerrainGrid {
  readonly size: number
  readonly cellSize: number
  readonly heights: readonly number[]
  readonly paint: readonly TerrainPaint[]
}

/** 世界空间中的水平坐标。 */
export interface GroundPoint {
  readonly x: number
  readonly z: number
}

/** 半径为世界单位 (0, 128]；强度 [0, 1] 表示升降量或混合比例。 */
export interface TerrainBrush {
  readonly mode: 'raise' | 'lower' | 'smooth' | 'flatten' | 'paint'
  readonly radius: number
  readonly strength?: number
  readonly target?: number
  readonly paint?: TerrainPaint
}

const validated = new WeakSet<TerrainGrid>()

function bounded(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && value >= min && value <= max
}

function dimensions(size: unknown, cellSize: unknown) {
  if (!bounded(size, 3, 65) || !Number.isInteger(size) || !bounded(cellSize, 0.25, 2)) {
    throw new RangeError('Invalid terrain dimensions')
  }
}

function snapshot(size: number, cellSize: number, heights: readonly number[], paint: readonly TerrainPaint[]): TerrainGrid {
  const grid = Object.freeze({ size, cellSize, heights: Object.freeze(heights), paint: Object.freeze(paint) })
  validated.add(grid)
  return grid
}

/** 校验并隔离外部数据；仅复用本模块生成的不可变快照。 */
export function readTerrain(input: unknown): TerrainGrid {
  if (!input || typeof input !== 'object') {
    throw new TypeError('Expected terrain grid')
  }
  const grid = input as TerrainGrid
  if (validated.has(grid)) {
    return grid
  }
  const { size, cellSize, heights, paint } = grid
  dimensions(size, cellSize)
  const count = size * size
  if (!Array.isArray(heights) || !Array.isArray(paint) || heights.length !== count || paint.length !== count) {
    throw new RangeError('Expected square terrain layers')
  }
  const samples: number[] = []
  const colors: TerrainPaint[] = []
  for (let i = 0; i < count; i++) {
    const y = heights[i]
    const material = paint[i]
    if (!bounded(y, -8, 8) || !materials.includes(material)) {
      throw new RangeError('Invalid terrain vertex')
    }
    samples.push(y)
    colors.push(material)
  }
  return snapshot(size, cellSize, samples, colors)
}

/** 通过多频海岸线和错落的后山生成岛屿，向正 Z 留出平缓的前滩。 */
export function createIslandTerrain(seed: number, size = 33, cellSize = 0.5): TerrainGrid {
  dimensions(size, cellSize)
  if (!Number.isFinite(seed)) {
    throw new RangeError('Expected finite terrain seed')
  }
  const phase = (seed % 65537) * 2.399963
  const peakX = -0.23 + 0.09 * Math.sin(phase)
  const peakZ = -0.29 + 0.06 * Math.cos(phase)
  const heights: number[] = []
  for (let i = 0; i < size * size; i++) {
    const x = 2 * (i % size) / (size - 1) - 1
    const z = 2 * Math.floor(i / size) / (size - 1) - 1
    const angle = Math.atan2(z, x)
    const coast = 0.79 + 0.075 * Math.sin(3 * angle + phase) + 0.05 * Math.cos(5 * angle - phase) + 0.034 * Math.sin(9 * angle + phase)
    const inland = coast - Math.hypot(x, z)
    const mountain = 2.42 * Math.exp(-17 * (x - peakX) ** 2 - 23 * (z - peakZ) ** 2)
    const ridge = 1.44 * Math.exp(-22 * (x - 0.31) ** 2 - 13 * (z + 0.26) ** 2)
    const folds = 0.11 * Math.sin(15 * x + phase) * Math.cos(11 * z) + 0.05 * Math.cos(28 * z - 17 * x + phase)
    heights.push(inland <= 0 ? Math.max(-1.5, inland * 3) : Math.min(1, inland * 3.8) * (0.64 + mountain + ridge + folds))
  }
  return snapshot(size, cellSize, heights, Array.from({ length: size * size }, () => 'auto' as const))
}

/** 沿高度场碰撞网格的同一条对角线做三角形插值，包含最外圈顶点。 */
export function terrainHeight(grid: TerrainGrid, x: number, z: number): number | undefined {
  const { size, cellSize, heights } = grid
  const half = (size - 1) / 2
  const extent = half * cellSize
  if (!bounded(x, -extent, extent) || !bounded(z, -extent, extent)) {
    return undefined
  }
  const u = x / cellSize + half
  const v = z / cellSize + half
  const col = Math.max(0, Math.min(size - 2, Math.floor(u)))
  const row = Math.max(0, Math.min(size - 2, Math.floor(v)))
  const i = row * size + col
  const dx = u - col
  const dz = v - row
  const right = heights[i + 1]!
  const back = heights[i + size]!
  return dx + dz <= 1
    ? heights[i]! * (1 - dx - dz) + right * dx + back * dz
    : heights[i + size + 1]! * (dx + dz - 1) + right * (1 - dz) + back * (1 - dx)
}

function average({ size, heights }: TerrainGrid, i: number) {
  const x = i % size
  const z = Math.floor(i / size)
  let sum = 0
  let count = 0
  for (let row = Math.max(0, z - 1); row <= Math.min(size - 1, z + 1); row++) {
    for (let col = Math.max(0, x - 1); col <= Math.min(size - 1, x + 1); col++) {
      sum += heights[row * size + col]!
      count++
    }
  }
  return sum / count
}

/** 最多 512 个采样点。按线段连续覆盖，重叠处只取最大权重，不随输入事件频率累积。 */
export function sculptTerrain(grid: TerrainGrid, points: readonly GroundPoint[], brush: TerrainBrush): TerrainGrid {
  const source = readTerrain(grid)
  const { size, cellSize } = source
  const { mode, radius, strength = mode === 'raise' || mode === 'lower' ? 0.25 : 1, paint = 'grass', target } = brush
  if (!['raise', 'lower', 'smooth', 'flatten', 'paint'].includes(mode) || !bounded(radius, 0, 128) || radius === 0
    || !bounded(strength, 0, 1) || !materials.includes(paint) || (target !== undefined && !bounded(target, -8, 8))) {
    throw new RangeError('Invalid terrain brush')
  }
  if (points.length > 512 || points.some(p => !bounded(p.x, -1e6, 1e6) || !bounded(p.z, -1e6, 1e6))) {
    throw new RangeError('Invalid terrain stroke')
  }
  if (!points.length || !strength) {
    return source
  }
  const level = target ?? terrainHeight(source, points[0]!.x, points[0]!.z) ?? 0
  const half = (size - 1) / 2
  const coverage = new Float64Array(size * size)
  for (let k = 0; k < points.length; k++) {
    const a = points[Math.max(0, k - 1)]!
    const b = points[k]!
    const dx = b.x - a.x
    const dz = b.z - a.z
    const length2 = dx * dx + dz * dz
    const left = Math.max(0, Math.ceil((Math.min(a.x, b.x) - radius) / cellSize + half))
    const right = Math.min(size - 1, Math.floor((Math.max(a.x, b.x) + radius) / cellSize + half))
    const top = Math.max(0, Math.ceil((Math.min(a.z, b.z) - radius) / cellSize + half))
    const bottom = Math.min(size - 1, Math.floor((Math.max(a.z, b.z) + radius) / cellSize + half))
    for (let row = top; row <= bottom; row++) {
      for (let col = left; col <= right; col++) {
        const x = (col - half) * cellSize - a.x
        const z = (row - half) * cellSize - a.z
        const t = length2 ? Math.max(0, Math.min(1, (x * dx + z * dz) / length2)) : 0
        const weight = 1 - Math.hypot(x - dx * t, z - dz * t) / radius
        const i = row * size + col
        coverage[i] = Math.max(coverage[i]!, weight)
      }
    }
  }
  let colors: TerrainPaint[] | undefined
  let heights: number[] | undefined
  for (let i = 0; i < coverage.length; i++) {
    const w = coverage[i]!
    if (!w) {
      continue
    }
    if (mode === 'paint') {
      if (source.paint[i] !== paint) {
        colors ??= source.paint.slice()
        colors[i] = paint
      }
      continue
    }
    const y = source.heights[i]!
    const delta = mode === 'smooth' ? average(source, i) - y : mode === 'flatten' ? level - y : mode === 'raise' ? 1 : -1
    const next = Math.max(-8, Math.min(8, y + delta * strength * w * w * (3 - 2 * w)))
    if (next !== y) {
      heights ??= source.heights.slice()
      heights[i] = next
    }
  }
  return heights || colors ? snapshot(size, cellSize, heights ?? source.heights, colors ?? source.paint) : source
}

/** 每个三角形独立持有三个顶点，保留棱线和逐顶点材质编号。 */
export function buildTerrainMesh(grid: TerrainGrid) {
  const { size, cellSize, heights, paint: colors } = readTerrain(grid)
  const count = 6 * (size - 1) ** 2
  const positions = new Float32Array(count * 3)
  const normals = new Float32Array(count * 3)
  const indices = new Uint16Array(count)
  const paint = new Float32Array(count)
  const half = (size - 1) / 2
  let cursor = 0
  function vertex(i: number, nx: number, ny: number, nz: number) {
    const j = cursor * 3
    positions[j] = (i % size - half) * cellSize
    positions[j + 1] = heights[i]!
    positions[j + 2] = (Math.floor(i / size) - half) * cellSize
    normals[j] = nx
    normals[j + 1] = ny
    normals[j + 2] = nz
    indices[cursor] = cursor
    paint[cursor++] = materials.indexOf(colors[i]!)
  }
  function face(a: number, b: number, c: number, nx: number, nz: number) {
    const scale = 1 / Math.hypot(nx, cellSize, nz)
    vertex(a, nx * scale, cellSize * scale, nz * scale)
    vertex(b, nx * scale, cellSize * scale, nz * scale)
    vertex(c, nx * scale, cellSize * scale, nz * scale)
  }
  for (let z = 0; z < size - 1; z++) {
    for (let x = 0; x < size - 1; x++) {
      const i = z * size + x
      const j = i + size + 1
      face(i, i + size, i + 1, heights[i]! - heights[i + 1]!, heights[i]! - heights[i + size]!)
      face(i + 1, i + size, j, heights[i + size]! - heights[j]!, heights[i + 1]! - heights[j]!)
    }
  }
  return { positions, normals, indices, paint }
}
