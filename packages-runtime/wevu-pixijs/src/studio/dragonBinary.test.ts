import type { Json } from './illustration/json'
import { describe, expect, it } from 'vitest'
import { createDragonBones2D } from './illustration/dragon'
import { dragonBonesSurface2D } from './illustration/dragonSurface'
import { decodeDragonBonesBinary2D, dragonBonesBlend2D } from './runtimeRig'

const image = { image: { width: 8, height: 8 }, frame: { x: 0, y: 0, width: 8, height: 8 } }
const base = { name: '帆%20', bone: [{ name: 'root' }], slot: [{ name: 'sail', parent: 'root' }] }

// 直接按 DBDT 小端布局写入指定数值，不调用生产解码逻辑计算任何关键帧或索引。
function binary(armature: Json, arrays: number[][], change?: (offsets: number[]) => void) {
  const offset: number[] = []
  let size = 0
  const parts = arrays.map((values, i) => {
    const Type = i === 1 || i === 3 ? Float32Array : i === 5 ? Uint16Array : Int16Array
    const bytes = new Uint8Array(new Type(values).buffer)
    offset.push(size, bytes.length)
    size += Math.ceil(bytes.length / 4) * 4
    return bytes
  })
  change?.(offset)
  const header = new TextEncoder().encode(JSON.stringify({ version: '5.5', frameRate: 8, armature: [armature], offset }))
  const length = Math.ceil(header.length / 4) * 4
  const bytes = new Uint8Array(12 + length + size)
  bytes.set([68, 66, 68, 84, 0, 0, 0, 3])
  new DataView(bytes.buffer).setUint32(8, length, true)
  bytes.fill(32, 12, 12 + length)
  bytes.set(header, 12)
  let cursor = 12 + length
  for (const part of parts) {
    bytes.set(part, cursor)
    cursor += Math.ceil(part.length / 4) * 4
  }
  return bytes
}

const mesh = {
  ...base,
  bone: [{ name: 'root', transform: { x: 10 } }, { name: 'tip', transform: { y: 4 } }],
  skin: [
    { slot: [{ name: 'sail', display: [{ name: 'cloth', type: 2, offset: 0 }] }] },
    { name: 'night', slot: [{ name: 'sail', display: [{ name: 'blue', type: 'mesh', share: 'cloth' }] }] },
  ],
  animation: [{ name: 'wind', duration: 8, playTimes: 2, offset: [0, 0, 0], slot: { sail: [22, 0] } }],
}
function packedMesh() {
  return [
    [3, 1, 0, 7, 0, 1, 2, 2, 12, 1, 0, 2, 0, 1, 1, 1, 1, 0],
    [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0.75, 4, 8, 0.25, 0, 4, 1, 1, 0, 1, 4, 4],
    [0, 8, 2, 1, 0],
    [1, 2, 3, 4, 5, 6, 0, 0, 8, 16],
    [0, 2, 1, 2500, 4, 1],
    [100, 0, 2, 0, 6, 0, 4],
  ]
}

const surfaceBone = { name: 'canvas', type: 1, segmentX: 1, segmentY: 1, offset: 18 }
const rest = [-200, -200, 200, -200, -200, 200, 200, 200]
const surfaceClip = { ...mesh.animation[0]!, offset: [1, 2, 0], timeline: [{ type: 50, name: 'canvas', offset: 7 }] }
const mixed = { ...mesh, bone: [...mesh.bone, surfaceBone], animation: [surfaceClip] }

function packedSurface() {
  const arrays = packedMesh()
  arrays[0]!.push(4, 0, 24, -1)
  arrays[1]!.push(...rest)
  arrays[2]!.unshift(99)
  arrays[2]!.push(18, 8, 2, 2, 10)
  arrays[3]!.unshift(99, 99)
  // 两帧分别替换右上角的 x、y，共用两侧非零分量。
  arrays[3]!.push(0, -2, 3, 0, 0, 0, 0, 0, 20, -10)
  arrays[5]!.push(200, -25, 2, 5, 16, 0, 4)
  return arrays
}

