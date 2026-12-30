import type { Json } from './json'
import { describe, expect, it } from 'vitest'
import { spineConstraints } from './constraints'
import { dragonTracks } from './dragonTracks'
import { buildRig } from './rig'
import { dragonSlots, spineSlots } from './slotTracks'
import { keys } from './timeline'

function rig(definitions: Json[]) {
  const slots = definitions.map(slot => ({ bone: 'joint', ...slot }))
  return buildRig([{ name: 'joint' }], slots, true, () => ({ x: 0, y: 0, rotation: 0, shearX: 0, shearY: 0, scaleX: 1, scaleY: 1 }), (slot) => {
    slot.node.rect({ width: 4, height: 4, color: slot.name })
  })
}

const layers = [{ name: 'back' }, { name: 'mid' }, { name: 'front' }]

describe('Spine slot timelines', () => {
  it('seeks independent absolute RGB and alpha curves and restores setup before the first keys', () => {
    const slots = [{ name: 'lamp', color: 'ff800040', blend: 'additive' }]
    const lamp = {
      rgb: [{ time: 1, color: '000000', curve: [1, 0, 3, 0, 1, 1, 3, 1, 1, 0, 3, 1] }, { time: 3, color: 'ffffff' }],
      alpha: [{ time: 1, value: 0.2 }, { time: 3, value: 1 }],
    }
    const setup = rig(slots)
    const track = spineSlots({ slots }, { slots: { lamp } }, setup.slots, keys, true)
    const slot = setup.slots.get('lamp')!
    track.update(2, false)
    expect(slot.tint[0]).toBeCloseTo(0.125)
    expect(slot.tint[1]).toBeCloseTo(0.875)
    expect(slot.tint[2]).toBeCloseTo(0.5)
    expect(slot.node.alpha).toBeCloseTo(0.6)
    expect(slot.node.blendMode).toBe('lighter')
    track.update(0, false)
    expect(slot.tint).toEqual([1, 128 / 255, 0])
    expect(slot.node.alpha).toBe(64 / 255)
  })

  it('samples stepped two-color frames and restores the original hit target on reset or rewind', () => {
    const setup = rig(layers)
    const clip = {
      slots: {
        back: { twoColor: [{ light: 'ff000080', dark: '0000ff', curve: 'stepped' }, { time: 1, light: '00ff00ff', dark: 'ff0000' }] },
        mid: { color: [{ color: '00000000' }, { time: 1, color: 'ffffffff' }] },
      },
      draworder: [{ time: 0.25, offsets: [{ slot: 'back', offset: 2 }, { slot: 'front', offset: -2 }] }, { time: 1 }],
    }
    const tracks = spineSlots({ slots: layers }, clip, setup.slots, keys, false)
    const playback = setup.playback(1, 1, spineConstraints({}, clip, setup.bones, keys, false), tracks)
    const back = setup.slots.get('back')!
    playback.sample(0.5)
    expect(playback.root.hitTest(1, 1)).toMatchObject({ color: 'back' })
    expect(back.tint).toEqual([1, 0, 0])
    expect(back.dark).toEqual([0, 0, 1])
    expect(back.node.alpha).toBe(128 / 255)
    expect(setup.slots.get('mid')!.tint).toEqual([0.5, 0.5, 0.5])
    playback.sample(1)
    expect(back.dark).toEqual([1, 0, 0])
    expect(playback.root.hitTest(1, 1)).toMatchObject({ color: 'front' })
    playback.sample(0.5)
    playback.sample(0)
    expect(playback.root.hitTest(1, 1)).toMatchObject({ color: 'front' })
  })

  it('keeps simultaneous events in author order, merges overrides and includes event-only duration', () => {
    const source = { events: { hit: { int: 2, float: 1.5, string: 'right', audio: 'tap', volume: 0.5 }, spark: {} } }
    const clip = { events: [{ time: 1, name: 'hit', int: 0, string: '', balance: -1 }, { time: 1, name: 'spark' }, { name: 'hit' }] }
    let duration = 0
    const { events } = spineSlots(source, clip, new Map(), (v) => {
      const track = keys(v)
      duration = Math.max(duration, track[track.length - 1]?.time ?? 0)
      return track
    }, true)
    expect(duration).toBe(1)
    expect(events).toMatchObject([
      { name: 'hit', time: 0, int: 2, string: 'right' },
      { name: 'hit', time: 1, int: 0, float: 1.5, string: '', audio: 'tap', volume: 0.5, balance: -1 },
      { name: 'spark', time: 1 },
    ])
  })
})

