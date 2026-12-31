import { describe, expect, it, vi } from 'vitest'
import { createRenderer2D } from '../2d'
import { createBitmapFont2D, createDragonBones2D, createSpine2D } from './illustration'

const blue = { image: { width: 64, height: 32 }, frame: { x: 8, y: 0, width: 8, height: 16 } }
const gold = { image: { width: 32, height: 16 }, frame: { x: 0, y: 0, width: 12, height: 12 } }
function resolve(path: string) {
  if (path === 'gold') {
    return gold
  }
  if (path === 'blue') {
    return blue
  }
  throw new Error(`Missing image: ${path}`)
}

describe('BMFont text', () => {
  const chars = [
    { id: 65, x: 2, y: 1, width: 5, height: 7, xadvance: 6, xoffset: -1, yoffset: 2 },
    { id: 0x20000, page: 1, x: 6, y: 0, width: 9, height: 8, xadvance: 10 },
    { id: 32, x: 0, y: 0, width: 0, height: 0, xadvance: 3 },
  ]
  const data = { common: { lineHeight: 10 }, chars, kernings: [{ first: 65, second: 0x20000, amount: -2 }] }

  it('positions multi-page astral glyphs with bearings, pair spacing, blank lines and advance-only spaces', () => {
    const font = createBitmapFont2D(data, [blue.image, gold.image])
    const line = font.layout('A\u{20000}\r\n\n A\r', { scale: 2, align: 'center', letterSpacing: 1 })
    expect([line.width, line.height]).toEqual([30, 80])
    expect(line.glyphs.map(g => g.toGlobal(0, 0))).toEqual([{ x: -2, y: 4 }, { x: 10, y: 0 }, { x: 11, y: 44 }])
    expect(line.root.hitTest(11, 1)).toMatchObject({ image: gold.image, frame: { x: 6, width: 9 } })
    expect(line.root.hitTest(8, 45)).toBeUndefined()
    expect(font.layout('A?\u{20000}').width).toBe(16)
    expect(font.layout('A?', { fallback: 0x20000 }).width).toBe(14)
  })

  it('draws the two native source rectangles in text order without blitting the space', () => {
    const font = createBitmapFont2D(data, [blue.image, gold.image])
    const context = {
      save: vi.fn(),
      restore: vi.fn(),
      setTransform: vi.fn(),
      clearRect: vi.fn(),
      drawImage: vi.fn(),
    }
    const renderer = createRenderer2D({ width: 32, height: 16, getContext: () => context })
    renderer.stage.addChild(font.layout('A \u{20000}').root)
    renderer.render()
    expect(context.drawImage.mock.calls).toEqual([
      [blue.image, 2, 1, 5, 7, -1, 2, 5, 7],
      [gold.image, 6, 0, 9, 8, 9, 0, 9, 8],
    ])
  })

  it('rejects absent pages and out-of-bounds source rectangles before creating sprites', () => {
    expect(() => createBitmapFont2D(data, [blue.image])).toThrow(/page/)
    expect(() => createBitmapFont2D(data, [blue.image, { width: 14, height: 8 }])).toThrow(/page/)
  })
})

const base = {
  bones: [{ name: 'arm', parent: 'body', x: 4, y: 1 }, { name: 'body', x: 2, y: 3 }],
  slots: [{ name: 'hand', bone: 'arm', attachment: 'ring' }],
  skins: { default: { hand: { ring: { path: 'blue', x: 2, width: 20, height: 6 } } } },
}

