import type { Json } from './illustration/json'
import { describe, expect, it } from 'vitest'
import { createDragonBones2D } from './illustration'
import { dragonBonesBlend2D } from './runtimeRig'

const resolve = () => ({ image: { width: 8, height: 8 }, frame: { x: 0, y: 0, width: 8, height: 8 } })
const armature = {
  name: 'stage',
  bone: [{ name: 'child', parent: 'root', alpha: 0.5 }, { name: 'root', alpha: 0.8 }],
  slot: [{ name: 'piece', parent: 'child', alpha: 0.5, color: { aM: 50 } }, { name: 'plain', parent: 'root' }],
  skin: [{ slot: [{ name: 'piece', display: [{ name: 'cloth', type: 2, vertices: [0, 0, 4, 0, 0, 4], uvs: [0, 0, 1, 0, 0, 1], triangles: [0, 1, 2] }] }] }],
}
function scene(...animation: Json[]) {
  return { frameRate: 8, armature: [{ ...armature, animation }] }
}

const ramp = [{ duration: 8, value: 0, tweenEasing: 0 }, { duration: 0, value: 1 }]

describe('DragonBones independent timelines', () => {
  it('uses cumulative seconds per channel, explicit terminal keys, slot clocks and inherited opacity on rewind', () => {
    const data = scene({
      name: 'run',
      duration: 8,
      playTimes: 2,
      bone: [{ name: 'root', scale: 2, translateFrame: [{ duration: 8, tweenEasing: 0 }, { x: 8 }] }],
      slot: [{ name: 'piece', colorFrame: [{ color: { aM: 50 } }] }],
      timeline: [
        { name: 'root', type: 12, offset: 0.25, frame: [{ duration: 8, tweenEasing: 0 }, { x: 90 }] },
        { name: 'root', type: 60, scale: 0.5, frame: ramp },
        { name: 'piece', type: 24, offset: -0.25, frame: ramp },
        { name: 'piece', type: 20, scale: 2, frame: [{ duration: 4 }, { value: -1 }] },
      ],
    })
    const rig = createDragonBones2D(data, resolve)
    const [piece, plain] = rig.slots
    rig.sample(0.375)
    expect(rig.bone('root').x).toBe(1.5)
    expect(rig.bone('root').a).toBeCloseTo(Math.cos(Math.PI * 0.625 / 2))
    expect(piece!.node.alpha).toBe(0.75 * 0.5 * 0.125 * 0.5)
    expect(plain!.node.alpha).toBe(0.75)
    rig.sample(1.5)
    expect(piece!.sprite).toBeUndefined()
    expect(rig.bone('root').x).toBe(6)
    expect(plain!.node.alpha).toBe(1)
    rig.sample(1.999)
    expect(rig.bone('root').x).toBeCloseTo(7.996)
    // 主动画结束时，半速轨只走完第一轮，尚未到该轨的 playTimes 上限。
    rig.sample(2)
    expect(rig.bone('root').x).toBe(0)
    expect(plain!.node.alpha).toBe(1)
    rig.sample(0.375)
    expect(piece!.sprite).toBeDefined()
    expect(plain!.node.alpha).toBe(0.75)
  })

  it('merges typed bone actions onto the authored event clock independently of bone playback', () => {
    const rig = createDragonBones2D(scene({
      name: 'cue',
      duration: 8,
      timeline: [
        { type: 10, name: 'root', scale: 2, frame: [{ duration: 4 }, { event: 'mark', transform: { x: 4 } }] },
        { type: 0, frame: [{ duration: 4 }, { sound: 'bell' }] },
      ],
    }), resolve)
    const seen: string[] = []
    rig.advance(0.5, event => seen.push(event.name))
    expect(seen).toEqual(['mark', 'bell'])
    expect(rig.bone('root').x).toBe(0)
    rig.advance(0.5, event => seen.push(event.name))
    expect(rig.bone('root').x).toBe(4)
    expect(seen).toEqual(['mark', 'bell'])
  })

  it('uses scaled clip seconds for events, independent FFD offsets, and never compounds setup alpha', () => {
    const rig = createDragonBones2D(scene({
      name: 'wave',
      duration: 8,
      scale: 2,
      frame: [{ duration: 4 }, { duration: 4, event: 'mid' }, { duration: 0, sound: 'end' }],
      timeline: [{ type: 22, name: 'cloth', scale: 2, offset: 0.25, frame: [{ tweenEasing: 0 }, { position: 8, offset: 1, value: [8] }] }],
    }), resolve)
    const seen: string[] = []
    const mesh = rig.slots[0]!.mesh!
    expect(rig.duration).toBe(2)
    expect(mesh.positions[1]).toBe(2)
    rig.advance(1, event => seen.push(event.name))
    expect(seen).toEqual(['mid'])
    expect(mesh.positions[1]).toBe(4)
    rig.advance(3, event => seen.push(event.name))
    expect(seen).toEqual(['mid', 'end'])
    expect(mesh.positions[1]).toBe(6)
    expect(rig.slots[0]!.node.alpha).toBeCloseTo(0.1)
  })
})

