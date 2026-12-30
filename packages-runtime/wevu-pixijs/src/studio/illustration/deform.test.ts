import type { Bone, Matrix } from './rig'
import { describe, expect, it } from 'vitest'
import { dragonMesh, spineMesh, spineVertices } from './deform'
import { dragonPose } from './pose'
import { keys } from './timeline'

function joint(world: Partial<Matrix> = {}): Bone {
  return {
    world: { a: 1, b: 0, c: 0, d: 1, x: 0, y: 0, ...world },
    pose: dragonPose({}),
    length: 0,
    inherit: 'normal',
    children: [],
  }
}

const mesh = { uvs: [0, 0, 1, 0, 0, 1], triangles: [0, 1, 2], vertices: [1, 2, 3, 4, 5, 6] }
const dragon = {
  ...mesh,
  slotPose: [0, 2, -3, 0, 10, 20],
  bonePose: [1, 0, 1, -1, 0, 10, 20, 0, 2, 0, 0, 1, 8, 4],
  weights: [2, 0, 0.25, 1, 0.75, 1, 0, 1, 1, 1, 1],
}

describe('Spine mesh', () => {
  it('flips Y before the slot transform, mixing sparse scalar offsets without retaining seek history', () => {
    const bone = joint({ a: 0, b: 3, c: -2, d: 0, x: 10, y: 20 })
    const track = keys([{ time: 1, offset: 1, vertices: [4, 2] }, { time: 3, offset: 3, vertices: [-2] }])
    const rig = spineMesh(mesh, bone, [bone], track, false)
    const positions = rig.positions
    rig.update(2, false)
    expect([...positions]).toEqual([18, 23, 16, 32, 22, 35])
    expect([...rig.uvs]).toEqual(mesh.uvs)
    rig.update(4, false)
    expect([...positions]).toEqual([14, 23, 14, 29, 22, 35])
    rig.update(0, true)
    expect([...positions]).toEqual([14, 23, 18, 29, 22, 35])
  })

  it('addresses deformation per influence and uses the latest constrained matrices after a stepped key', () => {
    const a = joint({ x: 2, y: 4 })
    const b = joint({ a: 0, b: 1, c: -1, d: 0, x: 10, y: 8 })
    const vertices = [2, 0, 2, 4, 0.25, 1, 1, 2, 0.75, 1, 1, 3, 5, 1, 1, 0, 4, 1, 1]
    const track = keys([{ curve: 'stepped' }, { time: 1, offset: 3, vertices: [4, 2, 4, 6] }])
    const rig = spineMesh({ ...mesh, vertices }, b, [a, b], track, false)
    rig.update(0.9, false)
    expect([...rig.positions]).toEqual([10, 6.75, 15, 11, 6, 3])
    rig.update(1, false)
    expect([...rig.positions]).toEqual([13, 6.75, 19, 13, 12, 3])
    a.world.x += 4
    rig.update(1, true)
    expect([...rig.positions]).toEqual([14, 6.75, 19, 13, 16, 3])
  })

  it.each([false, true])('uses the attachment curve for both axes (absolute controls: %s)', (modern) => {
    const bone = joint()
    const curve = modern ? [1, 0, 3, 0] : [0, 0, 1, 0]
    const track = keys([{ time: 1, curve }, { time: 3, vertices: [8, -16] }])
    const rig = spineMesh(mesh, bone, [bone], track, modern)
    rig.update(2, false)
    expect(rig.positions[0]).toBeCloseTo(2, 4)
    expect(rig.positions[1]).toBeCloseTo(0, 4)
  })

  it('deforms a weighted clip polygon without requiring texture or triangle data', () => {
    const a = joint({ y: 5 })
    const b = joint({ x: 10 })
    const clip = { vertices: [1, 1, 0, 2, 1, 1, 0, 4, 0, 1, 1, 0, 0, 6, 1] }
    const track = keys([{}, { time: 2, offset: 5, vertices: [4] }])
    const polygon = spineVertices(clip, 3, a, [a, b], track, true)
    polygon.update(1, true)
    expect([...polygon.positions]).toEqual([10, -2, 4, 5, 0, -3])
    expect(() => spineVertices(clip, 1e12, a, [a, b], track, true)).toThrow(/count/)
  })

  it('keeps large triangle indices intact instead of wrapping to the first vertex', () => {
    const bone = joint()
    const uvs = Array.from<number>({ length: 65537 * 2 }).fill(0)
    const triangles = [0, 1, 65536]
    const rig = spineMesh({ uvs, triangles, vertices: uvs }, bone, [bone], [], false)
    expect([...rig.triangles]).toEqual(triangles)
  })
})

