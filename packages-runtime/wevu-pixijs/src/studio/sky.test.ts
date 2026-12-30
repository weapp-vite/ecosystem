import type { SkyLight, SkyMap, SkyScene } from './sky'
import { describe, expect, it } from 'vitest'
import { writeModel } from '../3d/matrices'
import { createPbrMesh } from './light'
import { createSkyMap, createSkyRenderer } from './sky'
import { createLightList } from './sky/lights'

function red(map: SkyMap, x: number, y: number) {
  return map.peak * (map.pixels[(y * map.width + x + 1) * 4]! / 255) ** 2
}

describe('panoramic illumination', () => {
  it('preserves constant HDR radiance through all roughnesses and the diffuse integral', () => {
    const map = createSkyMap({ width: 1, height: 1, pixels: new Float32Array([6, 1, 0]) })
    for (let i = 0; i < map.height; i++) {
      expect(red(map, 0, i)).toBeCloseTo(6)
      expect(map.peak * (map.pixels[(i * map.width + 1) * 4 + 1]! / 255) ** 2).toBeCloseTo(1, 2)
    }
    const mid = createSkyMap({ width: 1, height: 1, pixels: new Uint8Array([128, 0, 0, 0]) })
    expect(red(mid, 0, mid.height - 1)).toBeCloseTo(0.216, 2)
  })

  it('broadens the specular lobe and integrates the lit hemisphere without leaking across the opposite pole', () => {
    const width = 32
    const height = 16
    const pixels = new Float32Array(3 * width * height)
    pixels.fill(1, 0, pixels.length / 2)
    const map = createSkyMap({ width, height, pixels })
    expect(red(map, 0, height + 7)).toBeGreaterThan(red(map, 0, 4 * height + 7))
    const diffuse = map.height - height
    expect(red(map, 0, diffuse)).toBeGreaterThan(0.97)
    expect(red(map, 0, diffuse + height - 1)).toBeLessThan(0.03)
    expect(red(map, 0, diffuse + 7)).toBeCloseTo((1 + Math.sin(Math.PI / 32)) / 2, 1)
  })

  it('wraps both longitude edges even on odd, non-power-of-two images', () => {
    const pixels = new Float32Array(9 * 5 * 3)
    for (let i = 0; i < pixels.length; i += 27) {
      pixels[i] = 3
    }
    const map = createSkyMap({ width: 9, height: 5, pixels })
    expect(red(map, 9, 0)).toBe(3)
    expect(red(map, -1, 0)).toBe(0)
    for (let y = 0; y < map.height; y++) {
      expect(red(map, 9, y)).toBe(red(map, 0, y))
      expect(red(map, -1, y)).toBe(red(map, 8, y))
    }
    expect(red(map, 8, map.height - 3)).toBeGreaterThan(red(map, 4, map.height - 3))
  })

  it('rejects truncated images and invalid radiant energy before baking', () => {
    expect(() => createSkyMap({ width: 2, height: 1, pixels: new Uint8Array(7) })).toThrow(RangeError)
    expect(() => createSkyMap({ width: 1, height: 1, pixels: new Float32Array([1, Infinity, 0]) })).toThrow(RangeError)
  })
})

const camera = { position: [0, 0, 3], target: [0, 0, 0] } as const
const sun = { direction: [0, -2, 0], color: [0, 1, 0] } as const

function selection(limit: number) {
  const list = createLightList(limit)
  const model = new Float32Array(16)
  const mesh = createPbrMesh({
    positions: new Float32Array([1.9, -0.1, 0, 2.1, -0.1, 0, 2, 0.1, 0]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
  })
  function illuminate(scene: Omit<SkyScene, 'camera' | 'meshes'>) {
    const shared = list.prepare({ ...scene, camera, meshes: [mesh] })
    writeModel(model, mesh)
    const packed = shared ?? list.select(mesh, model)
    return Array.from({ length: limit }, (_, i) => [...packed.slice(i * 12 + 4, i * 12 + 7)])
  }
  return { illuminate, mesh }
}

describe('per-mesh direct light selection', () => {
  it('uses the transformed geometry center, re-evaluates moving lights and clears stale slots', () => {
    const { illuminate, mesh } = selection(2)
    const lamp: [number, number, number] = [2, 0, 0.5]
    const lights: SkyLight[] = Array.from({ length: 512 }, (_, i) => ({ position: [0, 0, 40 + i], color: [10, 0, 0] }))
    lights.push(sun, { position: lamp, color: [1, 0, 0] }, { position: [0, -4, 1], color: [0, 0, 2] })
    expect(illuminate({ lights })).toEqual([[1, 0, 0], sun.color])
    mesh.scale[0] = -2
    mesh.rotation[2] = Math.PI / 2
    expect(illuminate({ lights })).toEqual([[0, 0, 2], sun.color])
    lamp[0] = 0
    lamp[1] = -4
    expect(illuminate({ lights })).toEqual([[1, 0, 0], [0, 0, 2]])
    expect(illuminate({ lights: [sun] })).toEqual([sun.color, [0, 0, 0]])
  })

  it('rejects an intense off-axis spot, keeps grazing cones and pins the shadow caster ahead of ties', () => {
    const { illuminate, mesh } = selection(2)
    const spot = { position: [2.35, 0, 2], direction: [0, 0, -4], angle: 0.16, color: [40, 0, 0] } as const
    const lights: SkyLight[] = [sun, { direction: [1, 0, 0], color: [0, 0, 1] }]
    expect(illuminate({ spot, lights })).toEqual([spot.color, sun.color])
    mesh.position[0] = -4
    expect(illuminate({ spot, lights })).toEqual([sun.color, [0, 0, 1]])
    expect(illuminate({ spot, lights, shadow: { light: 'spot' } })).toEqual([spot.color, sun.color])
  })

  it('rejects degenerate light directions, invalid cones and budgets rather than silently dropping them', () => {
    const { illuminate } = selection(1)
    expect(() => illuminate({ lights: [sun, { direction: [0, 0, 0], color: [1, 0, 0] }] })).toThrow(/direction/)
    expect(() => illuminate({ lights: [{ ...sun, position: [0, 1, 0], angle: 0 }] })).toThrow(/angle/)
    expect(() => createSkyRenderer({} as WebGLRenderingContext, { maxLights: 0 })).toThrow(RangeError)
  })
})
