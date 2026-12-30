import type { PhysicsReplayOptions } from './replay'
import { describe, expect, it } from 'vitest'
import { createPhysicsReplay, createReplayTape, importPhysicsReplay } from './replay'

interface Impulse {
  impulse: number
}

function world() {
  const state = new Int32Array([99, 2, 3])
  const options: PhysicsReplayOptions<Impulse> = {
    scene: 'particle-v1',
    memory: new Uint8Array(state.buffer, 4),
    keyInterval: 3,
    maxSteps: 83,
    maxMarks: 1,
    validate: value => !!value && typeof value === 'object' && 'impulse' in value && Number.isSafeInteger(value.impulse),
    step(command) {
      state[2] = state[2]! + (command?.impulse ?? 0)
      state[1] = state[1]! + state[2]!
    },
  }
  return { state, options }
}

describe('Physics replay', () => {
  it('recreates motion from immutable inputs across sparse checkpoints and restores a live continuation', () => {
    const { state, options } = world()
    const tape = createPhysicsReplay(options)
    const saved = [state.slice(1)]
    const command = { impulse: 0 }
    for (let i = 1; i <= 83; i++) {
      command.impulse = i % 5 - 2
      tape.step(i % 2 ? command : undefined)
      saved.push(state.slice(1))
      if (i === 7 || i === 13) {
        expect(tape.mark()).toBe(i === 7)
      }
      expect(tape.snapshotBytes).toBeLessThanOrEqual(7 * 8)
    }
    expect(tape.replay).toBe(true)
    expect(() => tape.step()).toThrow(/recording/)
    state[0] = 73
    for (const index of [7, 2, 81, 3, 0, 1, 70]) {
      tape.seek(index)
      expect(state.slice(1)).toEqual(saved[index])
      expect(tape.marked).toBe(index === 7 || index % 3 === 0)
    }
    const next = world()
    const imported = importPhysicsReplay(tape.export(), next.options)
    expect(imported.index).toBe(70)
    expect(next.state.slice(1)).toEqual(saved[70])
    imported.seek(7)
    expect(imported.marked).toBe(true)
    expect(next.state.slice(1)).toEqual(saved[7])
    imported.leave('start')
    expect(next.state.slice(1)).toEqual(saved[0])
    tape.leave()
    expect(tape.snapshotBytes).toBe(0)
    expect(state[0]).toBe(73)
    expect(state.slice(1)).toEqual(saved[83])
    options.step(undefined, 84)
    expect(state[1]).toBe(saved[83]![0]! + saved[83]![1]!)
    expect(() => tape.seek(0)).toThrow(/closed/)
  })

  it('rejects malformed inputs and entire incompatible archives before running even their valid prefix', () => {
    const { state, options } = world()
    const tape = createPhysicsReplay(options)
    expect(() => tape.step({ impulse: Number.NaN })).toThrow()
    expect(() => tape.step({ impulse: 0.1 })).toThrow()
    expect(() => tape.seek(0)).toThrow(/Finish/)
    expect(() => tape.export()).toThrow(/Finish/)
    expect(state[1]).toBe(2)
    tape.step()
    tape.step({ impulse: 50 })
    tape.finish()
    const code = tape.export()
    const other = world()
    let calls = 0
    const target = {
      ...other.options,
      step() { calls++ },
    }
    for (const override of [{ scene: 'particle-v2' }, { maxSteps: 1 }, { maxChars: code.length - 1 }, { validate: () => false }]) {
      expect(() => importPhysicsReplay(code, { ...target, ...override })).toThrow(/Invalid/)
    }
    expect(() => importPhysicsReplay(code.slice(0, -1), target)).toThrow(/Invalid/)
    expect(calls).toBe(0)
    expect(() => tape.seek(Number.NaN)).toThrow(RangeError)
    expect(() => tape.seek(3)).toThrow(RangeError)
    expect(tape.index).toBe(2)
  })

  it('refuses oversized input before advancing, and aborts to the initial state on a failed simulation step', () => {
    const { state, options } = world()
    const tape = createPhysicsReplay<Impulse>({
      ...options,
      maxChars: 15,
      step(command, index) {
        options.step(command, index)
        if (index === 2) {
          throw new Error('World failure')
        }
      },
    })
    tape.step({ impulse: 1 })
    expect(() => tape.step({ impulse: 2 })).toThrow(/Invalid/)
    expect(state[1]).toBe(6)
    expect(() => tape.step()).toThrow(/World failure/)
    expect(tape.closed).toBe(true)
    expect([...state]).toEqual([99, 2, 3])
  })

  it('rolls back a divergent import and recovers the live tail if seeking diverges', () => {
    const { state, options } = world()
    let drift = false
    const step = options.step
    options.step = (input, i) => step(drift ? { impulse: 1 } : input, i)
    const tape = createPhysicsReplay(options)
    tape.step()
    tape.step()
    tape.finish()
    const code = tape.export()
    drift = true
    expect(() => tape.seek(1)).toThrow(/diverged/)
    expect(tape.index).toBe(2)
    expect(state[1]).toBe(8)
    tape.leave('start')
    expect(() => importPhysicsReplay(code, options)).toThrow(/diverged/)
    expect([...state]).toEqual([99, 2, 3])
  })

  it('rolls a bounded pre-trigger window, pins the incident and restores adjacent observations on seek', () => {
    const state = new Int32Array(1)
    const tape = createReplayTape<number, number>({
      memory: state.buffer,
      keyInterval: 4,
      maxSteps: 100,
      rolling: true,
      replay() { state[0] = state[0]! + 1 },
      observe: () => state[0]!,
    })
    for (let i = 0; i <= 38; i++) {
      state[0] = i
      tape.capture(i)
      expect(tape.snapshotBytes).toBeLessThanOrEqual(3 * state.byteLength)
    }
    tape.pin()
    for (let i = 39; i <= 44; i++) {
      state[0] = i
      tape.capture(i)
    }
    tape.finish()
    expect(tape.frames[0]).toBe(32)
    expect(() => tape.seekSlice(1, 0)).toThrow(RangeError)
    expect(tape.seekSlice(7, 1)).toBe(false)
    expect([tape.index, tape.previous, tape.current, state[0]]).toEqual([5, 36, 37, 37])
    expect(tape.seekSlice(7, 2)).toBe(true)
    expect([tape.index, tape.previous, tape.current, state[0]]).toEqual([7, 38, 39, 39])
    expect(tape.seekSlice(3, 2)).toBe(false)
    expect([tape.index, tape.previous, tape.current]).toEqual([2, 33, 34])
    tape.seek(0)
    expect(tape.previous).toBeUndefined()
    for (const index of [4, 6, 9, 1]) {
      tape.seek(index)
      expect([tape.previous, tape.current, state[0]]).toEqual([31 + index, 32 + index, 32 + index])
    }
    tape.leave()
    expect(state[0]).toBe(44)
  })
})
