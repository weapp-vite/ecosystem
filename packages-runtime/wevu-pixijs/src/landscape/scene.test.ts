import { describe, expect, it } from 'vitest'
import { projectPoint } from '../3d/matrices'
import { createHeightfield3D } from '../studio/surfaces/mesh'
import { islandWave, sampleIslandSky } from './environment'
import { buildPlantMesh } from './flora'
import { createIslandProject, readIslandProject } from './project'
import { createIslandEditor, islandCamera, pickIslandTerrain } from './scene'
import { terrainHeight } from './terrain'

const source = createIslandProject()
const { terrain, climate, water } = source

describe('世界工坊', () => {
  it('摄像机旋转、非方形视口下仍命中刚体高度场所在的山坡', () => {
    const edge = (terrain.size - 1) * terrain.cellSize / 2
    const collision = createHeightfield3D(terrain.heights, terrain.size, terrain.cellSize, { position: [-edge, 0, -edge] })
    const x = 1.13
    const z = 1.28
    const y = terrainHeight(terrain, x, z)!
    expect(collision.raycast([x, 10, z], [0, -1, 0])?.point[1]).toBeCloseTo(y, 6)
    for (const yaw of [0.37, -0.65, 2.16]) {
      const camera = islandCamera(source, yaw, 1.38, 1.2)
      const screen = projectPoint(new Float32Array(16), 721, 454, [x, y, z], camera)!
      const hit = pickIslandTerrain(terrain, camera, 721, 454, screen.x, screen.y)!
      expect(hit.x).toBeCloseTo(x, 4)
      expect(hit.y).toBeCloseTo(y, 4)
      expect(hit.z).toBeCloseTo(z, 4)
    }
    expect(pickIslandTerrain(terrain, islandCamera(source), 640, 400, 0, 0)).toBeNull()
  })
  it('水位淹没、编辑地表后还原，导入场景与撤销互不污染', () => {
    const e = createIslandEditor(source)
    expect(source.plants.length).toBeGreaterThan(5)
    const first = source.plants[0]!
    const mesh = buildPlantMesh(terrain, source.plants, 0)
    e.sculpt([first], { mode: 'raise', radius: 1.2, strength: 0.45 })
    const raised = e.project
    expect(buildPlantMesh(raised.terrain, raised.plants, 0).positions[1]).toBeGreaterThan(mesh.positions[1]!)
    e.water({ level: 6 })
    expect(buildPlantMesh(e.project.terrain, e.project.plants, e.project.water.level).count).toBe(0)
    const flood = e.exportScene()
    e.undo()
    expect(e.project).toBe(raised)
    expect(() => e.importScene('{')).toThrow()
    e.redo()
    expect(e.exportScene()).toBe(flood)
    e.undo()
    e.climate({ hour: 18, weather: 'rain' })
    expect(e.canRedo).toBe(false)
    const text = e.exportScene()
    const copy = readIslandProject(text)
    expect(copy.plants).toEqual(source.plants)
    expect(copy.climate.weather).toBe('rain')
    expect(terrainHeight(copy.terrain, first.x, first.z)).toBeCloseTo(terrainHeight(raised.terrain, first.x, first.z)!, 8)
  })
  it.each([{ kind: 'scene' }, { version: 2 }, { seed: -1 }, { water: { ...water, level: Infinity } }, { climate: { ...climate, hour: 24 } }, { climate: { ...climate, weather: 'script' } }, { climate: { ...climate, daySeconds: -90 } }, { plants: [null] }])('拒绝损坏的外部场景 %o 且不写历史', (bad) => {
    const editor = createIslandEditor(source)
    expect(() => editor.importScene({ ...source, ...bad })).toThrow()
    expect(editor.project).toBe(source)
    expect(editor.canUndo).toBe(false)
  })
  it('低俯角、高水位和近距离时视点保持在风暴浪峰之上', () => {
    const storm = readIslandProject({ ...source, climate: { ...climate, wind: 2, weather: 'rain' }, water: { level: 8, amplitude: 0.5, speed: 1 } })
    const crest = sampleIslandSky(storm.climate, storm.water, 0).amplitude
    expect(islandCamera(storm, 0, 0.12, 3).position![1]).toBeGreaterThan(8 + crest)
  })

  it('跨过午夜、整日回绕，雨雪和水位无隐式状态', () => {
    const cycle = { ...climate, hour: 18, daySeconds: 120 }
    const sunset = sampleIslandSky(cycle, water, 0)
    const night = sampleIslandSky(cycle, water, 30)
    expect(night.hour).toBe(0)
    expect(night.daylight).toBe(0)
    expect(sampleIslandSky(cycle, water, 90).daylight).toBe(1)
    expect(sampleIslandSky(cycle, water, 120).sun).toEqual(sunset.sun)
    const rainy = sampleIslandSky({ ...cycle, weather: 'rain' }, water, 15)
    expect(rainy.amplitude).toBeGreaterThan(night.amplitude)
    const snow = sampleIslandSky({ ...cycle, weather: 'snow' }, water, 20, rainy)
    expect(snow.rain).toBe(0)
    expect(snow.snow).toBe(1)
    expect(sampleIslandSky({ ...climate, weather: 'fog' }, water, 0).fog).toBeGreaterThan(snow.fog)
    expect(islandWave({ ...snow, amplitude: 0 }, 1, 2)).toBe(0)
    expect(islandWave(night, 1, 2)).not.toBeCloseTo(islandWave(sunset, 1, 2), 5)
  })
})