describe('DragonBones slot timelines', () => {
  it('applies signed offsets before opacity and interpolates back to frame zero except during the last play', () => {
    const slot = [{ name: 'lamp', blendMode: 10 }]
    const colorFrame = [{ duration: 2, value: { aM: 0, rM: 0, aO: 51, bO: -51 }, tweenEasing: 0 }, { duration: 2, tweenEasing: 0 }]
    const clip = { slot: [{ name: 'lamp', colorFrame }], timeline: [{ type: 24, name: 'lamp', frame: [{ value: 0.6 }] }] }
    const setup = rig(slot)
    const { update } = dragonSlots({ slot }, setup.slots, dragonTracks({ slot }, { duration: 4, ...clip }, 4, 1))
    const lamp = setup.slots.get('lamp')!
    update(0.75, false)
    expect(lamp.tint).toEqual([0.5, 1, 1])
    expect(lamp.node.blendMode).toBe('multiply')
    expect(lamp.offset).toEqual([0, 0, -0.1, 0.1])
    expect(lamp.alphaMultiplier).toBe(0.5)
    expect(lamp.node.alpha).toBe(0.6)
    update(0.75, true)
    expect(lamp.tint).toEqual([1, 1, 1])
    expect(lamp.offset).toEqual([0, 0, 0, 0])
    update(0, false)
    expect(lamp.alphaMultiplier).toBe(0)
    expect(lamp.node.alpha).toBe(0.6)
  })

  it('sorts by DragonBones layer before relative order and retains unanimated setup color and alpha', () => {
    const slot = [{ name: 'back', color: { rM: 50, aM: 20 }, alpha: 0.5, zIndex: 1 }, { name: 'front' }]
    const setup = rig(slot)
    const clip = {
      zOrder: { frame: [{ zOrder: [0, 1] }] },
      timeline: [{ type: 23, name: 'front', frame: [{ duration: 2, value: 1 }, { value: 2 }] }],
    }
    const { update } = dragonSlots({ slot }, setup.slots, dragonTracks({ slot }, { duration: 4, ...clip }, 4, 1))
    const back = setup.slots.get('back')!
    const front = setup.slots.get('front')!
    update(0.5, false)
    expect(front.node.zIndex).toBeGreaterThan(back.node.zIndex)
    update(0, false)
    expect(front.node.zIndex).toBeLessThan(back.node.zIndex)
    expect(back.node.alpha).toBe(0.1)
    expect(back.tint).toEqual([0.5, 1, 1])
  })

  it('combines display-frame color, named events and relative order without accumulating shifts', () => {
    const slot = layers.map(item => ({ ...item, parent: 'joint' }))
    const clip = {
      frame: [{ duration: 3 }, { duration: 0, event: 'release' }, { events: [{ name: 'end', ints: [-2], strings: [''] }], action: 'not-an-event' }],
      slot: [{ name: 'back', frame: [{ duration: 1, color: { aM: 40 } }, { color: { bM: 25 }, event: 'flash' }] }],
      bone: [{ name: 'joint', frame: [{ sound: 'tick' }, { actions: [{ type: 10, name: 'impact', floats: [0.5] }] }] }],
      zOrder: { frame: [{ duration: 1 }, { duration: 2, zOrder: [0, 2] }, { zOrder: [] }] },
    }
    const setup = rig(slot)
    const { events, update } = dragonSlots({ slot }, setup.slots, dragonTracks({ slot }, { duration: 4, ...clip }, 4, 1))
    const back = setup.slots.get('back')!
    update(0.25, false)
    expect(Array.from(setup.slots.values(), s => s.node.zIndex)).toEqual([2, 0, 1])
    expect(back.tint).toEqual([1, 1, 0.25])
    update(0.75, false)
    expect(back.node.zIndex).toBe(0)
    update(0, false)
    expect(back.node.alpha).toBe(0.4)
    expect(events).toMatchObject([
      { name: 'tick', time: 0, type: 'sound', bone: 'joint' },
      { name: 'impact', time: 0.25, floats: [0.5] },
      { name: 'flash', time: 0.25, slot: 'back', bone: 'joint' },
      { name: 'release', time: 0.75 },
      { name: 'end', time: 0.75, ints: [-2], strings: [''] },
    ])
  })
})

it('rejects duplicate destinations, impossible shifts and truncated index/offset pairs at import', () => {
  const { slots } = rig(layers)
  const offsets = [{ slot: 'back', offset: 1 }, { slot: 'front', offset: -1 }]
  expect(() => spineSlots({ slots: layers }, { drawOrder: [{ offsets }] }, slots, keys, false)).toThrow(/draw order/)
  for (const pairs of [[0], [0, 3], [1, -1, 1, 1], [1, -1, 0, 1]]) {
    const clip = { zOrder: { frame: [{ zOrder: pairs }] } }
    expect(() => dragonSlots({ slot: layers }, slots, dragonTracks({ slot: layers }, clip, 1, 1))).toThrow(RangeError)
  }
})