const blend = { blend: dragonBonesBlend2D }
const clips = [
  {
    name: 'control',
    duration: 8,
    frame: [{ duration: 8 }, { event: 'done' }],
    timeline: [
      { type: 40, name: 'axis', frame: ramp },
      { type: 41, name: 'axis', frame: [{ value: 0.5 }] },
      { type: 42, name: 'axis', frame: [{ duration: 8, x: -1, tweenEasing: 0 }, { x: 1 }] },
    ],
  },
  {
    name: 'axis',
    duration: 8,
    blendType: '1D',
    timeline: [{ type: 40, name: 'low', x: -1, frame: ramp }, { type: 40, name: 'high', x: 1, frame: ramp }],
  },
  {
    name: 'low',
    duration: 8,
    bone: [{ name: 'root', frame: [{ duration: 8, tweenEasing: 0 }, { transform: { x: 8 } }] }],
    ffd: [{ name: 'cloth', slot: 'piece', frame: [{ vertices: [4] }] }],
  },
  {
    name: 'high',
    duration: 16,
    frame: [{ event: 'child' }],
    bone: [{ name: 'root', translateFrame: [{ duration: 16, tweenEasing: 0 }, { x: 24 }] }],
    timeline: [{ type: 22, name: 'cloth', frame: [{ value: [12] }] }],
  },
]

describe('DragonBones animation timelines', () => {
  it('mixes split and combined bone keys and sparse deformations in local space before skinning', () => {
    const rig = createDragonBones2D(scene(...clips), resolve, blend)
    const seen: string[] = []
    const mesh = rig.slots[0]!.mesh!
    rig.advance(0.5, event => seen.push(event.name))
    expect(rig.bone('root').x).toBe(4)
    expect(mesh.positions[0]).toBe(8)
    rig.advance(0.5, event => seen.push(event.name))
    expect(seen).toEqual(['done'])
    expect(rig.bone('root').x).toBe(12)
    expect(mesh.positions[0]).toBe(18)
    rig.sample(0)
    expect(mesh.positions[0]).toBe(2)
    rig.sample(0.5)
    expect(mesh.positions[0]).toBe(8)
  })

  it('uses the exposed root parameter and rejects unresolved, cyclic and unhandled tracks at import', () => {
    const data = scene(...clips)
    const rig = createDragonBones2D(data, resolve, { ...blend, animation: 'axis', parameterX: 0.5 })
    rig.sample(1)
    expect(rig.bone('root').x).toBe(20)
    expect(() => createDragonBones2D(data, resolve)).toThrow(/dragonBonesBlend2D/)
    expect(() => createDragonBones2D(scene(clips[0]!), resolve, blend)).toThrow(/axis/)
    const self = { name: 'self', timeline: [{ type: 40, name: 'self', frame: ramp }] }
    expect(() => createDragonBones2D(scene(self), resolve, blend)).toThrow(/Cyclic/)
    expect(() => createDragonBones2D(scene({ name: 'bad', timeline: [{ type: 51 }] }), resolve)).toThrow(/51/)
    expect(() => createDragonBones2D(scene({ name: 'bad', bone: [{ name: 'root', scale: 0, frame: [{}] }] }), resolve)).toThrow(/scale/)
  })
})
