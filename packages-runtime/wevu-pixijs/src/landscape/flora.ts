import type { GroundPoint, TerrainGrid } from './terrain'
import { readTerrain, terrainHeight } from './terrain'

/** 植被笔刷可种植的种类。 */
export type PlantKind = 'pine' | 'broadleaf' | 'grass'

/** 仅保存平面位置、统一缩放和弧度朝向，根部高度跟随地形。 */
export interface Plant extends GroundPoint {
  readonly kind: PlantKind
  readonly scale: number
  readonly yaw: number
}

const limit = 384
const turn = Math.PI * 2
const footprint = { pine: 0.43, broadleaf: 0.56, grass: 0.19 }
const snapshots = new WeakMap<readonly Plant[], number>()

function isKind(kind: unknown): kind is PlantKind {
  return kind === 'pine' || kind === 'broadleaf' || kind === 'grass'
}

function inBounds(point: unknown, extent: number): point is GroundPoint {
  if (!point || typeof point !== 'object' || Array.isArray(point)) {
    return false
  }
  const { x, z } = point as GroundPoint
  return Number.isFinite(x) && Math.abs(x) <= extent && Number.isFinite(z) && Math.abs(z) <= extent
}

function snapshot(plants: Plant[], extent: number) {
  snapshots.set(plants, extent)
  return Object.freeze(plants)
}

/** 读取独立的不可变快照；水位和坡度只约束新增实例，不影响已存的坐标。 */
export function readPlants(input: unknown, grid: TerrainGrid): readonly Plant[] {
  const { size, cellSize } = readTerrain(grid)
  const extent = (size - 1) * cellSize / 2
  if (!Array.isArray(input) || input.length > limit) {
    throw new RangeError('Expected an array of at most 384 plants')
  }
  if (snapshots.get(input) === extent) {
    return input
  }
  const plants: Plant[] = []
  for (const plant of input as Plant[]) {
    if (!inBounds(plant, extent) || !isKind(plant.kind) || !Number.isFinite(plant.yaw)
      || !Number.isFinite(plant.scale) || plant.scale < 0.5 || plant.scale > 1.8) {
      throw new RangeError('Invalid plant')
    }
    const { x, z, kind, scale, yaw } = plant
    plants.push(Object.freeze({ x, z, kind, scale, yaw }))
  }
  return snapshot(plants, extent)
}

function covered(plant: Plant, points: readonly GroundPoint[], radius: number) {
  let a = points[0]!
  for (const b of points) {
    const dx = b.x - a.x
    const dz = b.z - a.z
    const length2 = dx * dx + dz * dz
    const t = length2 && Math.max(0, Math.min(1, ((plant.x - a.x) * dx + (plant.z - a.z) * dz) / length2))
    if ((plant.x - a.x - t * dx) ** 2 + (plant.z - a.z - t * dz) ** 2 <= radius * radius) {
      return true
    }
    a = b
  }
  return false
}

function suitable(grid: TerrainGrid, x: number, z: number, water: number) {
  const y = terrainHeight(grid, x, z)
  if (y === undefined || y <= water) {
    return false
  }
  // 分别检查根部两侧的坡度，避免陡峭山脊两边的高度差互相抵消。
  const d = grid.cellSize / 2
  const dx = Math.max(Math.abs((terrainHeight(grid, x - d, z) ?? y) - y), Math.abs((terrainHeight(grid, x + d, z) ?? y) - y))
  const dz = Math.max(Math.abs((terrainHeight(grid, x, z - d) ?? y) - y), Math.abs((terrainHeight(grid, x, z + d) ?? y) - y))
  return dx * dx + dz * dz <= d * d
}

