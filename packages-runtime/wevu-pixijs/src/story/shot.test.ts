import { describe, expect, it } from 'vitest'
import { compileStoryShot, readStoryShot } from './shot'

const pose = { x: -2, y: 2, scale: 1, alpha: 0 }
const key = { at: 0, ...pose }
const end = { x: 2, y: -2, scale: 5, alpha: 1 }
const still = { duration: 1000, camera: [key], actors: [], captions: [] }
const actor = { id: 'Lead_1', keys: [key] }
const caption = { at: 0.25, text: '等一下' }

describe('story shot sampling', () => {
  it('seeks backwards across waits, exact cuts and delayed captions without advancing the shot', () => {
    const { sample } = compileStoryShot({
      ...still,
      camera: [{ ...key, ease: 'smooth' }, { at: 1, ...end }],
      actors: [{
        id: actor.id,
        keys: [{ ...key, ease: 'hold' }, { at: 0.5, ...end, ease: 'linear' }, { at: 0.75, ...pose }],
      }],
      captions: [caption, { at: 0.5, text: '出发' }],
    })
    const last = sample(2000)
    expect(last).toEqual({ progress: 1, camera: end, actors: [{ id: actor.id, ...pose }], caption: '出发' })
    expect(sample(625).actors[0]).toEqual({ id: actor.id, x: 0, y: 0, scale: 3, alpha: 0.5 })
    expect(sample(500)).toMatchObject({ actors: [{ id: actor.id, ...end }], caption: '出发' })
    expect(sample(499.9).actors[0]).toEqual({ id: actor.id, ...pose })
    expect(sample(250)).toEqual({
      progress: 0.25,
      camera: { x: -1.375, y: 1.375, scale: 1.625, alpha: 0.15625 },
      actors: [{ id: actor.id, ...pose }],
      caption: caption.text,
    })
    expect(sample(-1)).toEqual({ progress: 0, camera: pose, actors: [{ id: actor.id, ...pose }], caption: '' })
    expect(sample(1000)).toEqual(last)
  })

  it('rewrites existing frame slots across shots and clears stale captions and actors', () => {
    const duo = compileStoryShot({ ...still, actors: [actor, { ...actor, id: 'B' }], captions: [caption] })
    const solo = compileStoryShot({ ...still, actors: [{ id: 'C', keys: [key, { at: 1, ...end }] }] })
    const out = duo.sample(800)
    const { camera, actors } = out
    const [first, second] = actors
    expect(duo.sample(10, out)).toBe(out)
    expect(out.camera).toBe(camera)
    expect(out.actors).toBe(actors)
    expect(actors[0]).toBe(first)
    expect(actors[1]).toBe(second)
    expect(out.caption).toBe('')
    solo.sample(500, out)
    expect(actors).toEqual([{ id: 'C', x: 0, y: 0, scale: 3, alpha: 0.5 }])
    expect(actors[0]).toBe(first)
    compileStoryShot(still).sample(700, out)
    expect(actors).toEqual([])
    duo.sample(800, out)
    expect(actors).toEqual([{ id: actor.id, ...pose }, { id: 'B', ...pose }])
    expect(out.caption).toBe(caption.text)
    for (const ms of [NaN, Infinity, -Infinity]) {
      expect(() => solo.sample(ms, out)).toThrow(RangeError)
    }
    expect(out).toEqual(duo.sample(800))
  })
})

describe('story shot input', () => {
  it('detaches and freezes canonical JSON data and retains the compiled snapshot after edits', () => {
    const input = {
      ...still,
      camera: [{ ...key }],
      actors: [{ id: actor.id, keys: [{ ...key }] }],
      captions: [{ ...caption, text: `  ${caption.text}  ` }],
    }
    const shot = readStoryShot(input)
    const { sample } = compileStoryShot(input)
    input.camera[0]!.x = 0
    input.actors[0]!.keys[0]!.scale = 2
    input.actors[0]!.id = 'other'
    input.captions[0]!.text = '修改'
    expect(sample(250)).toEqual({ progress: 0.25, camera: pose, actors: [{ id: actor.id, ...pose }], caption: caption.text })
    expect(JSON.parse(JSON.stringify(shot))).toEqual({ ...still, actors: [actor], captions: [caption] })
    for (const part of [shot, shot.camera, shot.camera[0], shot.actors, shot.actors[0], shot.actors[0]!.keys, shot.actors[0]!.keys[0], shot.captions, shot.captions[0]]) {
      expect(Object.isFrozen(part)).toBe(true)
    }
  })

  it('accepts full tracks and captions through the last millisecond but rejects excess entries', () => {
    const camera = Array.from({ length: 24 }, (_, i) => ({ ...key, at: i / 23, scale: 0.1 }))
    const actors = Array.from({ length: 12 }, (_, i) => ({ id: `actor-${i}`, keys: camera }))
    const captions = Array.from({ length: 16 }, (_, i) => ({ at: i / 15, text: String(i).padStart(96, 'x') }))
    const full = { duration: 60000, camera, actors, captions }
    const { sample } = compileStoryShot(full)
    expect(sample(59999).caption).toBe(captions[14]!.text)
    expect(sample(60000).caption).toBe(captions[15]!.text)
    expect(sample(60000).actors[11]).toEqual({ id: 'actor-11', ...pose, scale: 0.1 })
    expect(() => readStoryShot({ ...still, actors: [...actors, actor] })).toThrow(RangeError)
    camera.splice(1, 0, { ...key, at: 0.01 })
    expect(() => readStoryShot({ ...still, camera })).toThrow(RangeError)
    captions.splice(1, 0, { ...caption, at: 0.01 })
    expect(() => readStoryShot({ ...still, captions })).toThrow(RangeError)
  })

  it('rejects missing, sparse, unordered and out-of-bounds data before sampling', () => {
    const sparse = [key]
    sparse.length = 2
    for (const patch of [
      ...[99, 100.5, 60001, NaN].map(duration => ({ duration })),
      { camera: [] },
      { camera: sparse },
      { camera: [{ ...key, at: 0.1 }] },
      { camera: [key, key] },
      { actors: [{ ...actor, keys: sparse }] },
      { actors: sparse.slice(1) },
      { actors: [actor, actor] },
      ...['constructor', 'prototype', '1foo', 'bad name', 'a'.repeat(41)].map(id => ({ actors: [{ ...actor, id }] })),
      { captions: sparse.slice(1) },
      { captions: [caption, caption] },
      { captions: [caption, { ...caption, at: 0 }] },
      ...[NaN, -0.1, 1.1].map(at => ({ captions: [{ ...caption, at }] })),
      ...['  ', 'a'.repeat(97), 1].map(text => ({ captions: [{ ...caption, text }] })),
    ]) {
      expect(() => readStoryShot({ ...still, ...patch })).toThrow()
    }
    for (const invalid of [
      { x: -2.01 },
      { y: 2.01 },
      { x: NaN },
      { scale: 0 },
      { scale: 5.1 },
      { alpha: -0.1 },
      { alpha: Infinity },
      { at: NaN },
      { at: 1.01 },
      { ease: 'toString' },
      { ease: null },
      { ease: () => 0 },
    ]) {
      expect(() => readStoryShot({ ...still, actors: [{ ...actor, keys: [key, { ...key, at: 1, ...invalid }] }] })).toThrow()
    }
  })
})