describe('DragonBones DBDT', () => {
  it('decodes unaligned views, clip-relative offsets, separate color tables and mixed timeline encodings', () => {
    const animation = [{
      name: '升',
      duration: 8,
      offset: [1, 2, 2],
      bone: { root: [11, 0, 12, 7] },
      slot: { sail: [20, 21, 21, 28] },
      timeline: [{ type: 13, offset: 14, name: 'root' }, { type: 24, offset: 35, name: 'sail' }],
      action: 42,
      zOrder: 49,
    }]
    const armature = {
      ...base,
      slot: [...base.slot, { name: 'mast', parent: 'root' }],
      skin: [{ slot: [{ name: 'sail', display: [{ name: 'canvas' }] }] }],
      actions: [{ type: 10, name: '扬帆', ints: [3] }],
      animation,
    }
    const bytes = binary(armature, [
      [],
      [],
      [99, 0, 8, 25, 75],
      [98, 99, 0, 2, 8, 6, 0, 0, Math.PI * 1.5, 0, 1, 1, 2, 1],
      [99, 99, 0, 1, 4, 0, 0, 0, 4, -1, 0, 0, 4, 1, 0, 0, 2, 0, 1, 4, 2, 1, 0],
      [
        ...[100, 0, 2, 2, 0, 0, 2],
        ...[100, 0, 2, 2, 4, 0, 2],
        ...[100, 0, 2, 2, 8, 0, 2],
        ...[100, 0, 2, 0, 0, 4, 6],
        ...[100, 0, 2, 1, 0, 0, 2],
        ...[100, 0, 2, 1, 2, 0, 2],
        ...[100, 0, 2, 0, 0, 8, 10],
        ...[100, 0, 2, 0, 0, 13, 17],
      ],
      [50, 0, 100, 100, 0, 0, 0, -51, 100, 100, 100, 100, 0, 0, 0, 0],
    ])
    const file = new Uint8Array(bytes.length + 5)
    file.set(bytes, 3)
    const decoded = decodeDragonBonesBinary2D(new DataView(file.buffer, 3, bytes.length))
    file.fill(0)
    const rig = createDragonBones2D(decoded, () => image, { armature: '帆%20', animation: '升' })
    expect(rig.events).toMatchObject([{ name: '扬帆', type: 'frame', time: 0.5, ints: [3] }])
    rig.sample(0.25)
    const sail = rig.slots[0]!
    expect(rig.bone('root')).toMatchObject({ x: 4, y: 4 })
    expect(rig.bone('root').a).toBeCloseTo(-Math.SQRT1_2 * 1.5)
    expect(rig.bone('root').b).toBeCloseTo(Math.SQRT1_2 * 1.5)
    expect(sail.sprite).toMatchObject(image)
    expect(sail.tint).toEqual([0.5, 1, 1])
    expect(sail.offset?.[2]).toBeCloseTo(-0.1)
    expect(sail.node.alpha).toBe(0.375)
    rig.sample(0.5)
    expect(rig.slots.map(slot => slot.name)).toEqual(['mast', 'sail'])
    expect(sail.sprite).toBeUndefined()
  })

  it.each(['default', 'night'])('combines palette-local weights, shared FFD components and sampled curves for %s', (skin) => {
    const bytes = binary(mesh, packedMesh())
    const rig = createDragonBones2D(decodeDragonBonesBinary2D(bytes.buffer), () => image, { skin })
    const surface = rig.slots[0]!.mesh!
    expect([...surface.triangles]).toEqual([0, 1, 2])
    expect([...surface.uvs]).toEqual([0, 0, 1, 0, 0, 1])
    rig.sample(0.25)
    expect([...surface.positions]).toEqual([7.25, 12, 14, 4, 9, 14])
    rig.sample(0.75)
    expect([...surface.positions]).toEqual([8.25, 13.5, 14, 4, 9, 14])
    rig.sample(1.75)
    expect([...surface.positions]).toEqual([10.25, 16.5, 14, 4, 9, 14])
  })

  it('keeps Surface and shared mesh deformation distinct in one packed clip', () => {
    const bytes = binary(mixed, packedSurface())
    const decoded = decodeDragonBonesBinary2D(bytes)
    bytes.fill(0)
    expect(decoded.armature).toMatchObject([{
      bone: [...mesh.bone, { name: 'canvas', type: 1, segmentX: 1, segmentY: 1, vertices: rest }],
      animation: [{
        timeline: [{
          type: 50,
          name: 'canvas',
          scale: 2,
          offset: -0.25,
          frame: [
            { offset: 1, vertices: [-2, 0, 0, 3], duration: 4, curveSamples: [0, 0.25, 1] },
            { offset: 1, vertices: [-2, 20, -10, 3], duration: 4, tweenEasing: 0 },
          ],
        }],
        ffd: [
          { slot: 'sail', name: 'cloth', frame: [{ vertices: [1, 0, 0, 2, 3, 4, 5, 6] }, { vertices: [1, 8, 16, 2, 3, 4, 5, 6] }] },
          { slot: 'sail', name: 'blue' },
        ],
      }],
    }])
  })

  it('moves a child at a Surface control point on its own clock alongside a weighted slot', () => {
    const bone = [...mixed.bone, { name: 'pin', parent: 'canvas', transform: { x: 200, y: -200 } }]
    const decoded = decodeDragonBonesBinary2D(binary({ ...mixed, bone }, packedSurface()))
    const rig = createDragonBones2D(decoded, () => image, { surface: dragonBonesSurface2D })
    rig.sample(0.5)
    expect(rig.bone('pin')).toMatchObject({ x: 200, y: -200 })
    expect([...rig.slots[0]!.mesh!.positions]).toEqual([10.25, 16.5, 14, 4, 9, 14])
    rig.sample(1)
    expect(rig.bone('pin').x).toBeCloseTo(205)
    expect(rig.bone('pin').y).toBeCloseTo(-202.5)
  })

  it('decodes grouped Surface tracks without leaking the binary address as a clock offset', () => {
    const bone = [...mesh.bone, { ...surfaceBone, type: 'surface' }]
    const animation = [{ duration: 8, offset: [1, 2, 0], bone: { canvas: [50, 7] } }]
    const arrays = packedSurface()
    arrays[5]![7] = 100
    arrays[5]![8] = 0
    const decoded = decodeDragonBonesBinary2D(binary({ ...mesh, bone, animation }, arrays))
    expect(decoded.armature).toMatchObject([{
      bone: [...mesh.bone, { type: 'surface', vertices: rest }],
      animation: [{
        timeline: [{ name: 'canvas', type: 50, frame: [{ offset: 1 }, { vertices: [-2, 20, -10, 3] }] }],
      }],
    }])
    expect(decoded.armature).not.toHaveProperty('0.bone.2.offset')
    expect(decoded.armature).not.toHaveProperty('0.animation.0.timeline.0.offset')
  })

  it('uses authored rectangular control points and a single changing component at zero-based addresses', () => {
    const bone = [{ ...surfaceBone, segmentX: 2, offset: 0 }, { name: 'pin', parent: 'canvas', transform: { x: 0, y: -200 } }]
    const track = { type: 50, name: 'canvas', offset: 0 }
    const clip = { duration: 8, offset: [0, 0, 0], timeline: [track] }
    const armature = { name: 'wave', bone, animation: [clip] }
    const arrays = [
      [6, 0, 0, -1],
      [-80, -40, 7, -48, 80, -40, -80, 40, 0, 40, 80, 40],
      [0, 12, 1, 3, 0],
      [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 4, 20],
      [0, 1, 8, 0],
      [100, 0, 2, 0, 11, 0, 2],
    ]
    const decoded = decodeDragonBonesBinary2D(binary(armature, arrays))
    const rig = createDragonBones2D(decoded, () => image, { surface: dragonBonesSurface2D })
    rig.sample(0.5)
    expect(rig.bone('pin')).toMatchObject({ x: 7, y: -36 })
    const animation = [{ ...clip, timeline: [{ ...track, frame: [{ vertices: [2, 1] }] }] }]
    expect(() => decodeDragonBonesBinary2D(binary({ ...armature, animation }, arrays))).toThrow(/conflicting surface frames/)
  })

  it.each([
    [0, 18, 5],
    [0, 20, 25],
    [0, 21, 0],
    [1, 31, Number.NaN],
    [2, 7, 6],
    [2, 9, 7],
    [2, 10, 15],
    [5, 11, 17],
  ])('rejects malformed Surface geometry or compressed data in section %i at %i (%s)', (section, element, value) => {
    const arrays = packedSurface()
    arrays[section]![element] = value
    expect(() => decodeDragonBonesBinary2D(binary(mixed, arrays))).toThrow(RangeError)
  })

  it('rejects conflicting geometry addresses and mismatched deform targets even with equal component counts', () => {
    const collision = [...mixed.bone, { ...surfaceBone, name: 'other' }]
    for (const bone of [collision, [...mesh.bone, { ...surfaceBone, offset: 0 }], [...mesh.bone, { ...surfaceBone, segmentX: 0 }]]) {
      expect(() => decodeDragonBonesBinary2D(binary({ ...mixed, bone }, packedSurface()))).toThrow(RangeError)
    }
    const wrongGroup = [{ duration: 8, offset: [1, 2, 0], slot: { canvas: [50, 7] } }]
    expect(() => decodeDragonBonesBinary2D(binary({ ...mixed, animation: wrongGroup }, packedSurface()))).toThrow(/target/)
    for (const track of [{ type: 50, name: 'root', offset: 7 }, { type: 22, name: 'sail', offset: 7 }, { type: 50, name: 'canvas', offset: 0 }]) {
      const animation = [{ ...surfaceClip, timeline: [track] }]
      expect(() => decodeDragonBonesBinary2D(binary({ ...mixed, animation }, packedSurface()))).toThrow(/target/)
    }
  })

  it('resolves a legacy untagged FFD offset after a display track and uses clip-local deform bases', () => {
    const arrays = packedMesh()
    arrays[2]!.unshift(99)
    arrays[3]!.unshift(99, 99)
    arrays[4]!.push(0, 0)
    arrays[5]!.push(100, 0, 1, 0, 0, 6)
    const animation = [{ duration: 8, offset: [1, 2, 0], slot: { sail: [20, 7, 0] } }]
    const decoded = decodeDragonBonesBinary2D(binary({ ...mesh, animation }, arrays))
    const rig = createDragonBones2D(decoded, () => image)
    rig.sample(0.5)
    expect([...rig.slots[0]!.mesh!.positions]).toEqual([10.25, 16.5, 14, 4, 9, 14])
  })

  it('reads combined transforms, legacy color offsets, rigid geometry and signed curve sample counts', () => {
    const animation = [{ name: 'rise', duration: 8, offset: [0, 0, 0], bone: { root: [10, 0] }, slot: { sail: [21, 7] } }]
    const skin = [{ slot: [{ name: 'sail', display: [{ name: 'cloth', type: 'mesh', offset: 0 }] }] }]
    const bytes = binary({ ...base, animation, skin }, [
      [3, 1, 0, -1, 0, 1, 2, 40, 100, 100, 100, 0, 0, 0, 0],
      [1, 2, 4, 0, 0, 4, 0, 0, 1, 0, 0, 1],
      [7],
      [0, 0, 0, 0, 1, 1, 8, 4, 0, 0, 2, 3],
      [0, 2, -3, 0, 2500, 10000, 4, 0],
      [100, 0, 2, 6, 0, 0, 6, 100, 0, 1, 1, 0, 0],
    ])
    const rig = createDragonBones2D(decodeDragonBonesBinary2D(bytes), () => image)
    rig.sample(0.25)
    expect(rig.slots[0]!.node.alpha).toBe(0.4)
    expect([...rig.slots[0]!.mesh!.positions]).toEqual([3.25, 4, 7, 1, 2, 7])
  })

  it('applies packed IK weights and quadratic tweening to the real constraint solver', () => {
    const armature = {
      ...base,
      bone: [...base.bone, { name: 'target', transform: { y: 4 } }],
      ik: [{ name: 'aim', target: 'target', bone: 'root' }],
      animation: [{ name: 'point', duration: 8, offset: [0, 0, 0], constraint: { aim: [30, 0] } }],
    }
    const bytes = binary(armature, [[], [], [1, 0, 1, 100], [], [0, 3, 100, 4, 0], [100, 0, 2, 2, 0, 0, 3]])
    const rig = createDragonBones2D(decodeDragonBonesBinary2D(bytes), () => image)
    rig.sample(0.25)
    expect(rig.bone('root').b).toBeCloseTo(Math.sin(Math.PI / 8))
    rig.sample(1)
    expect(rig.bone('root').b).toBeCloseTo(1)
  })

  it('preserves delayed actions, sound data and high unsigned addresses stored in signed sections', () => {
    const animation = [{ duration: 8, offset: [0, 0, 0], action: 0, slot: { sail: [21, 7] } }]
    const actions = [{ name: 'wind', type: 11 }, { name: 'set', type: 10, slot: 'sail' }]
    const colors = Array.from<number>({ length: 32768 }).fill(0)
    colors.push(75, 100, 50, 100, 0, 0, 0, 0)
    const bytes = binary({ ...base, animation, actions }, [
      colors,
      [],
      [-32768],
      [],
      [2, 1, 0, 6, 1, 1, 0, 0],
      [100, 0, 2, 0, 0, 0, 3, 100, 0, 1, 1, 0, 6],
    ])
    const rig = createDragonBones2D(decodeDragonBonesBinary2D(bytes), () => image)
    expect(rig.events).toEqual([
      { name: 'wind', type: 'sound', time: 0.25 },
      { name: 'set', type: 'frame', slot: 'sail', time: 0.75 },
    ])
    expect(rig.slots[0]!.node.alpha).toBe(0.75)
    expect(rig.slots[0]!.tint).toEqual([1, 0.5, 1])
  })

  it('keeps separate packed clocks on the same bone and slot, including signed offsets and a key at the clip end', () => {
    const animation = [{
      name: 'pulse',
      duration: 8,
      offset: [0, 0, 0],
      bone: { root: [11, 0, 60, 7] },
      slot: { sail: [24, 14, 20, 21] },
    }]
    const bytes = binary({
      ...base,
      animation,
      skin: [{ slot: [{ name: 'sail', display: [{ name: 'paper' }] }] }],
    }, [
      [],
      [],
      [0, 100, 0, 100],
      [0, 0, 8, 0],
      [0, 1, 8, 0, 0, 0, 4, -1],
      [
        ...[200, 0, 2, 2, 0, 0, 2],
        ...[100, 25, 2, 1, 0, 0, 2],
        ...[100, -25, 2, 1, 2, 0, 2],
        ...[100, 0, 2, 1, 0, 4, 6],
      ],
    ])
    const rig = createDragonBones2D(decodeDragonBonesBinary2D(bytes), () => image)
    rig.sample(0.375)
    expect(rig.bone('root').x).toBe(1.5)
    expect(rig.slots[0]!.node.alpha).toBe(0.625 * 0.125)
    expect(rig.slots[0]!.sprite).toBeDefined()
    rig.sample(1)
    expect(rig.slots[0]!.sprite).toBeUndefined()
    expect(rig.slots[0]!.node.alpha).toBe(0.75)
  })

  it('drives a nested 1D blend from packed progress, parameter and weight values and preserves target coordinates', () => {
    const clip = { duration: 8, offset: [0, 0, 0] }
    const animation = [
      { ...clip, name: 'mix', animation: { axis: [40, 0, 41, 7, 42, 14] } },
      { ...clip, name: 'axis', blendType: '1d', timeline: [{ type: 40, name: 'a', x: -1, offset: 0 }, { type: 40, name: 'b', x: 1, offset: 0 }] },
      { ...clip, name: 'a', bone: { root: [11, 21] } },
      { ...clip, name: 'b', bone: { root: [11, 28] } },
    ]
    const bytes = binary({ ...base, animation }, [
      [],
      [],
      [0, 10000, 2500, 7500, -10000, 0, 10000, 0],
      [0, 0, 8, 0, 0, 0, 24, 0],
      [0, 1, 8, 0],
      [
        ...[100, 0, 2, 1, 0, 0, 2],
        ...[100, 0, 2, 1, 2, 0, 2],
        ...[100, 0, 2, 2, 4, 0, 2],
        ...[100, 0, 2, 2, 0, 0, 2],
        ...[100, 0, 2, 2, 4, 0, 2],
      ],
    ])
    const rig = createDragonBones2D(decodeDragonBonesBinary2D(bytes), () => image, { blend: dragonBonesBlend2D })
    rig.sample(0.5)
    expect(rig.bone('root').x).toBe(4)
    rig.sample(1)
    expect(rig.bone('root').x).toBe(18)
  })

  it('keeps both signed parameter components and both coordinates of a 2D blend child', () => {
    const timeline = [{ name: 'axis', type: 42 }, { name: 'a', type: 40, x: -2, y: 3, offset: 7 }]
    const animation = [{ duration: 8, offset: [0, 0, 0], timeline }]
    const bytes = binary({ ...base, animation }, [
      [],
      [],
      [-10000, 5000, 2500, -7500, 4000],
      [],
      [0, 1, 8, 0],
      [100, 0, 2, 2, 0, 0, 2, 100, 0, 1, 1, 4, 0],
    ])
    expect(decodeDragonBonesBinary2D(bytes).armature).toMatchObject([{
      animation: [{
        timeline: [
          { name: 'axis', type: 42, frame: [{ x: -1, y: 0.5 }, { x: 0.25, y: -0.75 }] },
          { name: 'a', type: 40, x: -2, y: 3, frame: [{ value: 0.4 }] },
        ],
      }],
    }])
  })

  it('advances a packed action clock independently, without duplicating terminal events after a seek', () => {
    const animation = [{ duration: 8, offset: [0, 0, 0], action: 0, playTimes: 2 }]
    const actions = [{ name: 'open', type: 10 }, { name: 'close', type: 11 }]
    const bytes = binary({ ...base, actions, animation }, [
      [],
      [],
      [],
      [],
      [2, 1, 0, 8, 1, 1],
      [50, 25, 2, 0, 0, 0, 3],
    ])
    const rig = createDragonBones2D(decodeDragonBonesBinary2D(bytes), () => image)
    const names: string[] = []
    const record = (event: { name: string }) => names.push(event.name)
    rig.advance(0.375, record)
    expect(names).toEqual(['open', 'close'])
    rig.sample(0.5)
    rig.advance(2, record)
    expect(names).toEqual(['open', 'close', 'close'])
    expect(rig.time).toBe(2)
  })

  it('uses the FFD clock rather than the parent clock for the sparse last segment', () => {
    const arrays = packedMesh()
    arrays[5]![0] = 200
    const rig = createDragonBones2D(decodeDragonBonesBinary2D(binary(mesh, arrays)), () => image)
    rig.sample(0.5)
    expect([...rig.slots[0]!.mesh!.positions]).toEqual([7.25, 12, 14, 4, 9, 14])
  })

  it('bounds the header and every section to the supplied view, including unused sections', () => {
    const bytes = binary(base, [[0, 1], [2], [], [], [], []])
    expect(() => decodeDragonBonesBinary2D(bytes.subarray(0, 9))).toThrow(/header/)
    expect(() => decodeDragonBonesBinary2D(bytes.subarray(1))).toThrow(/magic/)
    expect(() => decodeDragonBonesBinary2D(bytes.subarray(0, bytes.length - 1))).toThrow(/section/)
    new DataView(bytes.buffer).setUint32(8, 0xFFFFFFFF, true)
    expect(() => decodeDragonBonesBinary2D(bytes)).toThrow(/header/)
    for (const start of [0, 2, 5, -1, 100]) {
      const bad = binary(base, [[0, 1], [2], [], [], [], []], (offset) => {
        offset[2] = start
      })
      expect(() => decodeDragonBonesBinary2D(bad)).toThrow(RangeError)
    }
  })

  it.each([
    [0, 3, 200],
    [0, 12, 2],
    [0, 9, 20],
    [1, 12, Number.NaN],
    [2, 0, 1],
    [2, 3, 7],
    [4, 4, 0],
    [4, 2, 17],
    [5, 2, 3],
    [5, 4, 9],
    [5, 6, 100],
  ])('rejects malformed section %i at element %i (%s) before playback', (section, element, value) => {
    const arrays = packedMesh()
    arrays[section]![element] = value
    expect(() => decodeDragonBonesBinary2D(binary(mesh, arrays))).toThrow(RangeError)
  })
})
