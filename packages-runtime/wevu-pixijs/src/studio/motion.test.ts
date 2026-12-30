import { expect, it } from 'vitest'
import { createMorphTargets3D, createMotionMachine, createTwoBoneIK3D } from './motion'

it('poses the skinned joints in the requested 3D plane and flips the elbow across the target axis', () => {
  const arm = createTwoBoneIK3D({ upper: 3, lower: 4 })
  const skin = arm.rig.skin(new Float32Array([3, 0, 0, 1, 0, 0, 7, 0, 0, 1, 1, 0]), [1, 2], [1, 1])
  for (const side of [-1, 1]) {
    const target = [0, 2.4, 3.2]
    const { reachable, elbow, end } = arm.solve(target, [side, 0, 0])
    expect(reachable).toBe(true)
    expect(Math.hypot(...elbow)).toBeCloseTo(3, 5)
    expect(elbow[0]! * side).toBeGreaterThan(0)
    const vertices = skin()
    for (let axis = 0; axis < 3; axis++) {
      expect(end[axis]).toBeCloseTo(target[axis]!, 5)
      expect(vertices[axis]).toBeCloseTo(elbow[axis]!, 5)
      expect(vertices[axis + 6]).toBeCloseTo(target[axis]!, 5)
    }
  }
})

it('respects inner and outer bend limits without stretching even for a collinear pole', () => {
  const arm = createTwoBoneIK3D({ upper: 2, lower: 2, minBend: Math.PI / 3, maxBend: Math.PI / 2 })
  for (const [distance, limit, radius] of [[1, Math.PI / 2, Math.sqrt(8)], [5, Math.PI / 3, Math.sqrt(12)]] as const) {
    const { bend, reachable, error, elbow, end } = arm.solve([0, 0, distance], [0, 0, 1])
    expect(reachable).toBe(false)
    expect(bend).toBeCloseTo(limit, 6)
    expect(error).toBeCloseTo(Math.abs(distance - radius), 6)
    expect(end[2]).toBeCloseTo(radius, 6)
    expect(Math.hypot(elbow[0]!, elbow[1]!, elbow[2]! - radius)).toBeCloseTo(2, 6)
  }
})

it('retains a valid skin transform at vertical, fully folded and unreachable targets', () => {
  const arm = createTwoBoneIK3D({ upper: 1, lower: 1 })
  const sample = arm.rig.skin(new Float32Array([2, 0, 0, 0, 1, 1]), [2], [1])
  const vertical = arm.solve([1, 0, 1], [0, 0, 1])
  expect(vertical.elbow[2]).toBeCloseTo(1)
  expect(sample()[0]).toBeCloseTo(1)
  expect(sample()[2]).toBeCloseTo(1)
  const folded = arm.solve([0, 0, 0], [0, 1, 0])
  expect(folded.reachable).toBe(true)
  expect(folded.elbow[1]).toBeCloseTo(1)
  expect(Math.hypot(...sample().slice(0, 3))).toBeCloseTo(0, 6)
  expect(arm.solve([0, -5, 0], [0, 0, 0]).error).toBeCloseTo(3)
  expect(sample()[1]).toBeCloseTo(-2)
  const unequal = createTwoBoneIK3D({ upper: 1, lower: 3 }).solve([0.5, 0, 0], [0, 1, 0])
  expect(unequal.elbow[0]).toBeCloseTo(-1)
  expect(unequal.end[0]).toBeCloseTo(2)
  expect(unequal.reachable).toBe(false)
})

it('consumes guarded events once, advances both clips during fades and interrupts continuously', () => {
  const history: string[] = []
  const machine = createMotionMachine({
    initial: 'walk',
    channels: 2,
    states: {
      walk: (t, out) => out.set([t, -t]),
      run: (t, out) => out.set([10 + t, 10 - t]),
      rest: (_, out) => out.set([0, 0]),
    },
    transitions: [
      { from: 'walk', to: 'run', event: 'go', when: t => t >= 1, duration: 2 },
      { from: 'run', to: 'rest', event: 'stop', duration: 1 },
      { from: 'rest', to: 'walk', when: t => t >= 1 },
    ],
    onTransition: (from, to) => history.push(`${from}-${to}`),
  })
  machine.update(1, 'go')
  expect(Array.from(machine.update(1))).toEqual([2, -2])
  expect(Array.from(machine.update(1, 'go'))).toEqual([7, 3])
  expect(machine.blend).toBe(0.5)
  expect(Array.from(machine.update(0, 'stop'))).toEqual([7, 3])
  expect(Array.from(machine.update(0.5))).toEqual([3.5, 1.5])
  expect(Array.from(machine.update(0.5))).toEqual([0, 0])
  expect(machine.blend).toBe(1)
  expect(Array.from(machine.update(0.25))).toEqual([0.25, -0.25])
  expect(history).toEqual(['walk-run', 'run-rest', 'rest-walk'])
  machine.reset('run')
  expect(Array.from(machine.pose)).toEqual([10, 10])
  expect(machine.state).toBe('run')
  expect(machine.elapsed).toBe(0)
  expect(() => machine.update(-1)).toThrow(RangeError)
})

it('adds independent signed morphs, normalizes final normals and restores the base without accumulating', () => {
  const base = { positions: [1, 2, 3, 4, 5, 6], normals: [0, 0, 1, 0, 1, 0] }
  const morph = createMorphTargets3D(base, [
    { positions: [2, 0, 0, 0, -4, 0], normals: [2, 0, 0, 0, -2, 0] },
    { positions: [0, 1, 0, 0, 2, 1], normals: [0, -1, 1, 0, 0, 0] },
  ])
  const output = morph([0.5, -1])
  expect(Array.from(output.positions)).toEqual([2, 1, 3, 4, 1, 5])
  expect(output.normals![0]).toBeCloseTo(Math.SQRT1_2)
  expect(output.normals![1]).toBeCloseTo(Math.SQRT1_2)
  expect(Array.from(output.normals!.slice(2))).toEqual([0, 0, 1, 0])
  expect(() => morph([0, Number.NaN])).toThrow(RangeError)
  expect(output.positions[0]).toBe(2)
  expect(morph([0, 0])).toBe(output)
  expect(Array.from(output.positions)).toEqual([1, 2, 3, 4, 5, 6])
  expect(Array.from(output.normals!)).toEqual([0, 0, 1, 0, 1, 0])
})

it('rejects invalid rig, graph and morph definitions before sampling', () => {
  expect(() => createTwoBoneIK3D({ upper: 2, lower: 1, minBend: 2, maxBend: 1 })).toThrow(RangeError)
  expect(() => createMotionMachine({
    initial: 'idle',
    channels: 1,
    states: { idle: (_, out) => out.fill(0) },
    transitions: [{ from: 'idle', to: 'missing' }],
  })).toThrow(RangeError)
  expect(() => createMorphTargets3D({ positions: [1, 2, 3] }, [{ normals: [1, 0, 0] }])).toThrow(RangeError)
  expect(() => createMorphTargets3D({ positions: [1, 2, 3] }, [{ positions: [1, 0] }])).toThrow(RangeError)
})
