import type { Joint } from './ik'
import type { RigPath } from './path'
import { describe, expect, it } from 'vitest'
import { keys } from '../timeline'
import { pathConstraint } from './path'
import { updateWorld } from './world'

function joint(length = 4, scaleX = 1): Joint {
  const pose = { x: 0, y: 0, rotation: 0, scaleX, scaleY: 1, shearX: 0, shearY: 0 }
  return {
    bone: { pose, world: { x: 0, y: 0, a: scaleX, b: 0, c: 0, d: 1 }, length, children: [], inherit: 'normal' },
    pose: { ...pose },
  }
}

function attachment(vertices: number[], closed = false): RigPath {
  const positions = new Float32Array(vertices.length)
  return { positions, closed, constantSpeed: true, update: () => positions.set(vertices) }
}

function expectPosition({ bone }: Joint, x: number, y: number) {
  expect(bone.world.x).toBeCloseTo(x, 6)
  expect(bone.world.y).toBeCloseTo(y, 6)
}

const arch = [91, 92, 0, 0, 0, 12, 12, 12, 12, 0, 93, 94]
const line = [91, 92, 0, 0, 4, 0, 8, 0, 12, 0, 93, 94]

describe('Spine path sampling', () => {
  it('ignores open end handles, follows the cubic tangent and extends both ends', () => {
    const active = { ...attachment(arch), constantSpeed: false, lengths: [24] }
    const bone = joint()
    const tracks = { position: [{ position: -3 }, { time: 1, position: 0 }, { time: 2, position: 30 }] }
    const update = pathConstraint({ positionMode: 'fixed' }, tracks, keys, false, () => active, [bone])
    update(2, true)
    expectPosition(bone, 12, -6)
    expect(bone.bone.world.b).toBeCloseTo(-1)
    update(0, false)
    expectPosition(bone, 0, -3)
    expect(bone.bone.world.b).toBeCloseTo(1)
    pathConstraint({ position: 0.5 }, {}, keys, true, () => active, [bone])(0, false)
    expectPosition(bone, 6, 9)
    expect(bone.bone.world.a).toBeCloseTo(1)
    expect(bone.pose.rotation).toBeCloseTo(0)
    expect(bone.bone.pose.x).toBe(0)
  })

  it('re-evaluates the selected attachment and uses setup curve lengths only for nonuniform speed', () => {
    const bone = joint()
    const nonuniform = attachment([0, 0, 0, 0, 0, 0, 0, 0, 80, 0, 0, 0])
    let active: RigPath | undefined = nonuniform
    const update = pathConstraint({ position: 0.125 }, {}, keys, true, () => active, [bone])
    update(0, false)
    expectPosition(bone, 10, 0)
    active = { ...nonuniform, constantSpeed: false, lengths: [80, 0] }
    update(0, false)
    expectPosition(bone, 80 / 512, 0)
    active = {
      ...attachment([0, 0, 0, 0, 4, 0, 8, 0, 12, 0, 12, 4, 12, 8, 12, 12, 0, 0]),
      constantSpeed: false,
      lengths: [1, 24, 0],
    }
    update(0, false)
    expectPosition(bone, 12, 24 / 23)
    active = undefined
    updateWorld(bone.bone)
    update(0, false)
    expectPosition(bone, 0, 0)
  })

  it('rejects malformed cumulative lengths before writing an invalid bone matrix', () => {
    const bone = joint()
    const active = { ...attachment([...line, 12, 0, 24, 0, 0, 0]), constantSpeed: false, lengths: [12, 8] }
    const update = pathConstraint({ position: 0.5 }, {}, keys, true, () => active, [bone])
    expect(() => update(0, false)).toThrow(/cumulative lengths/)
    expectPosition(bone, 0, 0)
  })

  it('uses the first incoming handle for the closing cubic and wraps both signs of distance', () => {
    const active = attachment([0, 8, 0, 0, 0, -8, 12, -8, 12, 0, 12, 8], true)
    const a = joint()
    const b = joint()
    const source = { position: -0.25, spacingMode: 'percent', spacing: 1.5 }
    pathConstraint(source, {}, keys, true, () => active, [a, b])(0, false)
    expectPosition(a, 6, 6)
    expectPosition(b, 6, -6)
    expect(a.bone.world.a).toBeCloseTo(-1)
    expect(b.bone.world.a).toBeCloseTo(1)
  })
})

