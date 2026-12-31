import type { Mesh3D } from '../../3d/types'
import { describe, expect, it } from 'vitest'
import { createMeshPicker3D } from '../spatial'

const forward = [0, 0, -4] as const
const plane = new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0])

describe('mesh picker', () => {
  it('keeps original indices, interpolates unclamped UVs and clips the nearest surface in world units', () => {
    const picker = createMeshPicker3D({
      positions: new Float32Array([4, 5, -2, 8, 5, -2, 4, 9, -2, 4, 9, 1, 4, 5, 1, 8, 5, 1]),
      uvs: new Float32Array([0, 0, 0, 0, 0, 0, 2, 0, 1, -1, 3, -1]),
      indices: new Uint16Array([0, 1, 2, 4, 5, 3, 4, 3, 5]),
    })
    const eye = [5, 7, 5] as const
    const hit = picker.raycast(eye, forward)!
    expect(hit).toEqual({ triangle: 1, distance: 4, point: [5, 7, 1], normal: [0, 0, 1], barycentric: [0.25, 0.25, 0.5], uv: [2, -0.5] })
    expect(picker.raycast(eye, forward, { far: 4 })).toBeNull()
    expect(picker.raycast(eye, forward, { near: 7 })?.triangle).toBe(0)
    expect(picker.raycast([7, 8, 5], forward)).toBeNull()
    expect(picker.raycast([5, 7, -5], [0, 0, 1])?.normal[2]).toBe(-1)
    expect(hit.point).toEqual([5, 7, 1])
  })

  it('honors 32-bit vertex numbers and passes through a degenerate face to a tiny triangle', () => {
    const positions = new Float32Array(65539 * 3)
    positions.set([0, 0, 0, 1e-8, 0, 0, 0, 1e-8, 0], 65536 * 3)
    const picker = createMeshPicker3D({ positions, indices: new Uint32Array([0, 1, 2, 65536, 65537, 65538]) })
    expect(picker.raycast([2e-9, 2e-9, 1], forward)).toMatchObject({ triangle: 1, distance: 1 })
  })

  it('transforms interpolated normals by the inverse transpose and reads a moving mirrored model', () => {
    const mesh: Pick<Mesh3D, 'position' | 'rotation' | 'scale'> = { position: [1, 2, 0], rotation: [0, 0, 0], scale: [-2, 1, 0.5] }
    const picker = createMeshPicker3D({ positions: plane, normals: new Float32Array([0, 0, 1, 1, 0, 0, 0, 1, 0]) }, mesh)
    const normal = picker.raycast([1, 2, 3], forward)!.normal
    const length = Math.hypot(-1, 2, 8)
    expect(normal[0]).toBeCloseTo(-1 / length, 10)
    expect(normal[1]).toBeCloseTo(2 / length, 10)
    expect(normal[2]).toBeCloseTo(8 / length, 10)
    mesh.rotation[1] = Math.PI / 2
    mesh.position[0] = -10
    expect(picker.raycast([1, 2, 3], forward)).toBeNull()
    const rotated = picker.raycast([0, 2, 0], [-2, 0, 0])!
    expect(rotated.distance).toBeCloseTo(10)
    expect(rotated.normal[0]).toBeCloseTo(8 / length)
    expect(rotated.normal[2]).toBeCloseTo(1 / length)
  })

  it('does not reuse static bounds or normals for transient vertices and never retains a frame', () => {
    const picker = createMeshPicker3D({ positions: plane, normals: new Float32Array([1, 0, 1, 1, 0, 1, 1, 0, 1]) })
    const eye = [10, 0, 5] as const
    expect(picker.raycast(eye, forward)).toBeNull()
    const frame = { positions: new Float32Array([9, -1, 0, 13, -1, 4, 9, 3, 0]) }
    const hit = picker.raycast(eye, forward, { frame })!
    expect(hit.normal[0]).toBeCloseTo(-Math.SQRT1_2)
    expect(hit.distance).toBeCloseTo(4)
    expect(hit.uv).toBeUndefined()
    const camera = { position: eye, target: [10, 0, 0] as const }
    frame.positions.set(plane)
    expect(picker.pick(192, 144, 384, 288, camera, frame)).toBeNull()
    frame.positions.set([9, -1, 2, 13, -1, 2, 9, 3, 2])
    expect(picker.pick(192, 144, 384, 288, camera, frame)?.distance).toBeCloseTo(3)
    expect(picker.pick(192, 144, 384, 288, camera)).toBeNull()
    expect(picker.pick(192, 144, 384, 288)?.normal[0]).toBeCloseTo(Math.SQRT1_2)
  })

  it('clips off-axis screen rays by camera depth, not distance, and leaves the far plane open', () => {
    const picker = createMeshPicker3D({ positions: new Float32Array([0, -100, -999, 900, -100, -999, 0, 800, -999]) })
    const camera = { position: [0, 0, 0] as const, target: [0, 0, -1] as const }
    const hit = picker.pick(288, 96, 384, 288, camera)!
    expect(hit.point[0]).toBeCloseTo(999 * 2 / (3 * Math.sqrt(3)))
    expect(hit.point[1]).toBeCloseTo(999 / (3 * Math.sqrt(3)))
    expect(hit.distance).toBeCloseTo(Math.hypot(...hit.point))
    expect(hit.distance).toBeGreaterThan(1000)
    expect(picker.pick(384, 96, 384, 288, camera)).toBeNull()
    const near = createMeshPicker3D({ positions: plane })
    expect(near.pick(192, 144, 384, 288, { position: [0, 0, 0.099] })).toBeNull()
    expect(near.pick(192, 144, 384, 288, { position: [0, 0, 0.1] })?.distance).toBeCloseTo(0.1)
    expect(near.pick(192, 144, 384, 288, { position: [0, 0, 1000] })).toBeNull()
  })

  it('rejects invalid topology, inconsistent attribute counts, singular transforms and invalid rays', () => {
    expect(() => createMeshPicker3D({ positions: plane, indices: new Uint16Array([0, 1, 3]) })).toThrow(RangeError)
    expect(() => createMeshPicker3D({ positions: plane.subarray(0, 6) })).toThrow(RangeError)
    expect(() => createMeshPicker3D({ positions: plane, uvs: new Float32Array(4) })).toThrow(RangeError)
    const picker = createMeshPicker3D({ positions: plane }, { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 0, 1] })
    expect(() => picker.pick(192, 144, 384, 288)).toThrow(RangeError)
    const rest = createMeshPicker3D({ positions: plane })
    expect(() => rest.raycast([0, 0, 1], [0, 0, 0])).toThrow(RangeError)
    expect(() => rest.raycast([0, 0, 1], forward, { near: 5, far: 4 })).toThrow(RangeError)
    expect(() => rest.raycast([0, 0, 1], forward, { frame: { positions: new Float32Array(6) } })).toThrow(RangeError)
  })
})