describe('Spine regions', () => {
  it('converts Y-up transforms without flipping the texture, even under mirrored nonuniform ancestors', () => {
    const rig = createSpine2D({
      ...base,
      bones: [base.bones[0], { ...base.bones[1], rotation: 90, scaleX: -2, scaleY: 3 }],
      animations: { turn: { bones: { arm: { rotate: [{ angle: 0 }, { time: 1, angle: 90 }] } } } },
    }, resolve, { loop: false })
    const sprite = rig.slots[0]!.sprite!
    expect(rig.sample(2)).toBe(1)
    expect(sprite.toGlobal(0, 0).x).toBeCloseTo(-7)
    expect(sprite.toGlobal(0, 0).y).toBeCloseTo(5)
    rig.sample(0.5)
    const point = sprite.toGlobal(1, 1)
    expect(point.x).toBeCloseTo(2 - 3 * (1 + Math.SQRT2))
    expect(point.y).toBeCloseTo(-3 + 2 * (4 + 2 * Math.SQRT2))
    expect(rig.root.hitTest(point.x, point.y)).toBe(sprite)
    rig.sample(-1)
    expect(sprite.toGlobal(0, 0).y).toBeCloseTo(9)
  })

  it('seeks stepped switches in slot order, hides absent names and restores setup before the first key', () => {
    const rig = createSpine2D({
      ...base,
      slots: [{ name: 'back', bone: 'body', attachment: 'blue' }, ...base.slots],
      skins: [{ name: 'default', attachments: { back: { blue: { x: 4, y: 1 } }, hand: { ring: { path: 'gold' }, band: { name: 'blue' } } } }],
      animations: {
        blink: {
          slots: { hand: { attachment: [{ time: 0.25 }, { time: 0.75, name: 'band' }] } },
          bones: { arm: { translate: [{ x: 0, curve: 'stepped' }, { time: 1, x: 10 }] } },
        },
      },
    }, resolve)
    const hand = rig.slots[1]!
    expect(rig.root.hitTest(6, -4)).toMatchObject(gold)
    rig.sample(0.25)
    expect(hand.sprite).toBeUndefined()
    expect(rig.root.hitTest(6, -4)).toBe(rig.slots[0]!.sprite)
    rig.sample(-0.25)
    expect(hand.sprite).toMatchObject(blue)
    expect(rig.root.hitTest(6, -4)).toBe(hand.sprite)
    rig.sample(1)
    expect(rig.root.hitTest(6, -4)).toMatchObject(gold)
  })

  it('uses absolute per-axis Spine 4 Bezier controls and preserves a full turn through its halfway point', () => {
    const rig = createSpine2D({
      ...base,
      skeleton: { spine: '4.2' },
      animations: { spin: { bones: { arm: {
        translate: [{ time: 1, x: 2, y: 3, curve: [1, 2, 3, 2, 1, 11, 3, 11] }, { time: 3, x: 10, y: 11 }],
        rotate: [{ time: 1, value: 0 }, { time: 3, value: 360 }],
      } } } },
    }, resolve)
    rig.sample(2)
    const point = rig.slots[0]!.sprite!.toGlobal(0, 0)
    expect(point.x).toBeCloseTo(7)
    expect(point.y).toBeCloseTo(-14)
    rig.sample(0.75)
    expect(rig.slots[0]!.sprite!.toGlobal(0, 0)).toEqual({ x: 8, y: -4 })
  })

  it('wraps a decimal multiple back to the first attachment rather than the end pose', () => {
    const hide = { slots: { hand: { attachment: [{ time: 0.05 }, { time: 0.1, name: 'ring' }] } } }
    const rig = createSpine2D({ ...base, animations: { hide } }, resolve)
    rig.sample(0.07)
    expect(rig.slots[0]!.sprite).toBeUndefined()
    expect(rig.sample(0.3)).toBe(0)
    expect(rig.slots[0]!.sprite).toMatchObject(blue)
  })

  it('rejects cycles, duplicates, unknown references and reordered timelines', () => {
    const source = (bones: object[]) => createSpine2D({ ...base, bones }, resolve)
    expect(() => source([{ name: 'arm', parent: 'other' }, { name: 'other', parent: 'arm' }])).toThrow(/cyclic/)
    expect(() => source([{ name: 'arm' }, { name: 'arm' }])).toThrow(/Duplicate/)
    expect(() => source([{ name: 'arm', parent: 'lost' }])).toThrow(/lost/)
    expect(() => source([{ name: 'body' }])).toThrow(/arm/)
    const animations = { bad: { bones: { arm: { rotate: [{ time: 2 }, { time: 1 }] } } } }
    expect(() => createSpine2D({ ...base, animations }, resolve)).toThrow(/unordered/)
  })
})

