import type { PbrGeometry, PbrScene } from './light'
import { describe, expect, it, vi } from 'vitest'
import { computePbrTangents } from './light'
import { checkSpot, writeShadowProjection } from './light/geometry'
import { createShadowTarget } from './light/resources'
import { prepareTexture } from './light/sampler'

function quad(): PbrGeometry {
  return {
    positions: new Float32Array([0, 0, 0, 2, 0, 0, 0, 1, 0, 2, 1, 0]),
    normals: new Float32Array([0, 0, 2, 0, 0, 2, 0, 0, 2, 0, 0, 2]),
    uvs: new Float32Array([1, 0, 0, 0, 1, 1, 0, 1]),
    indices: new Uint16Array([0, 1, 2, 1, 3, 2]),
  }
}

describe('PBR tangent space', () => {
  it('keeps the green channel pointing along +V across a mirrored, indexed quad', () => {
    const tangents = computePbrTangents(quad())
    for (let i = 0; i < 16; i += 4) {
      expect(tangents[i]).toBeCloseTo(-1)
      expect(tangents[i + 1]).toBeCloseTo(0)
      expect(tangents[i + 2]).toBeCloseTo(0)
      expect(tangents[i + 3]).toBe(-1)
    }
  })

  it('uses a finite orthonormal frame when a UV triangle collapses', () => {
    const tangents = computePbrTangents({
      positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      uvs: new Float32Array(6),
      normals: new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]),
    })
    for (let i = 0; i < 3; i++) {
      expect(tangents[i * 4 + i]).toBeCloseTo(0)
      expect(Math.hypot(...tangents.subarray(4 * i, 4 * i + 3))).toBeCloseTo(1)
    }
  })

  it('rejects incomplete topology before a malformed index can contaminate neighboring tangents', () => {
    expect(() => computePbrTangents({ ...quad(), indices: new Uint16Array([0, 1, 4]) })).toThrow(/index/)
    expect(() => computePbrTangents({ ...quad(), indices: undefined })).toThrow(/triangles/)
    expect(() => computePbrTangents({ ...quad(), uvs: undefined })).toThrow(/UV/)
    expect(() => computePbrTangents({ ...quad(), colors: new Float32Array(13) })).toThrow(/attributes/)
  })
})

it('keeps legal NPOT images intact and preserves nearest and wrapped filtering on WebGL1', () => {
  const pixels = new Uint8Array([0, 0, 0, 255, 80, 0, 0, 128, 160, 0, 0, 0])
  const image = { width: 3, height: 1, pixels }
  const repeat = { ...image, sampler: { wrapS: 10497 } } as const
  expect(prepareTexture(image, 4, false)).toBe(image)
  expect(prepareTexture(repeat, 4, true)).toBe(repeat)
  const linear = prepareTexture(repeat, 4, false)
  expect(linear).toMatchObject({ width: 4, height: 1, sampler: repeat.sampler })
  expect(linear.pixels).toEqual(new Uint8Array([20, 0, 0, 223, 50, 0, 0, 176, 110, 0, 0, 80, 140, 0, 0, 32]))
  const nearest = prepareTexture({ ...image, width: 1, height: 3, sampler: { magFilter: 9728, minFilter: 9985 } }, 4, false)
  expect(nearest.height).toBe(4)
  expect(nearest.pixels).toEqual(new Uint8Array([0, 0, 0, 255, 80, 0, 0, 128, 80, 0, 0, 128, 160, 0, 0, 0]))
  expect(() => prepareTexture(repeat, 3, false)).toThrow(/size limit/)
})

function project(scene: PbrScene) {
  const m = new Float32Array(16)
  writeShadowProjection(m, scene)
  return (x: number, y: number, z: number) => {
    const row = (i: number) => x * m[i] + y * m[i + 4] + z * m[i + 8] + m[i + 12]
    return [row(0) / row(3), row(1) / row(3), row(2) / row(3)]
  }
}

const camera = { position: [3, 2, 1], target: [0, 0, 0] } as const

describe('PBR shadow coordinates', () => {
  it('maps a vertical sun to a centered square and puts a caster in front of its receiver', () => {
    const clip = project({
      meshes: [],
      camera,
      directional: { direction: [0, -7, 0], color: [1, 1, 1] },
      shadow: { light: 'directional', center: [4, 2, -1], radius: 2 },
    })
    expect(clip(4, 2, -1)).toEqual([0, 0, 0])
    expect(clip(6, 4, -1)[0]).toBeCloseTo(1)
    expect(clip(4, 4, -1)[2]).toBeCloseTo(-1)
    expect(clip(4, 0, -1)[2]).toBeCloseTo(1)
  })

  it('projects an off-origin spot cone, not an orthographic silhouette', () => {
    const clip = project({
      meshes: [],
      camera,
      spot: { position: [4, 1, 8], direction: [0, 0, -2], color: [1, 1, 1], angle: Math.PI / 4 },
      shadow: { light: 'spot', near: 1, far: 6 },
    })
    expect(clip(4, 1, 7)[2]).toBeCloseTo(-1)
    expect(clip(4, 1, 2)[2]).toBeCloseTo(1)
    expect(clip(5, 1, 7)[0]).toBeCloseTo(1)
    expect(clip(5, 1, 6)[0]).toBeCloseTo(0.5)
  })

  it('rejects an absent caster and spot cones whose smoothstep edges coincide in float32', () => {
    expect(() => project({ meshes: [], camera, shadow: { light: 'spot' } })).toThrow(/Missing spot/)
    expect(() => checkSpot({ position: [0, 0, 0], direction: [0, 1, 0], color: [1, 1, 1], angle: 0.5, innerAngle: 0.5 - 1e-12 })).toThrow(/innerAngle/)
  })
})

it('restores an external framebuffer and frees every attachment after an incomplete shadow allocation', () => {
  const previous = { framebuffer: {}, renderbuffer: {} }
  let framebuffer = previous.framebuffer
  let renderbuffer = previous.renderbuffer
  const active = new Set<object>()
  function allocate() {
    const handle = {}
    active.add(handle)
    return handle
  }
  const release = (handle: object) => active.delete(handle)
  const gl = {
    FRAMEBUFFER_BINDING: 1,
    RENDERBUFFER_BINDING: 2,
    FRAMEBUFFER_COMPLETE: 3,
    getParameter: (key: number) => key === 1 ? framebuffer : renderbuffer,
    createTexture: allocate,
    createRenderbuffer: allocate,
    createFramebuffer: allocate,
    bindTexture: vi.fn(),
    texParameteri: vi.fn(),
    texImage2D: vi.fn(),
    bindFramebuffer: (_: number, value: object) => { framebuffer = value },
    bindRenderbuffer: (_: number, value: object) => { renderbuffer = value },
    renderbufferStorage: vi.fn(),
    framebufferRenderbuffer: vi.fn(),
    framebufferTexture2D: vi.fn(),
    checkFramebufferStatus: () => 0,
    deleteFramebuffer: release,
    deleteRenderbuffer: release,
    deleteTexture: release,
  } as unknown as WebGLRenderingContext
  expect(() => createShadowTarget(gl, 32)).toThrow(/Incomplete/)
  expect(framebuffer).toBe(previous.framebuffer)
  expect(renderbuffer).toBe(previous.renderbuffer)
  expect(active.size).toBe(0)
})
