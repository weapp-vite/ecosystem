import type { DragonBonesOptions2D } from './dragon'
import type { Json } from './json'
import { describe, expect, it } from 'vitest'
import { createDragonBones2D } from './dragon'
import { dragonBonesBlend2D } from './dragonBlend'
import { dragonBonesBlendSpace2D } from './dragonPlane'

type Pose = [x: number, y: number, moveX: number, moveY: number]

const triangle: Pose[] = [[0, 0, 0, 0], [2, 0, 20, 0], [0, 2, 0, 40]]

function rig(points: Pose[], options: DragonBonesOptions2D = {}, blendType: string | number = '2D', controls: Json[] = [], parent?: Json) {
  const timeline = points.map(([x, y], i) => ({ type: 40, name: `p${i}`, x, y, frame: [{ value: 1 }] }))
  const space = { name: 'space', duration: 8, blendType, timeline: [...controls, ...timeline] }
  const clips = points.map(([, , x, y], i) => ({
    name: `p${i}`,
    duration: 8,
    bone: [{ name: 'tip', translateFrame: [{ duration: 8, tweenEasing: 0 }, { x, y }] }],
  }))
  const animation = parent ? [parent, space, ...clips] : [space, ...clips]
  const data = { frameRate: 8, armature: [{ name: 'stage', bone: [{ name: 'tip', transform: { x: 3, y: -2 } }], animation }] }
  return createDragonBones2D(data, () => {
    throw new Error('Unexpected attachment')
  }, { blend: dragonBonesBlendSpace2D, ...options })
}

describe('wevu DragonBones blend space', () => {
  it('multiplies barycentric influence by the authored child weight before applying the bind pose', () => {
    const half = { name: 'p2', type: 41, frame: [{ value: 0.5 }] }
    const actor = rig(triangle, { parameterX: 0.5, parameterY: 1 }, 2, [half])
    expect(actor.bone('tip')).toMatchObject({ x: 8, y: 8 })
  })

  it('reads both axes of an animated parameter track on its own clock and rewinds', () => {
    const actor = rig(triangle, {}, '2d', [], {
      name: 'control',
      duration: 8,
      timeline: [
        { type: 42, name: 'space', scale: 0.5, frame: [{ x: 2, duration: 8, tweenEasing: 0 }, { y: 2 }] },
        { type: 41, name: 'space', frame: [{ value: 0.5 }] },
      ],
    })
    actor.sample(0.25)
    expect(actor.bone('tip')).toMatchObject({ x: 8, y: 8 })
    actor.sample(0.5)
    expect(actor.bone('tip')).toMatchObject({ x: 3, y: 18 })
    actor.sample(0)
    expect(actor.bone('tip')).toMatchObject({ x: 13, y: -2 })
  })

  it('samples a live control once per pose and crosses a shared edge continuously regardless of input order', () => {
    const square: Pose[] = [...triangle, [2, 2, 60, 20]]
    const point: [number, number] = [1, 1]
    for (const poses of [square, square.slice().reverse()]) {
      let calls = 0
      const actor = rig(poses, {
        parameters() {
          calls++
          return point
        },
      })
      for (const delta of [-0.000001, 0, 0.000001]) {
        point[1] = 1 + delta
        actor.sample(0.25)
        expect(actor.bone('tip').x).toBeCloseTo(13, 4)
        expect(actor.bone('tip').y).toBeCloseTo(18, 4)
      }
      point[0] = point[1] = 2
      actor.sample(0.25)
      expect(actor.bone('tip')).toMatchObject({ x: 63, y: 18 })
      expect(calls).toBe(5)
      point[0] = point[1] = 1
    }
  })

  it('keeps interior samples and collinear hull subdivisions reachable', () => {
    const points: Pose[] = [...triangle, [2, 2, 60, 20], [1, 1, 30, 80], [1, 0, 2, 6]]
    expect(rig(points, { parameterX: 1, parameterY: 1 }).bone('tip')).toMatchObject({ x: 33, y: 78 })
    expect(rig(points, { parameterX: 0.5, parameterY: -3 }).bone('tip')).toMatchObject({ x: 4, y: 1 })
    expect(rig(triangle, { parameterX: 3, parameterY: 2 }).bone('tip')).toMatchObject({ x: 18, y: 8 })
    expect(rig(triangle, { parameterX: 4, parameterY: -2 }).bone('tip')).toMatchObject({ x: 23, y: -2 })
  })

  it('preserves local interpolation at extreme scales and the closest edge far outside the hull', () => {
    const far = rig(triangle, { parameterX: -1e12, parameterY: 0.5 })
    expect(far.bone('tip')).toMatchObject({ x: 3, y: 8 })
    const diagonal = rig(triangle, { parameterX: 1e200, parameterY: 1e200 })
    expect(diagonal.bone('tip')).toMatchObject({ x: 13, y: 18 })
    for (const scale of [1e-200, 1e200]) {
      const points = triangle.map(([x, y, dx, dy]): Pose => [x * scale, y * scale, dx, dy])
      const actor = rig(points, { parameterX: scale / 2, parameterY: scale })
      expect(actor.bone('tip').x).toBeCloseTo(8)
      expect(actor.bone('tip').y).toBeCloseTo(18)
    }
  })

  it('projects onto consecutive segments of a line or the sole available pose', () => {
    const line: Pose[] = [[1, 1, 12, 4], [2, 2, 20, 0], [-1, -1, 0, 0]]
    expect(rig(line, { parameterX: 2, parameterY: 1 }).bone('tip')).toMatchObject({ x: 19, y: 0 })
    const decimal: Pose[] = [[0, 0, 7, 1], [0.1, 0.3, 2, 20], [0.5, 1.5, 10, 0]]
    expect(rig(decimal).bone('tip')).toMatchObject({ x: 10, y: -1 })
    expect(rig(decimal, { parameterX: 0.3, parameterY: 0.9 }).bone('tip').y).toBeCloseTo(8)
    expect(rig([[1, 3, 7, 9]], { parameterX: -1 }).bone('tip')).toMatchObject({ x: 10, y: 7 })
  })

  it('keeps a 1d root live in both plugins without enabling plane data in the lightweight entry', () => {
    for (const blend of [dragonBonesBlend2D, dragonBonesBlendSpace2D]) {
      const point: [number, number] = [0.5, 2]
      const actor = rig(triangle.slice(0, 2), { blend, parameters: () => point }, '1d')
      expect(actor.bone('tip').x).toBe(8)
      point[0] = 2
      actor.sample(0)
      expect(actor.bone('tip').x).toBe(23)
      point[1] = Infinity
      expect(() => actor.sample(0)).toThrow(/finite/)
    }
    expect(() => rig(triangle, { blend: dragonBonesBlend2D })).toThrow(/Unsupported DragonBones blend/)
  })

  it('rejects duplicate positions and nonfinite positions, parameters and nested Y tracks', () => {
    expect(() => rig([...triangle, [0, 2, 1, 1]])).toThrow(/Duplicate DragonBones blend position/)
    expect(() => rig([[0, Infinity, 1, 1]])).toThrow(/finite/)
    expect(() => rig(triangle, { parameterY: Number.NaN })).toThrow(/finite/)
    expect(() => rig(triangle, { parameters: () => [Number.NaN, 0] })).toThrow(/finite/)
    expect(() => rig(triangle, {}, 2, [{ type: 42, name: 'p0', frame: [{ y: Infinity }] }])).toThrow(/finite/)
  })
})
