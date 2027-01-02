import type { IslandClimate, IslandWater } from './environment'
import type { Plant } from './flora'
import type { TerrainGrid } from './terrain'
import { paintPlants, readPlants } from './flora'
import { createIslandTerrain, readTerrain } from './terrain'

export interface IslandProject {
  readonly kind: 'wevu-island'
  readonly version: 1
  readonly seed: number
  readonly terrain: TerrainGrid
  readonly plants: readonly Plant[]
  readonly climate: IslandClimate
  readonly water: IslandWater
}

const valid = new WeakSet<IslandProject>()

function range(n: number, lo: number, hi: number) {
  if (!Number.isFinite(n) || n < lo || n > hi) {
    throw new RangeError(`Expected a number in [${lo}, ${hi}]`)
  }
  return n
}

/** 只接收有版本号的数据，导入时隔离外部可变数组，不读取贴图或脚本。 */
export function readIslandProject(input: unknown): IslandProject {
  if (typeof input === 'string' && input.length > 524288) {
    throw new RangeError('Island project too large')
  }
  const source: IslandProject = typeof input === 'string' ? JSON.parse(input) : input as IslandProject
  if (valid.has(source)) {
    return source
  }
  if (source?.kind !== 'wevu-island' || source.version !== 1 || !Number.isInteger(source.seed) || !source.climate || !source.water) {
    throw new TypeError('Invalid island project')
  }
  const seed = range(source.seed, 0, 0xFFFFFFFF)
  const { weather, hour, daySeconds, wind } = source.climate
  if (!['clear', 'cloudy', 'rain', 'snow', 'fog'].includes(weather) || hour >= 24 || (daySeconds !== 0 && daySeconds < 1)) {
    throw new TypeError('Invalid island climate')
  }
  const climate = Object.freeze({ weather, hour: range(hour, 0, 24), daySeconds: range(daySeconds, 0, 86400), wind: range(wind, 0, 2) })
  const { level, amplitude, speed } = source.water
  const water = Object.freeze({ level: range(level, -8, 8), amplitude: range(amplitude, 0, 0.5), speed: range(speed, 0, 8) })
  const terrain = readTerrain(source.terrain)
  const plants = readPlants(source.plants, terrain)
  const project = Object.freeze({ kind: 'wevu-island', version: 1, seed, climate, water, terrain, plants } as const)
  valid.add(project)
  return project
}

/** 默认场景使用与手动绘制相同的散布规则，导出保存实际坐标而非生成配方。 */
export function createIslandProject(seed = 27): IslandProject {
  if (!Number.isInteger(seed)) {
    throw new RangeError('Invalid island seed')
  }
  const terrain = createIslandTerrain(range(seed, 0, 0xFFFFFFFF))
  let plants: readonly Plant[] = []
  const groves = [[-3.5, 1], [-3.7, -1.7], [2.6, 0.3], [2.8, -2.8], [1.1, 3.6], [-1.1, 2.1], [3.7, 1.5], [-2, 3.3], [0.4, 0.6]] as const
  for (const [i, [x, z]] of groves.entries()) {
    plants = paintPlants(terrain, plants, [{ x, z }], { kind: i < 4 ? 'pine' : i < 7 ? 'broadleaf' : 'grass', radius: 1.75, density: 9 }, (seed + i) >>> 0, 0)
  }
  return readIslandProject({ kind: 'wevu-island', version: 1, seed, terrain, plants, water: { level: 0, amplitude: 0.07, speed: 1.4 }, climate: { hour: 9, weather: 'clear', wind: 0.8, daySeconds: 0 } })
}