describe('DragonBones mesh', () => {
  it('binds by raw bone id, transforms FFD as vectors and only blends across repeating boundaries', () => {
    const a = joint({ a: 2, x: 8, y: 4 })
    const b = joint({ d: -1, x: 100, y: 50 })
    const track = keys([{ duration: 2, tweenEasing: 0 }, { duration: 2, offset: 1, vertices: [4, -2, 6], tweenEasing: 0 }], 1)
    const rig = dragonMesh(dragon, a, [a, b], track, 4)
    rig.update(3, false)
    expect([...rig.positions]).toEqual([76, 34, -11, 24, 110, 32])
    rig.update(3, true)
    expect([...rig.positions]).toEqual([74.5, 29.5, -20, 22, 110, 32])
    rig.update(0, false)
    expect([...rig.positions]).toEqual([77.5, 38.5, -2, 26, 110, 32])
    rig.update(1, true)
    expect([...rig.positions]).toEqual([76, 34, -11, 24, 110, 32])
  })

  it('applies display transforms to rigid vertices after deformation and respects omitted and numeric easing', () => {
    const bone = joint({ x: 10, y: 20, a: -1 })
    const transform = { x: 2, y: 3, scX: 2, scY: 3 }
    const track = keys([{ duration: 2, value: [1, -2] }, { duration: 2, value: [3, 2], tweenEasing: 1 }], 1)
    const rig = dragonMesh({ ...mesh, transform }, bone, [bone], track, 4)
    rig.update(1, false)
    expect([...rig.positions]).toEqual([4, 23, 2, 35, -2, 41])
    rig.update(3, false)
    expect([...rig.positions]).toEqual([3, 26, 2, 35, -2, 41])
  })

  it('reads direct bone-local vertex pairs when the exporter uses bones without bind poses', () => {
    const a = joint({ x: 10 })
    const b = joint({ y: -2 })
    const item = { ...mesh, weights: dragon.weights, bones: [1, 0], vertices: [2, 4, 4, 6, 3, 4, 5, 6] }
    const rig = dragonMesh(item, b, [a, b], [], 0)
    rig.update(0, true)
    expect([...rig.positions]).toEqual([6, 4, 13, 4, 5, 4])
  })
})

describe('mesh import failures', () => {
  it.each([
    { uvs: [0, 0, 1, 0, 1] },
    { uvs: [0, 0, 1, 0, 0, 2] },
    { uvs: [0, 0, 1, 0, 0, Number.NaN] },
    { triangles: [0, 1, 65536] },
    { triangles: [0, 1, 1.5] },
    { vertices: [0, 0, 1, 0] },
    { vertices: [0, 0, 1, 0, 1, 1e100] },
    { vertices: [1e12, 0, 1, 1, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1, 1] },
  ])('rejects malformed topology or packed vertex data at import: %o', (patch) => {
    const bone = joint()
    expect(() => spineMesh({ ...mesh, ...patch }, bone, [bone], [], false)).toThrow(RangeError)
  })

  it('rejects truncated, duplicate and trailing influences before they can shift other vertices', () => {
    const a = joint()
    const b = joint()
    const packed = (vertices: number[]) => spineMesh({ ...mesh, vertices }, a, [a, b], [], false)
    const single = [1, 0, 1, 2, 1]
    expect(() => packed([...single, ...single, 2, 0, 3, 4, 1])).toThrow(/influence/)
    expect(() => packed([2, 0, 1, 2, 0.5, 0, 3, 4, 0.5, ...single, ...single])).toThrow(/bone/)
    expect(() => packed([...single, ...single, ...single, 1, 3, 4, 1])).toThrow(/trailing/)
  })

  it('rejects out-of-bounds offsets before sampling even if the key is never reached', () => {
    const bone = joint()
    const track = keys([{ time: 100, offset: 5, vertices: [1, 2] }])
    expect(() => spineMesh(mesh, bone, [bone], track, false)).toThrow(/deformation/)
  })

  it.each([
    { slotPose: [1, 0, 0, 1] },
    { bonePose: [1, 1, 2, 2, 4, 0, 0] },
    { bonePose: [0, 1, 0, 0, 1, 0, 0] },
    { weights: [1, 0, 1, 1, 1, 1, 1, 2, 1] },
    { weights: [1, 0, 1, 1, 1, 1, 1, 0, -1] },
    { weights: [1, 0, 1, 1, 1, 1, 1, 0, 0] },
  ])('rejects missing or singular bindings and invalid weights: %o', (patch) => {
    const bone = joint()
    expect(() => dragonMesh({ ...dragon, ...patch }, bone, [bone, joint()], [], 0)).toThrow(RangeError)
  })
})