/** 按笔触弧长撒种，首粒落在点击位置。橡皮按连续线段擦除，包括水下的实例。 */
export function paintPlants(
  grid: TerrainGrid,
  plants: readonly Plant[],
  points: readonly GroundPoint[],
  brush: { kind: PlantKind | 'erase', radius: number, density: number },
  seed: number,
  water: number,
): readonly Plant[] {
  const terrain = readTerrain(grid)
  const source = readPlants(plants, terrain)
  const extent = (terrain.size - 1) * terrain.cellSize / 2
  const { kind, radius, density } = brush
  if ((!isKind(kind) && kind !== 'erase') || !Number.isFinite(radius) || radius < 0.25 || radius > 5
    || !Number.isInteger(density) || density < 1 || density > 12 || !Number.isFinite(seed) || !Number.isFinite(water)) {
    throw new RangeError('Invalid plant brush, seed or water level')
  }
  if (!Array.isArray(points) || points.length > 512) {
    throw new RangeError('Expected at most 512 plant stroke points')
  }
  for (const point of points) {
    if (!inBounds(point, extent)) {
      throw new RangeError('Invalid plant stroke point')
    }
  }
  if (!points.length) {
    return source
  }
  if (kind === 'erase') {
    const kept = source.filter(plant => !covered(plant, points, radius))
    return kept.length === source.length ? source : snapshot(kept, extent)
  }
  let state = seed | 0
  function random() {
    state = (state + 0x9E3779B9) | 0
    let bits = Math.imul(state ^ (state >>> 16), 0x21F0AAAD)
    bits = Math.imul(bits ^ (bits >>> 15), 0x735A2D97)
    return ((bits ^ (bits >>> 15)) >>> 0) / 2 ** 32
  }

  let result: Plant[] | undefined
  let distance = 0
  let a = points[0]!
  for (const b of points) {
    const dx = b.x - a.x
    const dz = b.z - a.z
    const length = Math.hypot(dx, dz)
    for (; distance <= length; distance += radius) {
      const t = length ? distance / length : 0
      for (let i = 0; i < density; i++) {
        const existing = result ?? source
        if (existing.length === limit) {
          return result ? snapshot(result, extent) : source
        }
        const r = distance === 0 && i === 0 ? 0 : radius * Math.sqrt(random())
        const angle = random() * turn
        const x = a.x + t * dx + r * Math.cos(angle)
        const z = a.z + t * dz + r * Math.sin(angle)
        const scale = 0.8 + 0.4 * random()
        const yaw = random() * turn
        if (!suitable(terrain, x, z, water)) {
          continue
        }
        const gap = footprint[kind] * scale
        if (existing.some(p => (p.x - x) ** 2 + (p.z - z) ** 2 < (gap + footprint[p.kind] * p.scale) ** 2)) {
          continue
        }
        result ??= source.slice()
        result.push(Object.freeze({ x, z, kind, scale, yaw }))
      }
    }
    distance -= length
    a = b
  }
  return result ? snapshot(result, extent) : source
}

type Vertex = [x: number, y: number, z: number, wind: number]
interface Face {
  vertices: Vertex[]
  nx: number
  ny: number
  nz: number
  r: number
  g: number
  b: number
}

interface Shape {
  faces: Face[]
  vertexCount: number
  indexCount: number
}

// 局部模板只生成一次。每面独立法线，四边形在面内复用顶点。
function createShape(kind: PlantKind): Shape {
  const faces: Face[] = []
  let vertexCount = 0
  let indexCount = 0
  function face(color: number, ...vertices: Vertex[]) {
    const a = vertices[0]!
    const b = vertices[1]!
    const c = vertices[2]!
    const ux = b[0] - a[0]
    const uy = b[1] - a[1]
    const uz = b[2] - a[2]
    const vx = c[0] - a[0]
    const vy = c[1] - a[1]
    const vz = c[2] - a[2]
    const x = uy * vz - uz * vy
    const y = uz * vx - ux * vz
    const z = ux * vy - uy * vx
    const length = Math.hypot(x, y, z)
    faces.push({
      vertices,
      nx: x / length,
      ny: y / length,
      nz: z / length,
      r: (color >> 16) / 255,
      g: ((color >> 8) & 255) / 255,
      b: (color & 255) / 255,
    })
    vertexCount += vertices.length
    indexCount += vertices.length === 3 ? 3 : 6
  }

  function ring(n: number, radius: number, y: number, wind: number, phase = 0, x = 0): Vertex[] {
    return Array.from({ length: n }, (_, i) => {
      const angle = phase + turn * i / n
      return [x + radius * Math.cos(angle), y, radius * Math.sin(angle), wind]
    })
  }

  function band(lower: Vertex[], upper: Vertex[], color: number) {
    for (let i = 0; i < lower.length; i++) {
      const j = (i + 1) % lower.length
      face(color, lower[i]!, upper[i]!, upper[j]!, lower[j]!)
    }
  }

  function crown(rim: Vertex[], bottom: Vertex, tip: Vertex, shadow: number, light: number, upper = rim) {
    for (let i = 0; i < rim.length; i++) {
      const j = (i + 1) % rim.length
      face(shadow, bottom, rim[i]!, rim[j]!)
      face(light, upper[i]!, tip, upper[j]!)
    }
  }

  if (kind === 'grass') {
    for (let i = 0; i < 7; i++) {
      const angle = turn * i / 7
      const reach = i % 2 ? 0.1 : 0.18
      const height = i % 2 ? 0.36 : 0.23
      const tip: Vertex = [reach * Math.cos(angle), height, reach * Math.sin(angle), 1]
      const root = ring(3, 0.044, 0, 0, angle)
      for (const point of root) {
        point[0] += 0.064 * Math.cos(angle)
        point[2] += 0.064 * Math.sin(angle)
      }
      for (let j = 0; j < 3; j++) {
        face(i % 2 ? 0xB3D954 : 0x78B745, root[j]!, tip, root[(j + 1) % 3]!)
      }
    }
  }
  else {
    band(ring(6, 0.091, 0, 0), ring(6, 0.05, 0.9, 0), 0x88573C)
    if (kind === 'pine') {
      crown(ring(7, 0.43, 0.49, 0.12), [0, 0.38, 0, 0], [0, 1.21, 0, 0.55], 0x125240, 0x187153)
      crown(ring(7, 0.36, 0.85, 0.34, 0.42), [0, 0.73, 0, 0.24], [0, 1.51, 0, 0.78], 0x19634E, 0x218D69)
      crown(ring(7, 0.26, 1.18, 0.59, 0.19), [0, 1.09, 0, 0.51], [0, 1.81, 0, 1], 0x227C60, 0x38AD83)
    }
    else {
      const lower = ring(8, 0.465, 0.94, 0.32, 0, -0.08)
      const upper = ring(8, 0.375, 1.31, 0.76, 0, -0.11)
      band(lower, upper, 0x77B749)
      crown(lower, [-0.04, 0.64, 0, 0], [-0.16, 1.56, 0, 1], 0x418A47, 0xA4D75B, upper)
      const side = ring(6, 0.31, 0.83, 0.22, 0.3, 0.245)
      const cap = ring(6, 0.26, 1.08, 0.48, 0.3, 0.27)
      band(side, cap, 0x63AD51)
      crown(side, [0.16, 0.63, 0, 0], [0.31, 1.3, 0, 0.74], 0x38824B, 0x90CD55, cap)
    }
  }
  return { faces, vertexCount, indexCount }
}

