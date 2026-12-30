import type { Inheritance } from './constraints'
import type { Bone, Pose, Update } from './rig'
import { describe, expect, it } from 'vitest'
import { dragonConstraints, inheritance, spineConstraints, updateWorld } from './constraints'
import { dragonTracks } from './dragonTracks'
import { keys } from './timeline'

function skeleton() {
  const bones = new Map<string, Bone>()
  function add(key: string, pose: Partial<Pose>, parent?: Bone, length = 0, inherit: Inheritance = 'normal') {
    const bone: Bone = {
      pose: { x: 0, y: 0, rotation: 0, shearX: 0, shearY: 0, scaleX: 1, scaleY: 1, ...pose },
      world: { x: 0, y: 0, a: 1, b: 0, c: 0, d: 1 },
      children: [],
      length,
      inherit,
    }
    if (parent) {
      bone.parent = parent
      parent.children.push(bone)
    }
    bones.set(key, bone)
    return bone
  }
  function sample(update: Update, time = 0, last = false) {
    for (const bone of bones.values()) {
      updateWorld(bone)
    }
    update(time, last)
  }
  return { bones, add, sample }
}

function position(bone: Bone, x: number, y: number) {
  expect(bone.world.x).toBeCloseTo(x, 6)
  expect(bone.world.y).toBeCloseTo(y, 6)
}

const arm = { name: 'reach', target: 'goal', bones: ['upper', 'lower'] }

describe('Spine IK', () => {
  it('aims the signed axis, blends stretch and restores the unkeyed pose on seek', () => {
    const { bones, add, sample } = skeleton()
    const joint = add('lower', { scaleX: -1 }, undefined, 4)
    const tip = add('tip', { x: 4 }, joint)
    add('goal', { y: 8 })
    const source = { ik: [{ ...arm, bones: ['lower'], mix: 0, uniform: true }] }
    const clip = { ik: { reach: [{ time: 1, mix: 0, stretch: true }, { time: 2, mix: 1, stretch: true }] } }
    const update = spineConstraints(source, clip, bones, keys, false)
    sample(update, 2)
    position(tip, 0, 8)
    expect(Math.hypot(joint.world.c, joint.world.d)).toBeCloseTo(2)
    sample(update, 1.5)
    position(tip, -3 * Math.SQRT2, 3 * Math.SQRT2)
    sample(update, 0.1)
    position(tip, -4, 0)
    expect(joint.pose).toMatchObject({ rotation: 0, scaleX: -1, scaleY: 1 })
  })

  it.each([1, -1])('reaches through nonuniform ancestors and mirrored local scales (%i)', (scale) => {
    const { bones, add, sample } = skeleton()
    const parent = add('parent', { x: 3, scaleX: scale * 2, scaleY: 3 })
    const upper = add('upper', { scaleX: -1 }, parent, 4)
    const lower = add('lower', { x: 4, scaleX: -1 }, upper, 4)
    const tip = add('tip', { x: 4 }, lower)
    const sibling = add('sibling', { x: 2 }, upper)
    add('goal', { x: 4, y: -4 }, parent)
    const clip = { ik: { reach: [{ time: 1, bendPositive: false }] } }
    const update = spineConstraints({ ik: [arm] }, clip, bones, keys, true)
    sample(update, 1)
    position(tip, 3 + 8 * scale, -12)
    position(lower, 3, -12)
    position(sibling, 3, -6)
    sample(update)
    position(tip, 3 + 8 * scale, -12)
    position(lower, 3 + 8 * scale, 0)
    position(sibling, 3 + 4 * scale, 0)
  })

  it('solves the elliptical reach of a scaled shoulder and clamps an unreachable target', () => {
    const { bones, add, sample } = skeleton()
    const upper = add('upper', { scaleX: 2 }, undefined, 3)
    const lower = add('lower', { x: 3 }, upper, 4)
    const tip = add('tip', { x: 4 }, lower)
    const goal = add('goal', { x: 6, y: -4 })
    const update = spineConstraints({ ik: [arm] }, {}, bones, keys, true)
    sample(update)
    position(tip, 6, -4)
    position(lower, 6, 0)
    goal.pose.x = 100
    goal.pose.y = 0
    sample(update)
    position(tip, 14, 0)
  })

  it('rejects disconnected chains and animation keys for absent constraints', () => {
    const { bones, add } = skeleton()
    add('upper', {})
    add('lower', {})
    add('goal', {})
    expect(() => spineConstraints({ ik: [arm] }, {}, bones, keys, false)).toThrow(/parent-child/)
    expect(() => spineConstraints({}, { transform: { missing: [] } }, bones, keys, true)).toThrow(/missing/)
  })
})

