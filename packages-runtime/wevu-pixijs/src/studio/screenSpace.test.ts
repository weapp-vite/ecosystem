import type { ScreenSpaceEffects } from './screenSpace'
import type { SkyScene } from './sky'
import { describe, expect, it, vi } from 'vitest'
import { createScreenSpaceRenderer } from './screenSpace'

// 这里只提供外部帧缓冲的分配和故障；真实采样、遮挡、合成及切换由 screenSpaceCheck 覆盖。
function context() {
  const live = new Set<object>()
  function allocate() {
    const handle = {}
    live.add(handle)
    return handle
  }
  function release(handle: object | null) {
    if (handle && !live.delete(handle)) {
      throw new Error('Foreign or already deleted resource')
    }
  }
  const ignore = vi.fn()
  const status = vi.fn(() => 1)
  const gl = {
    FRAMEBUFFER_COMPLETE: 1,
    getParameter: () => 1024,
    createRenderbuffer: allocate,
    createFramebuffer: allocate,
    createTexture: allocate,
    deleteRenderbuffer: release,
    deleteFramebuffer: release,
    deleteTexture: release,
    deleteBuffer: release,
    bindFramebuffer: ignore,
    bindRenderbuffer: ignore,
    bindTexture: ignore,
    renderbufferStorage: ignore,
    texParameteri: ignore,
    texImage2D: ignore,
    framebufferTexture2D: ignore,
    framebufferRenderbuffer: ignore,
    checkFramebufferStatus: status,
  } as unknown as WebGLRenderingContext
  return { gl, live, status }
}

const scene: SkyScene = { camera: { position: [0, 0, 5], target: [0, 0, 0] }, meshes: [] }
const ssr = { strength: 0.7, distance: 4, thickness: 0.15 }
const ssao = { strength: 1, radius: 0.5 }
const volumetric = { position: [0, 1, 0], color: [1, 1, 1], radius: 2, density: 0.4 } as const

describe('screen space renderer', () => {
  it('rejects invalid sampling budgets and nonphysical inputs before capturing the frame', () => {
    const { gl } = context()
    const renderer = createScreenSpaceRenderer(gl, 64, 48)
    const invalid: ScreenSpaceEffects[] = [
      { ssr: { ...ssr, steps: 49 } },
      { ssr: { ...ssr, steps: 1.5 } },
      { ssr: { ...ssr, strength: 1.1 } },
      { ssr: { ...ssr, thickness: 0 } },
      { ssr: { ...ssr, distance: Infinity } },
      { ssao: { ...ssao, samples: 25 } },
      { ssao: { ...ssao, samples: 0 } },
      { ssao: { ...ssao, radius: -1 } },
      { ssao: { ...ssao, strength: NaN } },
      { ssr, ssao, volumetric: { ...volumetric, steps: 25 } },
      { volumetric: { ...volumetric, steps: NaN } },
      { volumetric: { ...volumetric, color: [0, -1, 0] } },
      { volumetric: { ...volumetric, position: [0, NaN, 0] } },
      { volumetric: { ...volumetric, radius: 0 } },
      { volumetric: { ...volumetric, radius: Number.MIN_VALUE } },
      { volumetric: { ...volumetric, density: -1 } },
    ]
    for (const effects of invalid) {
      expect(() => renderer.render(scene, effects)).toThrow(RangeError)
    }
    renderer.dispose()
  })

  it('keeps the old target on partial resize failure and releases each retired resource once', () => {
    const { gl, live, status } = context()
    const renderer = createScreenSpaceRenderer(gl, 64, 48)
    const first = new Set(live)
    status.mockReturnValueOnce(1).mockReturnValueOnce(0)
    renderer.resize(64, 48)
    expect(() => renderer.resize(120, 80)).toThrow(/Incomplete/)
    expect(live.size).toBe(first.size)
    expect([...first].every(handle => live.has(handle))).toBe(true)
    expect([renderer.width, renderer.height]).toEqual([64, 48])
    renderer.resize(120, 80)
    expect([renderer.width, renderer.height]).toEqual([120, 80])
    expect([...first].some(handle => live.has(handle))).toBe(false)
    renderer.dispose()
    renderer.dispose()
    expect(live.size).toBe(0)
    expect(() => renderer.resize(32, 32)).toThrow(/disposed/)
    expect(() => renderer.render(scene)).toThrow(/disposed/)
  })
})
