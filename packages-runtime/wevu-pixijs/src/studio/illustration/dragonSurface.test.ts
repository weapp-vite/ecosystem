import type { Json } from './json'
import { describe, expect, it } from 'vitest'
import { createDragonBones2D } from './dragon'
import { dragonBonesBlendSpace2D } from './dragonPlane'
import { dragonBonesSurface2D } from './dragonSurface'

const options = { surface: dragonBonesSurface2D }
const image = () => ({ image: { width: 8, height: 8 }, frame: { x: 0, y: 0, width: 8, height: 8 } })
const rest = [-200, -200, 200, -200, -200, 200, 200, 200]
const edge = { type: 'surface', segmentX: 1, segmentY: 1, name: 'net', vertices: rest }
const sweep = { type: 50, name: 'net', frame: [{ duration: 8, tweenEasing: 0 }, { duration: 0, offset: 6, vertices: [80, 40] }] }
const triangle = { name: 'flag', type: 'mesh', vertices: [-100, -100, 100, 100, 200, 200], uvs: [0, 0, 1, 0, 0, 1], triangles: [0, 1, 2] }

function source(bone: Json[], clip: Json = { name: 'wave', duration: 8, timeline: [sweep] }, display: Json = triangle) {
  return {
    frameRate: 8,
    armature: [{
      name: 'test',
      bone,
      slot: [{ name: 'cloth', parent: 'net' }],
      skin: [{ slot: [{ name: 'cloth', display: [display] }] }],
      animation: [clip],
    }],
  }
}

