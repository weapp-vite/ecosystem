import { describe, expect, it } from 'vitest'
import { createDragonBones2D, createSpine2D } from './illustration'
import { createDragonBonesAtlas2D, createSpineAtlas2D } from './rig'

const image = { width: 48, height: 32 }
const resolve = () => ({ image, frame: { x: 4, y: 0, width: 24, height: 16 } })
const quad = { type: 'mesh', uvs: [0, 0, 1, 0, 1, 1, 0, 1], triangles: [0, 1, 2, 0, 2, 3] }
const slots = [{ name: 'surface', attachment: 'page', bone: 'base' }]
const bones = [{ name: 'base' }]

describe('public skeletal playback', () => {
  it('dispatches coincident keys once per crossing, preserves payloads and seeks silently', () => {
    const rig = createSpine2D({
      bones,
      events: { a: { int: 5 }, b: {}, c: {} },
      animations: { loop: { events: [{ name: 'a' }, { time: 0.25, name: 'b' }, { time: 0.25, name: 'c' }, { time: 1, name: 'b' }] } },
    }, resolve)
    const emitted: string[] = []
    const collect = (event: { name: string }) => emitted.push(event.name)
    rig.advance(0, collect)
    rig.advance(0.25, collect)
    expect(emitted).toEqual(['a', 'b', 'c'])
    rig.advance(1.75, collect)
    expect(emitted).toEqual(['a', 'b', 'c', 'b', 'a', 'b', 'c', 'b', 'a'])
    expect(rig.events[0]?.int).toBe(5)
    rig.sample(0.25)
    rig.advance(0.5, collect)
    expect(emitted).toHaveLength(9)
    expect(() => rig.advance(Number.POSITIVE_INFINITY, collect)).toThrow(RangeError)
    expect(rig.time).toBe(0.75)
  })

  it('does not replay the first DragonBones key on the final boundary', () => {
    const rig = createDragonBones2D({ frameRate: 10, armature: [{
      name: 'bird',
      bone: bones,
      animation: [{ name: 'hop', duration: 10, playTimes: 2, frame: [{ duration: 5, event: 'hop' }, { duration: 5, event: 'land' }] }],
    }] }, resolve)
    const events: string[] = []
    expect(rig.advance(4, e => events.push(e.name))).toBe(1)
    expect(events).toEqual(['hop', 'land', 'hop', 'land'])
    expect(rig.time).toBe(2)
  })

  it('seeks a linked mesh with parent FFD, restores hits after switching back to a region', () => {
    const rig = createSpine2D({
      bones,
      slots,
      skins: [
        { name: 'default', attachments: { surface: { paper: { ...quad, vertices: [0, 0, 20, 0, 20, -20, 0, -20] }, dot: { x: 100 } } } },
        { name: 'night', attachments: { surface: { page: { type: 'linkedmesh', parent: 'paper' } } } },
      ],
      animations: { fold: {
        attachments: { default: { surface: { paper: { deform: [{}, { time: 1, vertices: [0, 0, 20, 0, 20, 0] }] } } } },
        slots: { surface: { attachment: [{ time: 0.8, name: 'dot' }, { time: 1, name: 'page' }] } },
      } },
    }, resolve, { skin: 'night' })
    const slot = rig.slots[0]!
    const points = slot.mesh!.positions
    expect(rig.root.hitTest(25, 6)).toBeUndefined()
    rig.sample(0.5)
    expect(rig.root.hitTest(25, 6)).toBe(slot.sprite)
    expect(points[2]).toBe(30)
    rig.sample(0.92)
    expect(slot.mesh).toBeUndefined()
    expect(rig.root.hitTest(100, 0)).toBe(slot.sprite)
    rig.sample(0)
    expect(slot.mesh!.positions).toBe(points)
    expect(rig.root.hitTest(15, 15)).toBe(slot.sprite)
    expect(rig.root.hitTest(25, 6)).toBeUndefined()
  })

  it('clips hit testing through transformed ancestors and stops at the named slot inclusively', () => {
    const rig = createSpine2D({
      bones,
      slots: [{ name: 'mask', bone: 'base', attachment: 'crop' }, ...slots, { name: 'edge', bone: 'base', attachment: 'lamp' }],
      skins: { default: {
        mask: { crop: { type: 'clipping', end: 'surface', vertexCount: 6, vertices: [0, 0, 18, 0, 18, -6, 6, -6, 6, -18, 0, -18] } },
        surface: { page: { x: 9, y: -9, width: 18, height: 18, rotation: 90 } },
        edge: { lamp: { x: 30, width: 4, height: 4 } },
      } },
    }, resolve)
    const slot = rig.slots[1]!
    rig.root.x = 50
    rig.root.scaleX = -2
    expect(rig.root.hitTest(44, 12)).toBe(slot.sprite)
    expect(rig.root.hitTest(26, 12)).toBeUndefined()
    expect(rig.root.hitTest(-10, 0)).toBe(rig.slots[2]!.sprite)
  })

  it('drives an attached joint along an open cubic path without resolving the path as an image', () => {
    const rig = createSpine2D({
      bones: [...bones, { name: 'cart', length: 10 }],
      slots: [{ name: 'rail', bone: 'base', attachment: 'route' }],
      skins: { default: { rail: { route: { type: 'path', vertexCount: 6, vertices: [-1, 0, 0, 0, 10, 0, 20, 0, 30, 0, 31, 0] } } } },
      path: [{ name: 'move', target: 'rail', bones: ['cart'], positionMode: 'percent', rotateMode: 'tangent' }],
      animations: { ride: { path: { move: { position: [{ position: 0 }, { time: 1, position: 1 }] } } } },
    }, () => { throw new Error('unexpected lookup') })
    rig.sample(0.5)
    expect(rig.bone('cart').x).toBeCloseTo(15)
    expect(rig.bone('cart').a).toBeCloseTo(1)
  })

  it('uses the correct atlas page, Y origin and rotation for Spine and DragonBones', () => {
    const tiny = { width: 12, height: 8 }
    const frame = createSpineAtlas2D('a.png\nsize: 48,32\nleaf\n xy: 4,4\n size: 12,8\n orig: 14,13\n offset: 0,2\n\nb.png\ntip\n bounds: 0,0,8,12\n rotate: true', page => page === 'a.png' ? image : tiny)
    expect(frame('leaf').frame.trim?.offsetY).toBe(3)
    expect(frame('tip')).toMatchObject({ image: tiny, halfTurn: true, frame: { rotated: true, width: 12, height: 8 } })
    const dragon = createDragonBonesAtlas2D({ imagePath: 'a', SubTexture: [{ name: 'button', x: 0, y: 0, width: 7, height: 5, frameWidth: 12, frameHeight: 12, frameX: -1, frameY: -3 }] }, () => image)
    expect(dragon('button').frame.trim).toMatchObject({ offsetX: 1, offsetY: 3 })
    expect(() => createSpineAtlas2D('a.png\ntip\nbounds: 3,0,10,1', () => tiny)).toThrow(/region/)
    expect(() => createSpineAtlas2D('a.png\ntip\nbounds: 0,0,1,1\ntip\nbounds: 0,0,1,1', () => tiny)).toThrow(/duplicate/)
  })

  it('rejects cycles and missing clipping endpoints before drawing', () => {
    const attempt = (page: object) => createSpine2D({ bones, slots, skins: { default: { surface: { page } } } }, resolve)
    expect(() => attempt({ type: 'linkedmesh', parent: 'page' })).toThrow(/Cyclic/)
    expect(() => attempt({ type: 'clipping', vertexCount: 3, vertices: [0, 0, 3, 0, 3, 3], end: 'missing' })).toThrow(/missing/)
  })
})
