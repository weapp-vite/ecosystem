import type { Camera3D } from '../3d/types'
import type { IslandClimate, IslandWater } from './environment'
import type { IslandProject } from './project'
import type { GroundPoint, TerrainBrush, TerrainGrid } from './terrain'
import { writeScreenRay } from '../3d/matrices'
import { intersect } from '../studio/spatial/intersection'
import { paintPlants } from './flora'
import { createIslandProject, readIslandProject } from './project'
import { buildTerrainMesh, sculptTerrain } from './terrain'

const cache = new WeakMap<TerrainGrid, ReturnType<typeof buildTerrainMesh>>()

// 拾取与渲染使用同一份 Float32 顶点，弱缓存不会保活撤销历史。
export function islandGeometry(terrain: TerrainGrid) {
  let mesh = cache.get(terrain)
  if (!mesh) {
    mesh = buildTerrainMesh(terrain)
    cache.set(terrain, mesh)
  }
  return mesh
}

/** 方位角与俯角单位为弧度，缩放 0.5–3；观察中心为岛屿中部。 */
export function islandCamera({ terrain, water }: IslandProject, yaw = 0.36, pitch = 0.4, zoom = 1): Camera3D {
  if (!Number.isFinite(yaw) || !(pitch >= 0.12 && pitch <= 1.55 && zoom >= 0.5 && zoom <= 3)) {
    throw new RangeError('Invalid island camera')
  }
  const distance = Math.max(4, (terrain.size - 1) * terrain.cellSize * 0.83) / zoom
  const reach = Math.cos(pitch) * distance
  // 从俯瞰到低角度漫游均让视点位于最高浪峰之上，淹没全岛时不穿进水底。
  const focus = Math.max(0.55, water.level)
  const eye = Math.max(focus + Math.sin(pitch) * distance, water.level + water.amplitude * 2.61 + 0.15)
  return { position: [Math.sin(yaw) * reach, eye, Math.cos(yaw) * reach], target: [0, focus, 0] }
}

/** 使用左上角为原点的视口坐标，忽略水面和树冠，返回最近的真实地表，可编辑浅滩。 */
export function pickIslandTerrain(grid: TerrainGrid, camera: Camera3D, width: number, height: number, x: number, y: number) {
  if (!(Number.isFinite(width + height) && width > 0 && height > 0 && x >= 0 && x <= width && y >= 0 && y <= height)) {
    return null
  }
  const ray = writeScreenRay(undefined, new Float64Array(16), width, height, x, y, camera)
  const t = intersect(ray, { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, islandGeometry(grid), new Float32Array(16), new Float64Array(6), ray.far)
  if (t === ray.far) {
    return null
  }
  const edge = (grid.size - 1) * grid.cellSize / 2
  return { x: Math.max(-edge, Math.min(edge, ray.x + ray.dx * t)), y: ray.y + ray.dy * t, z: Math.max(-edge, Math.min(edge, ray.z + ray.dz * t)) }
}

/** 一次手势只提交一个不可变快照。导入、撤销和重做均为原子操作，编辑失败不丢失原场景。 */
export function createIslandEditor(source: unknown = createIslandProject()) {
  let project = readIslandProject(source)
  const history: IslandProject[] = []
  const redo: IslandProject[] = []
  function commit(next: IslandProject) {
    if (project === next) {
      return false
    }
    const checked = readIslandProject(next)
    if (history.length === 32) {
      history.shift()
    }
    history.push(project)
    project = checked
    redo.length = 0
    return true
  }
  function change(from: IslandProject[], to: IslandProject[]) {
    const next = from.pop()
    if (next) {
      to.push(project)
      project = next
    }
    return !!next
  }
  return {
    get project() { return project },
    get canUndo() { return history.length > 0 },
    get canRedo() { return redo.length > 0 },
    undo: () => change(history, redo),
    redo: () => change(redo, history),
    importScene: (value: unknown) => commit(readIslandProject(value)),
    exportScene: () => JSON.stringify(project),
    sculpt(points: readonly GroundPoint[], brush: TerrainBrush) {
      const terrain = sculptTerrain(project.terrain, points, brush)
      return terrain !== project.terrain && commit({ ...project, terrain })
    },
    plant(points: readonly GroundPoint[], brush: Parameters<typeof paintPlants>[3]) {
      const plants = paintPlants(project.terrain, project.plants, points, brush, (project.seed + project.plants.length) >>> 0, project.water.level)
      return plants !== project.plants && commit({ ...project, plants })
    },
    water: (settings: Partial<IslandWater>) => commit({ ...project, water: { ...project.water, ...settings } }),
    climate: (settings: Partial<IslandClimate>) => commit({ ...project, climate: { ...project.climate, ...settings } }),
  }
}