const bird = {
  name: 'bird',
  bone: [{ name: 'joint', transform: { x: 10, y: 4, scX: -2 } }],
  slot: [{ name: 'beak', parent: 'joint' }],
  skin: [{ slot: [{ name: 'beak', display: [{ name: 'gold', pivot: { x: 0, y: 1 } }, { name: 'gem', path: 'blue' }] }] }],
}

describe('DragonBones regions', () => {
  it('uses authored frame counts, signed scale, display indices, repeat count and last-loop hold', () => {
    const clip = {
      name: 'dip',
      duration: 10,
      playTimes: 2,
      bone: [{
        name: 'joint',
        translateFrame: [{ duration: 6, y: 2, tweenEasing: 0 }, { duration: 4, y: 14, tweenEasing: 0 }],
        scaleFrame: [{ duration: 6, x: 0.5 }, { duration: 4, x: -1 }],
      }],
      slot: [{ name: 'beak', displayFrame: [{ duration: 4 }, { duration: 2, value: -1 }, { duration: 4, value: 1 }] }],
    }
    const rig = createDragonBones2D({ frameRate: 10, armature: [{ ...bird, animation: [clip] }] }, resolve)
    const slot = rig.slots[0]!
    rig.sample(0.3)
    expect(slot.sprite!.toGlobal(1, 0).x).toBeCloseTo(9)
    expect(slot.sprite!.toGlobal(1, 0).y).toBeCloseTo(12)
    expect(rig.root.hitTest(8, 11)).toMatchObject(gold)
    expect(rig.root.hitTest(11, 11)).toBeUndefined()
    rig.sample(0.4)
    expect(slot.sprite).toBeUndefined()
    rig.sample(0.8)
    expect(slot.sprite).toMatchObject(blue)
    expect(slot.sprite!.toGlobal(1, 0).x).toBeCloseTo(12)
    expect(slot.sprite!.toGlobal(1, 0).y).toBeCloseTo(12)
    expect(rig.sample(3)).toBe(1)
    expect(slot.sprite!.toGlobal(0, 0).y).toBeCloseTo(18)
    rig.sample(1)
    expect(slot.sprite!.toGlobal(0, 0).y).toBeCloseTo(6)
    rig.sample(1.4)
    expect(slot.sprite).toBeUndefined()
  })

  it('reads combined transform frames and crosses ±180 by the short arc in canvas coordinates', () => {
    const frame = [
      { duration: 4, transform: { skX: 170, skY: 170 }, tweenEasing: 0 },
      { duration: 4, transform: { skX: -170, skY: -170, y: 8 } },
    ]
    const animation = [{ name: 'tilt', duration: 8, bone: [{ name: 'joint', frame }] }]
    const rig = createDragonBones2D({ armature: [{ ...bird, frameRate: 4, animation }] }, resolve)
    rig.sample(0.5)
    expect(rig.slots[0]!.sprite!.toGlobal(1, 0).x).toBeCloseTo(12)
    expect(rig.slots[0]!.sprite!.toGlobal(1, 0).y).toBeCloseTo(8)
  })

  it('keeps the final display after three decimal-length plays instead of wrapping the clip', () => {
    const slot = [{ name: 'beak', displayFrame: [{ duration: 1 }, { duration: 1, value: 1 }] }]
    const animation = [{ name: 'flash', duration: 2, playTimes: 3, slot }]
    const rig = createDragonBones2D({ frameRate: 20, armature: [{ ...bird, animation }] }, resolve)
    rig.sample(0.2)
    expect(rig.slots[0]!.sprite).toMatchObject(gold)
    rig.sample(0.3)
    expect(rig.slots[0]!.sprite).toMatchObject(blue)
  })

  it('rejects broken display references and invalid animation timing at import', () => {
    const slot = [{ name: 'beak', parent: 'joint', displayIndex: 2 }]
    expect(() => createDragonBones2D({ armature: [{ ...bird, slot }] }, resolve)).toThrow(/display/)
    expect(() => createDragonBones2D({ armature: [bird], frameRate: 0 }, resolve)).toThrow(RangeError)
  })
})