const shapes: Partial<Record<PlantKind, Shape>> = {}

/** 合批可见植被；颜色为 sRGB，第四分量为风力权重。每株最多 164 个顶点，满载仍可使用 WebGL 1 的 16 位索引。 */
export function buildPlantMesh(grid: TerrainGrid, plants: readonly Plant[], water: number) {
  if (!Number.isFinite(water)) {
    throw new RangeError('Invalid water level')
  }
  const terrain = readTerrain(grid)
  const source = readPlants(plants, terrain)
  const heights = new Float64Array(source.length)
  let count = 0
  let vertices = 0
  let elements = 0
  for (let i = 0; i < source.length; i++) {
    const { x, z, kind } = source[i]!
    const y = terrainHeight(terrain, x, z)!
    heights[i] = y
    if (y > water) {
      const shape = shapes[kind] ??= createShape(kind)
      vertices += shape.vertexCount
      elements += shape.indexCount
      count++
    }
  }
  const positions = new Float32Array(vertices * 3)
  const normals = new Float32Array(vertices * 3)
  const colors = new Float32Array(vertices * 4)
  const indices = new Uint16Array(elements)
  let vertex = 0
  let offset = 0
  for (let i = 0; i < source.length; i++) {
    const y = heights[i]!
    if (y <= water) {
      continue
    }
    const { x, z, yaw, scale, kind } = source[i]!
    const c = Math.cos(yaw)
    const s = Math.sin(yaw)
    const tint = 0.96 + 0.08 * s
    for (const face of shapes[kind]!.faces) {
      const start = vertex
      const nx = c * face.nx + s * face.nz
      const nz = c * face.nz - s * face.nx
      for (const [u, v, w, wind] of face.vertices) {
        positions[vertex * 3] = x + scale * (c * u + s * w)
        positions[vertex * 3 + 1] = y + scale * v
        positions[vertex * 3 + 2] = z + scale * (c * w - s * u)
        normals[vertex * 3] = nx
        normals[vertex * 3 + 1] = face.ny
        normals[vertex * 3 + 2] = nz
        colors[vertex * 4] = face.r * tint
        colors[vertex * 4 + 1] = face.g * tint
        colors[vertex * 4 + 2] = face.b * tint
        colors[vertex * 4 + 3] = wind
        vertex++
      }
      indices[offset++] = start
      indices[offset++] = start + 1
      indices[offset++] = start + 2
      if (face.vertices.length === 4) {
        indices[offset++] = start
        indices[offset++] = start + 2
        indices[offset++] = start + 3
      }
    }
  }
  return { positions, normals, colors, indices, count }
}
