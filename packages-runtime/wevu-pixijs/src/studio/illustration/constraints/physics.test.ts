import type { Json } from '../json'
import type { Bone, Pose } from '../rig'
import { describe, expect, it } from 'vitest'
import { keys } from '../timeline'
import { physicsConstraint } from './physics'
import { compose } from './world'

function constraint(source: Json, tracks: Json = {}, length = 100, referenceScale = 100) {
  const pose = Object.freeze({ x: 0, y: 0, rotation: 0, shearX: 0, shearY: 0, scaleX: 1, scaleY: 1 })
  const bone: Bone = { pose, world: { x: 0, y: 0, a: 1, b: 0, c: 0, d: 1 }, children: [], inherit: 'normal', length }
  const joint = { bone, pose: { ...pose } }
  const update = physicsConstraint(source, tracks, keys, joint, referenceScale)
  return (time: number, movement: Partial<Pose> = {}) => {
    Object.assign(joint.pose, pose, movement)
    compose(bone, joint.pose)
    update(time, false)
    return { ...bone.world, local: { ...joint.pose } }
  }
}

describe('Spine physics', () => {
  it('lags continuously with a speed limit, then restores the moving anchor after a reset or seek', () => {
    const sample = constraint({ x: 1, limit: 10, strength: 0, fps: 10 }, {
      inertia: [{ value: 0 }, { time: 0.1, value: 1 }],
      reset: [{ time: 0.2 }],
    })
    sample(0)
    const moving = sample(0.05, { x: 20, y: 3 })
    expect(moving.x).toBeCloseTo(19.75)
    expect(moving.y).toBe(3)
    expect(moving.local.x).toBe(moving.x)
    expect(sample(0.05, { x: 20, y: 3 })).toEqual(moving)
    expect(sample(0.1, { x: 30 }).x).toBeCloseTo(29.25)
    expect(sample(0.21, { x: 40 }).x).toBe(40)
    expect(sample(0.26, { x: 50 }).x).toBeCloseTo(49.5)
    expect(sample(0.05, { x: 20 }).x).toBe(20)
  })

  it('steps keyed forces at the authored FPS, independent of render samples, with positive gravity down', () => {
    const source = { fps: 10, x: 1, y: 0.5, strength: 0, inertia: 0 }
    const tracks = {
      wind: [{ value: -2, curve: 'stepped' }, { time: 0.2, value: 2 }],
      gravity: [{ time: 0.1, value: 4 }],
      mass: [{ value: 2 }],
      damping: [{ value: 1 }],
      mix: [{ value: 1 }, { time: 0.2, value: 0.5 }],
    }
    const sample = constraint(source, tracks)
    sample(0)
    expect(sample(0.09).y).toBe(0)
    expect(sample(0.1).x).toBeCloseTo(-0.75)
    const rendered = sample(0.2)
    expect(rendered.x).toBeCloseTo(-0.5)
    expect(rendered.y).toBeCloseTo(1.5)
    const skipped = constraint(source, tracks)
    skipped(0)
    expect(skipped(0.2)).toEqual(rendered)
    const small = constraint(source, tracks, 10, 10)
    small(0)
    expect(small(0.2).y).toBeCloseTo(0.15)
  })

  it('uses strength to pull a displaced bone back and damping to dissipate velocity', () => {
    const sample = constraint({ x: 1, fps: 10 }, {
      strength: [{ value: 50 }],
      damping: [{ value: 0 }],
    })
    sample(0)
    expect(sample(0.1, { x: 10 }).x).toBeCloseTo(5)
    expect(sample(0.2, { x: 10 }).x).toBeCloseTo(7.5)
    expect(sample(0.3, { x: 10 }).x).toBeCloseTo(8.75)
  })

  it('distinguishes whole-bone rotation from shear X and preserves the tip under axial motion', () => {
    const rotate = constraint({ rotate: 1, strength: 0 })
    const shear = constraint({ shearX: 1, strength: 0 })
    const scale = constraint({ scaleX: 1, strength: 0 })
    rotate(0)
    shear(0)
    scale(0)
    const swung = rotate(0.1, { y: -100 })
    expect(swung.b).toBeCloseTo(Math.SQRT1_2)
    expect(swung.c).toBeCloseTo(-Math.SQRT1_2)
    const skewed = shear(0.1, { y: -100 })
    expect(skewed.b).toBeCloseTo(Math.SQRT1_2)
    expect(skewed.c).toBe(0)
    expect(skewed.d).toBe(1)
    const compressed = scale(0.1, { x: 25 })
    expect(compressed.x + compressed.a * 100).toBeCloseTo(100)
    expect(compressed.local.scaleX).toBeCloseTo(0.75)
  })

  it('projects forces onto mirrored axes and ignores tip channels on a zero-length bone', () => {
    const source = { rotate: 1, scaleX: 1, wind: 5, gravity: 10, strength: 0 }
    const mirrored = constraint(source)
    mirrored(0, { scaleX: -1 })
    const result = mirrored(0.1, { scaleX: -1 })
    expect(result.b).toBeGreaterThan(0)
    expect(Math.hypot(result.a, result.b)).toBeLessThan(1)
    const point = constraint(source, {}, 0)
    const first = point(0, { rotation: 400 })
    expect(point(0.1, { rotation: 400 })).toEqual(first)
  })

  it('rejects unsupported integration rates and invalid force units', () => {
    expect(() => constraint({ x: 1, fps: 0 })).toThrow(RangeError)
    expect(() => constraint({ rotate: 1 }, {}, 100, 0)).toThrow(RangeError)
  })

  it('does not double-count root motion, and reset clears the running force even while idle', () => {
    const sample = constraint({ x: 1, y: 1, rotate: 1, scaleX: 1, strength: 0, wind: 1, fps: 10 }, { reset: [{ time: 0.2 }] })
    sample(0)
    const moved = sample(0.05, { x: 3, y: 4 })
    expect(moved).toMatchObject({ x: 0, y: 0, a: 1, b: 0 })
    expect(sample(0.1, { x: 3, y: 4 }).x).toBeCloseTo(1)
    expect(sample(0.2, { x: 3, y: 4 }).x).toBe(3)
    expect(sample(0.3, { x: 3, y: 4 }).x).toBeCloseTo(4)
  })

  it('caps catch-up work and clears velocity and partial steps on rewind', () => {
    const sample = constraint({ x: 1, fps: 10, wind: 1, strength: 0 })
    sample(0)
    const jumped = sample(10000)
    expect(jumped.x).toBeGreaterThan(0)
    expect(jumped.x).toBeLessThan(1000)
    expect(sample(10000)).toEqual(jumped)
    sample(10000.09)
    expect(sample(0).x).toBe(0)
    expect(sample(0.02).x).toBe(0)
    expect(sample(0.1).x).toBeCloseTo(1)
  })
})