describe('DragonBones Surface', () => {
  it('uses each vertex’s triangle, including the shared seam, and restores both local derivatives and positions on rewind', () => {
    const rig = createDragonBones2D(source([
      { name: 'tip', parent: 'net', transform: { x: 100, y: 100 } },
      { name: 'seam', parent: 'net', transform: { x: 125, y: -125 } },
      edge,
    ]), image, options)
    const points = rig.slots[0]!.mesh!.positions
    expect([...points]).toEqual(triangle.vertices)
    rig.sample(0.5)
    expect([...points]).toEqual([-100, -100, 120, 110, 240, 220])
    expect(rig.bone('seam')).toMatchObject({ x: 125, y: -125 })
    expect(rig.bone('tip').x).toBeCloseTo(120)
    expect(rig.bone('tip').y).toBeCloseTo(110)
    expect(rig.bone('tip').a).toBeCloseTo(1.1)
    expect(rig.bone('tip').c).toBeCloseTo(0.1)
    rig.sample(1)
    expect([...points]).toEqual([-100, -100, 140, 120, 280, 240])
    rig.sample(0)
    expect([...points]).toEqual(triangle.vertices)
    expect(rig.bone('tip').c).toBeCloseTo(0)
  })

  it('composes parent translation and non-square rectangular grids including hull fade and nested surfaces', () => {
    const grid = { ...edge, type: 1, parent: 'root', segmentX: 2, vertices: [-200, -200, 0, -140, 200, -200, -200, 200, 0, 200, 200, 200] }
    const probe = (name: string, x: number, y: number) => ({ name, parent: 'net', transform: { x, y } })
    const rig = createDragonBones2D(source([
      { name: 'root', transform: { x: 5, y: -7 } },
      grid,
      probe('near', 0, -200),
      probe('mid', 0, -600),
      probe('far', 0, -1000),
      probe('outside', 80, -1200),
      { ...edge, name: 'child', parent: 'net', vertices: [-200, -200, 0, -200, -200, 200, 0, 200] },
      { name: 'point', parent: 'child', transform: { x: 200, y: -200 } },
    ], { name: 'rest' }), image, options)
    expect(rig.bone('near')).toMatchObject({ x: 5, y: -147 })
    expect(rig.bone('mid')).toMatchObject({ x: 5, y: -577 })
    expect(rig.bone('far')).toMatchObject({ x: 5, y: -1007 })
    expect(rig.bone('outside')).toMatchObject({ x: 85, y: -1207 })
    expect(rig.bone('point')).toMatchObject({ x: 5, y: -147 })
  })

  it('selects cells after display and inverse bind transforms, then weights in world space', () => {
    const setup = { ...edge, vertices: [...rest.slice(0, 6), 280, 240] }
    const bone = [setup, { name: 'root' }]
    const mesh = { ...triangle, vertices: [-100, -100, 0, 100, 100, 200] }
    const clip = { name: 'rest' }
    const rigid = createDragonBones2D(source(bone, clip, { ...mesh, transform: { x: 100 } }), image, options)
    expect([...rigid.slots[0]!.mesh!.positions]).toEqual([0, -100, 140, 120, 280, 240])
    const weighted = createDragonBones2D(source(bone, clip, {
      ...mesh,
      weights: [1, 0, 1, 2, 0, 0.25, 1, 0.75, 1, 0, 1],
      slotPose: [1, 0, 0, 1, 100, 0],
      bonePose: [0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0],
    }), image, options)
    expect([...weighted.slots[0]!.mesh!.positions]).toEqual([0, -100, 110, 105, 280, 240])
  })

  it('applies attachment FFD before choosing the surface cell and draws regions at their deformed anchors', () => {
    const surface = { ...edge, vertices: [...rest.slice(0, 6), 280, 240] }
    const apply = { name: 'stretch', duration: 8, ffd: [{ slot: 'cloth', name: 'flag', frame: [{ offset: 2, vertices: [-240] }] }] }
    const mesh = createDragonBones2D(source([surface], apply), image, options).slots[0]!.mesh!
    expect([...mesh.positions]).toEqual([-100, -100, -140, 100, 280, 240])
    const sprite = createDragonBones2D(source([surface], { name: 'rest' }, {
      name: 'light',
      transform: { x: 100, y: 100 },
    }), image, options).slots[0]!.sprite!
    const anchor = sprite.toGlobal(0, 0)
    expect(anchor.x).toBeCloseTo(140, 10)
    expect(anchor.y).toBeCloseTo(120, 10)
  })

  it('blends sparse surface deformation by live two-axis input without stale coordinates', () => {
    const parameter: [number, number] = [0.25, 0.5]
    const clips = [[0, 0], [1, 0], [0, 1]].map(([x, y], i) => ({ type: 40, name: `f${i}`, x, y, frame: [{ value: 1 }] }))
    const data = source([edge], { name: 'mix', duration: 8, blendType: '2d', timeline: clips })
    for (const child of clips) {
      data.armature[0]!.animation.push({
        name: child.name,
        duration: 8,
        timeline: [{ ...sweep, frame: [{ offset: 6, vertices: [child.x! * 60, child.y! * 80] }] }],
      })
    }
    const rig = createDragonBones2D(data, image, { ...options, parameters: () => parameter, blend: dragonBonesBlendSpace2D })
    const p = rig.slots[0]!.mesh!.positions
    expect([...p.slice(4)]).toEqual([215, 240])
    parameter[0] = 0
    parameter[1] = 1
    rig.sample(0)
    expect([...p.slice(4)]).toEqual([200, 280])
    parameter[1] = 0
    rig.sample(0)
    expect([...p.slice(4)]).toEqual([200, 200])
  })

  it('rejects missing adapters, malformed grids and out-of-range deformation before playback', () => {
    expect(() => createDragonBones2D(source([edge]), image)).toThrow(/dragonBonesSurface2D/)
    for (const item of [{ ...edge, segmentX: 0 }, { ...edge, segmentY: 2 }, { ...edge, type: 'bone' }]) {
      expect(() => createDragonBones2D(source([item]), image, options)).toThrow(RangeError)
    }
    const invalid = source([edge], { name: 'wave', timeline: [{ ...sweep, frame: [{ offset: 7, vertices: [1, 2] }] }] })
    expect(() => createDragonBones2D(invalid, image, options)).toThrow(/deformation/)
  })
})
