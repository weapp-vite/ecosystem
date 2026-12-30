import type { RuntimeReply, RuntimeStep } from './snapshot'
import { expect, it } from 'vitest'
import { createContactHeat3D, createPoseStreamDecoder3D, createPoseStreamEncoder3D, createPoseTransferPolicy3D, poseDeltaBytes3D } from '../simulation'
import { createRuntimeSnapshotHandler, createRuntimeSnapshotQueue } from './snapshot'

it('delivers mixed full and delta poses in order and accounts actual bytes through a restart', () => {
  const source = new Float32Array(7 * 2)
  const encoder = createPoseStreamEncoder3D(source)
  const decoder = createPoseStreamDecoder3D(2)
  const sizes = [source.byteLength, poseDeltaBytes3D(2)]
  const replies: RuntimeReply[] = []
  const receive = createRuntimeSnapshotHandler<number>((x, seq) => {
    if (seq === 1) {
      encoder.reset()
    }
    source[0] = x
    return encoder.encode().data
  }, frame => replies.push(structuredClone(frame)))
  const queue = createRuntimeSnapshotQueue<number>({ bytes: sizes, send: receive, intervalMs: 0 })
  sizes[0] = 1
  queue.step(1)
  queue.step(1.25)
  expect(queue.step(1.5)).toBe(false)
  queue.receive(replies[1])
  expect(queue.take()).toBeUndefined()
  queue.receive(replies[0])
  expect(queue.stats().bufferedBytes).toBe(source.byteLength + poseDeltaBytes3D(2))
  function take() {
    const { buffer } = queue.take()!
    return decoder.decode(buffer, buffer.byteLength !== source.byteLength)
  }
  const first = take()
  expect(queue.stats().bufferedBytes).toBe(poseDeltaBytes3D(2))
  expect(take()[0]).toBe(1.25)
  expect(first[0]).toBe(1)
  expect(queue.stats().bufferedBytes).toBe(0)
  queue.reset()
  decoder.reset()
  queue.step(1.375)
  expect(queue.receive(replies[1])).toBe(false)
  queue.receive(replies[2])
  expect(queue.stats().bufferedBytes).toBe(source.byteLength)
  expect(take()[0]).toBe(1.375)
})

it('rejects truncated and overflowing deltas and waits for a full packet before resuming', () => {
  const data = new Float32Array(7)
  const encoder = createPoseStreamEncoder3D(data)
  const { decode, reset } = createPoseStreamDecoder3D(1)
  data[0] = 1
  decode(encoder.encode().data.slice(0), false)
  data[0] = 1.25
  const next = encoder.encode()
  const pose = decode(next.data, next.delta)
  const bad = new Uint8Array(poseDeltaBytes3D(1)).fill(0x80)
  expect(() => decode(bad.buffer, true)).toThrow(/越界/)
  expect(() => decode(next.data, true)).toThrow(/基准/)
  expect(pose[0]).toBe(1.25)
  encoder.reset()
  const raw = encoder.encode()
  expect(raw.delta).toBe(false)
  expect(decode(raw.data, raw.delta)[0]).toBe(1.25)
  reset()
  expect(() => decode(next.data, true)).toThrow(/基准/)
  expect(() => decode(raw.data.slice(0, -1), false)).toThrow(/不完整/)
  decode(raw.data, false)
  expect(() => decode(raw.data, true)).toThrow(/规格/)
  expect(() => decode(next.data, true)).toThrow(/基准/)
  expect(() => decode(next.data, true, -1)).toThrow(RangeError)
  expect(() => createPoseStreamEncoder3D(data, data)).toThrow(RangeError)
  expect(() => createPoseStreamEncoder3D(data.subarray(0, 6))).toThrow(RangeError)
  expect(() => createPoseStreamDecoder3D(0)).toThrow(RangeError)
})
it('does not run a dependent simulation step after an undelivered packet', () => {
  const sent: number[] = []
  const worker = createRuntimeSnapshotHandler<number>((x) => {
    sent.push(x)
    return new ArrayBuffer(8)
  }, (reply) => {
    if (reply.session === 1) {
      throw new Error('closed port')
    }
  })
  const first: RuntimeStep<number> = { type: 'runtime-step', session: 1, seq: 1, input: 2 }
  expect(() => worker(first)).toThrow('closed port')
  expect(worker({ ...first, seq: 2, input: 3 })).toBe(false)
  expect(worker({ ...first, session: 2, input: 4 })).toBe(true)
  expect(sent).toEqual([2, 4])
})

it('keeps independent hotspot windows, axis choice, edge bins and stable ranks', () => {
  const heat = createContactHeat3D({ count: 4, axis: 'x', min: -4, max: 4, bins: 4, top: 2, window: 2 })
  const pose = new Float32Array(28)
  pose[0] = -6
  pose[7] = -3
  pose[14] = 4
  pose[21] = 9
  const hits = new Uint16Array([2, 1, 1, 3])
  expect(heat.collect(hits, pose)).toBeUndefined()
  expect(heat.hotId).toBe(4)
  hits.set([1, 2, 3, 0])
  const report = heat.collect(hits, pose)!
  expect(report.bodies).toEqual([{ id: 3, hits: 4 }, { id: 1, hits: 3 }])
  expect(report.zone).toEqual({ axis: 'x', index: 3, hits: 7, min: 2, max: 4 })
  heat.collect(hits, pose)
  heat.reset()
  hits.fill(0)
  expect(heat.collect(hits, pose)).toBeUndefined()
  expect(heat.collect(hits, pose)).toEqual({ zone: null, bodies: [] })
  expect(report.zone!.hits).toBe(7)
  expect(() => heat.collect(hits.subarray(1), pose)).toThrow(RangeError)
  hits[0] = 1
  pose[0] = Number.NaN
  expect(() => heat.collect(hits, pose)).toThrow(RangeError)
  expect(heat.hotId).toBe(0)
})

it('renegotiates the adaptive policy on a new transport and discards invalid observations', () => {
  const link = createPoseTransferPolicy3D()
  for (let i = 0; i < 16; i++) {
    link.observe(i < 12 ? 3 : 0)
  }
  expect(link.enabled).toBe(true)
  link.reset()
  link.observe(Number.POSITIVE_INFINITY)
  for (let i = 0; i < 15; i++) {
    link.observe(7)
  }
  expect(link.enabled).toBe(false)
  link.observe(1)
  expect(link.enabled).toBe(true)
})