describe('constraint order and transform space', () => {
  it('uses transformed targets for subsequent IK and samples independent absolute Bezier weights', () => {
    const { bones, add, sample } = skeleton()
    const lower = add('lower', {}, undefined, 5)
    const tip = add('tip', { x: 5 }, lower)
    const goal = add('goal', { x: 4, y: 1 })
    add('control', { x: 8, y: -7 })
    const copy = { name: 'copy', bones: ['goal'], target: 'control', order: 0, mixX: 0, mixY: 0, y: 2 }
    const source = { ik: [{ ...arm, bones: ['lower'], order: 1 }], transform: [copy] }
    const curve = [1, 1, 3, 1, 1, 0, 3, 0, 1, 0, 3, 0, 1, 1, 3, 1, 1, 1, 3, 1, 1, 1, 3, 1]
    const clip = { transform: { copy: [{ time: 1, mixX: 0, mixY: 0, curve }, { time: 3, mixX: 0, mixY: 0.8 }] } }
    const update = spineConstraints(source, clip, bones, keys, true)
    sample(update, 3)
    position(goal, 4, -7)
    position(tip, 20 / Math.sqrt(65), -35 / Math.sqrt(65))
    sample(update, 2)
    expect(goal.world.x).toBeCloseTo(4)
    expect(goal.world.y).toBeCloseTo(0)
    expect(tip.world.x).toBeCloseTo(5)
    sample(update, 0)
    position(goal, 4, 1)
  })

  it('keeps reflected world offsets and propagates rotation, signed scale and shear into descendants', () => {
    const { bones, add, sample } = skeleton()
    const body = add('body', {})
    const point = add('point', { x: 1, y: 1 }, body)
    add('control', { x: 8, y: 6, scaleX: -2, scaleY: 3 })
    const copy = { name: 'copy', bones: ['body'], target: 'control', x: 1, y: 2, rotation: 90, shearY: 30 }
    const update = spineConstraints({ transform: [copy] }, {}, bones, keys, false)
    sample(update)
    position(body, 6, 0)
    position(point, 6 - 3 * Math.sqrt(3) / 2, -3.5)
  })

  it('applies a local transform to both ends of a hierarchy regardless of authored constraint order', () => {
    const { bones, add, sample } = skeleton()
    const shoulder = add('shoulder', { x: 2 })
    const elbow = add('elbow', { x: 5 }, shoulder)
    const wrist = add('wrist', { x: 7 }, elbow)
    const tip = add('tip', { x: 1 }, wrist)
    add('control', { x: 3, rotation: 90 })
    const copy = { name: 'copy', bones: ['wrist', 'shoulder'], target: 'control', local: true }
    sample(spineConstraints({ transform: [copy] }, {}, bones, keys, true))
    position(elbow, 3, 5)
    position(wrist, 3, 8)
    position(tip, 2, 8)
  })

  it('combines local relative transforms only in the active skin without accumulating into the animated pose', () => {
    const { bones, add, sample } = skeleton()
    const root = add('root', { scaleX: 2, x: 1 })
    const bone = add('body', { x: 3, scaleX: -2 }, root)
    const tip = add('tip', { x: 1 }, bone)
    add('control', { x: 5, scaleX: 3, rotation: 90 })
    const copy = { name: 'copy', bones: ['body'], target: 'control', skin: true, local: true, relative: true, translateMix: 0.5, y: 2 }
    const source = { transform: [copy], skins: [{ name: 'alt', transform: ['copy'] }] }
    const update = spineConstraints(source, {}, bones, keys, false, 'alt')
    sample(update)
    sample(update, 1)
    position(bone, 12, -1)
    position(tip, 12, -7)
    sample(spineConstraints(source, {}, bones, keys, false))
    position(tip, 3, 0)
  })
})