describe('Spine path chains', () => {
  it('keeps a rigid tip connected but scales a flexible segment to span the curved chord', () => {
    const active = attachment(arch)
    const a = joint(5)
    const b = joint(5)
    const source = { spacingMode: 'percent', spacing: 0.5 }
    pathConstraint({ ...source, rotateMode: 'chain' }, {}, keys, true, () => active, [a, b])(0, false)
    const span = Math.hypot(6, 9)
    expectPosition(b, 30 / span, 45 / span)
    expect(a.bone.world.b).toBeCloseTo(9 / span)
    updateWorld(a.bone)
    updateWorld(b.bone)
    pathConstraint({ ...source, rotateMode: 'chainScale' }, {}, keys, true, () => active, [a, b])(0, false)
    expectPosition(b, 6, 9)
    expect(a.bone.world.a * 5).toBeCloseTo(6)
    expect(a.bone.world.b * 5).toBeCloseTo(9)
    expect(b.bone.world.a * 5).toBeCloseTo(6)
    expect(b.bone.world.b * 5).toBeCloseTo(-9)
    expect(b.pose.scaleX).toBeCloseTo(span / 5)
    expect(b.bone.pose.scaleX).toBe(1)
  })

  it('retains the tangent for zero spacing even when the previous rigid tip is off the curve', () => {
    const active = attachment(arch)
    const a = joint()
    const b = joint()
    const source = { rotateMode: 'chain', spacingMode: 'fixed', spacing: 0 }
    pathConstraint(source, {}, keys, true, () => active, [a, b])(0, false)
    expectPosition(b, 0, 4)
    expect(b.bone.world.b).toBeCloseTo(1)
  })

  it('blends legacy paired translations and offsets rotation with the current target reflection', () => {
    const active = attachment(line)
    const a = joint(3, 2)
    const b = joint()
    const source = { position: 0.25, spacing: 1, rotateMode: 'chain', rotation: 90 }
    const tracks = { mix: [{ rotateMix: 0, translateMix: 0 }, { time: 1, rotateMix: 1, translateMix: 1 }] }
    const target = joint().bone.world
    const update = pathConstraint(source, tracks, keys, false, () => active, [a, b], target)
    update(0.5, false)
    expectPosition(a, 1.5, 0)
    expectPosition(b, 5.5, 0)
    expect(a.bone.world.b).toBeCloseTo(-Math.SQRT2)
    target.a = -1
    updateWorld(a.bone)
    updateWorld(b.bone)
    update(1, true)
    expectPosition(b, 11, 0)
    expect(a.bone.world.b).toBeCloseTo(2)
  })

  it('samples modern absolute channel curves and deformed geometry independently when seeking', () => {
    const active = attachment(line)
    active.update = (time, last) => {
      active.positions.set(line)
      for (let i = 3; i < 11; i += 2) {
        active.positions[i] = last ? 20 : time * 4
      }
    }
    const a = joint()
    const b = joint()
    const source = { positionMode: 'fixed', spacingMode: 'fixed', position: 1, spacing: 2, rotation: 90 }
    const tracks = {
      position: [{ time: 1, value: 2 }, { time: 3, value: 6 }],
      spacing: [{ time: 1, value: 2, curve: 'stepped' }, { time: 3, value: 5 }],
      mix: [{ time: 1, mixRotate: 0, mixX: 0, mixY: 0, curve: [1, 0, 3, 1, 1, 0, 3, 0, 1, 1, 3, 1] }, { time: 3 }],
    }
    const update = pathConstraint(source, tracks, keys, true, () => active, [a, b])
    update(3, true)
    expectPosition(b, 11, 20)
    updateWorld(a.bone)
    updateWorld(b.bone)
    update(2, false)
    expect(b.bone.world.x).toBeCloseTo(0.75, 4)
    expect(b.bone.world.y).toBeCloseTo(7, 4)
    expect(b.bone.world.b).toBeCloseTo(-Math.SQRT1_2, 4)
    updateWorld(a.bone)
    updateWorld(b.bone)
    update(0, false)
    expectPosition(b, 3, 0)
    expect(b.bone.world.b).toBeCloseTo(-1)
  })
})