describe('DragonBones IK and inheritance', () => {
  it('uses frame durations, last-loop hold and the opposite canvas bend with a reflected parent', () => {
    const { bones, add, sample } = skeleton()
    const parent = add('root', { scaleX: -1 })
    const upper = add('upper', {}, parent, 4)
    const lower = add('lower', { x: 4 }, upper, 4)
    const tip = add('tip', { x: 4 }, lower)
    add('goal', { x: -4, y: 4 })
    const source = { ik: [{ name: 'reach', bone: 'lower', target: 'goal', chain: 1 }] }
    const frame = [{ weight: 0, duration: 2, tweenEasing: 0 }, { weight: 1, duration: 2, tweenEasing: 0 }]
    const clip = { ik: [{ name: 'reach', frame }] }
    const update = dragonConstraints(source, bones, dragonTracks(source, { duration: 4, ...clip }, 4, 1))
    sample(update, 0.75, true)
    position(tip, -4, 4)
    position(lower, -4, 0)
    sample(update, 0.75)
    position(tip, -4 - 2 * Math.SQRT2, 2 * Math.SQRT2)
    sample(update, 0)
    position(tip, -8, 0)
  })

  it('decodes compact IK tracks independently of other typed timelines', () => {
    const { add, bones, sample } = skeleton()
    const upper = add('upper', {}, undefined, 3)
    const lower = add('lower', { x: 3 }, upper, 3)
    const tip = add('tip', { x: 3 }, lower)
    add('goal', { x: 3, y: 3 })
    const source = { ik: [{ name: 'reach', bone: 'lower', target: 'goal', chain: 1 }] }
    const frame = [{ x: 1, y: 0 }, { x: 0, y: 1 }]
    const clip = { timeline: [{ type: 10, name: 'upper' }, { type: 30, name: 'reach', frame }] }
    const update = dragonConstraints(source, bones, dragonTracks(source, { duration: 2, ...clip }, 2, 1))
    sample(update, 0)
    position(tip, 6, 0)
    sample(update, 0.5)
    position(lower, 0, 3)
    position(tip, 3, 3)
  })

  it('keeps local directions independent when scale and rotation inheritance are both disabled', () => {
    const { add } = skeleton()
    const parent = add('root', { scaleX: -2, rotation: 30 })
    const mode = inheritance({ inheritRotation: false, inheritScale: false }, false)
    const child = add('child', { rotation: 90 }, parent, 0, mode)
    const tip = add('tip', { x: 2, y: 1 }, child)
    updateWorld(parent)
    updateWorld(child)
    updateWorld(tip)
    position(tip, -1, 2)
  })

  it.each([true, false])('reflects the child angle but makes the Y flip independently optional: %s', (inheritReflection) => {
    const { add } = skeleton()
    const parent = add('root', { scaleX: -2, scaleY: 3 })
    const mode = inheritance({ inheritScale: false, inheritReflection }, false)
    const child = add('child', { rotation: 90 }, parent, 0, mode)
    const tip = add('tip', { x: 2, y: 1 }, child)
    updateWorld(parent)
    updateWorld(child)
    updateWorld(tip)
    position(tip, inheritReflection ? 1 : -1, 2)
  })

  it('honors independent translation and rotation switches and one-bone weight', () => {
    const { add, bones, sample } = skeleton()
    const root = add('root', { rotation: 90, x: 10, y: 10 })
    const mode = inheritance({ inheritTranslation: false, inheritRotation: false }, false)
    const joint = add('arm', { x: 1, y: 1 }, root, 4, mode)
    const tip = add('tip', { x: 4 }, joint)
    add('goal', { x: 1, y: 5 })
    const source = { constraint: [{ type: 'ik', name: 'point', bone: 'arm', target: 'goal', weight: 0.5 }] }
    sample(dragonConstraints(source, bones, dragonTracks(source, undefined, 1, 1)))
    position(joint, 1, 1)
    position(tip, 1 + 2 * Math.SQRT2, 1 + 2 * Math.SQRT2)
  })

  it('separates inherited translation, scale and reflection under a rotated parent', () => {
    const { add, bones } = skeleton()
    const parent = add('root', { x: 4, y: 5, scaleX: -2, scaleY: 3, rotation: 90 })
    function marker(mode: string) {
      const bone = add(mode, { x: 1 }, parent, 0, inheritance({ transform: mode }, true))
      return add(`${mode}-tip`, { x: 1, y: 1 }, bone)
    }
    const only = marker('onlyTranslation')
    const scale = marker('noRotationOrReflection')
    const mirrored = marker('noScale')
    const positive = marker('noScaleOrReflection')
    for (const bone of bones.values()) {
      updateWorld(bone)
    }
    position(only, 5, 4)
    position(scale, 7, 5)
    position(mirrored, 3, 2)
    position(positive, 5, 2)
  })
})
