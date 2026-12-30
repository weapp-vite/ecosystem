import { describe, expect, it, vi } from 'vitest'
import { createSdfText2D } from '../effects'

// 记录驱动收到的像素、批次和资源，片元合成由真实 WebGL 验收。
function context() {
  const live = new Set<object>()
  const batches: Float32Array[] = []
  const indices: number[] = []
  const uploads: Uint8Array[] = []
  function allocate() {
    const handle = {}
    live.add(handle)
    return handle
  }
  function release(handle: object | null) {
    if (handle && !live.delete(handle)) {
      throw new Error('Double release')
    }
  }
  const ignore = vi.fn()
  const viewport = [5, 9, 120, 60]
  const driver = {
    NO_ERROR: 0,
    VIEWPORT: 1,
    MAX_TEXTURE_SIZE: 2,
    getParameter: (key: number) => key === 1 ? viewport : 2048,
    getError: vi.fn(() => 0),
    createProgram: allocate,
    createShader: allocate,
    createBuffer: allocate,
    createTexture: allocate,
    deleteProgram: release,
    deleteShader: release,
    deleteBuffer: release,
    deleteTexture: release,
    shaderSource: ignore,
    compileShader: ignore,
    getShaderParameter: () => true,
    getProgramParameter: () => true,
    attachShader: ignore,
    bindAttribLocation: ignore,
    linkProgram: ignore,
    useProgram: ignore,
    activeTexture: ignore,
    bindTexture: ignore,
    pixelStorei: ignore,
    texParameteri: ignore,
    texImage2D: (...args: unknown[]) => uploads.push(args[8] as Uint8Array),
    bindBuffer: ignore,
    bufferData: ignore,
    bufferSubData: (_target: number, _offset: number, vertices: Float32Array) => batches.push(vertices.slice()),
    enableVertexAttribArray: ignore,
    disableVertexAttribArray: ignore,
    vertexAttribPointer: ignore,
    getUniformLocation: (_program: object, name: string) => name,
    uniform2f: vi.fn(),
    uniform4f: vi.fn(),
    colorMask: ignore,
    disable: ignore,
    enable: ignore,
    blendEquation: ignore,
    blendFunc: ignore,
    drawElements: (_mode: number, count: number) => indices.push(count),
  }
  return { gl: driver as unknown as WebGLRenderingContext, driver, live, viewport, batches, indices, uploads }
}

const glyphs = {
  '𠀀': { advance: 4, strokes: [[0.5, 0.5]] },
  ' ': { advance: 2, strokes: [] },
  '一': { advance: 5, strokes: [[-0.5, 1.5, 3.5, 1.5]] },
}

describe('WebGL SDF text', () => {
  it('uploads signed distances including padding and maps local stroke coordinates into separate atlas regions', () => {
    const { gl, uploads, batches } = context()
    const text = createSdfText2D(gl, glyphs, { radius: 1, resolution: 1, spread: 2 })
    text.draw('𠀀一', 0, 0, { scale: 1 })
    const vertices = batches[0]
    const pixels = uploads[0]
    function sample(quad: number, x: number, y: number) {
      const i = quad * 16
      const u = Math.round(vertices[i + 2] * text.atlasWidth) + x - vertices[i]
      const v = Math.round(vertices[i + 3] * text.atlasHeight) + y - vertices[i + 1]
      const index = (v * text.atlasWidth + u) * 4
      return (pixels[index] * 256 + pixels[index + 1]) / 65535
    }
    // 圆心、边缘、外侧与留白各隔一个纹素；第二个字的负起笔不能被裁掉。
    expect(sample(0, 0, 0)).toBeCloseTo(0.75)
    expect(sample(0, 1, 0)).toBeCloseTo(0.5)
    expect(sample(0, 2, 0)).toBeCloseTo(0.25)
    expect(sample(0, 3, 0)).toBe(0)
    expect(sample(1, 3, 1)).toBeCloseTo(0.75)
    expect(sample(1, 5, 1)).toBeCloseTo(0.75)
    expect(sample(1, 8, 1)).toBeCloseTo(0.5)
    text.dispose()
  })

  it('reuses one atlas across sizes, advances non-BMP characters and spaces and submits only visible quads in order', () => {
    const { gl, driver, live, viewport, batches, indices, uploads } = context()
    const text = createSdfText2D(gl, glyphs, { radius: 0.5, capacity: 2 })
    expect(text.measure('𠀀 𠀀一', 1.5)).toBe(22.5)
    expect(text.draw('𠀀 𠀀一', 8, 5, { scale: 3, color: 0xFF0000, outline: 0.25, outlineColor: 0x00FF00, alpha: 0.5 })).toBe(45)
    expect(batches[0][16] - batches[0][0]).toBe(18)
    expect(indices).toEqual([12, 6])
    expect(driver.uniform4f).toHaveBeenCalledWith(expect.anything(), 0.5, 0, 0, 0.5)
    expect(driver.uniform4f).toHaveBeenCalledWith(expect.anything(), 0, 0.5, 0, 0.5)
    viewport[2] = 300
    text.draw('𠀀', 8, 5, { scale: 6 })
    expect(driver.uniform2f).toHaveBeenCalledWith(expect.anything(), 2 / 300, -2 / 60)
    expect(batches[2][4] - batches[2][0]).toBe(2 * (batches[0][4] - batches[0][0]))
    expect(uploads).toHaveLength(1)
    expect(text.draw('一', 0, 0, { scale: 3, alpha: 0 })).toBe(15)
    expect(indices).toEqual([12, 6, 6])
    text.dispose()
    text.dispose()
    expect(live.size).toBe(0)
    expect(() => text.draw('一', 0, 0, { scale: 1 })).toThrow(/disposed/)
  })

  it('rejects missing glyphs before submitting earlier batches and rejects styles outside the encoded range', () => {
    const { gl, indices } = context()
    const text = createSdfText2D(gl, glyphs, { radius: 1, spread: 2, capacity: 1 })
    expect(() => text.draw('一一?', 0, 0, { scale: 1 })).toThrow(/Missing SDF glyph/)
    expect(() => text.draw('一', 0, 0, { scale: 3, outline: 2 })).toThrow(RangeError)
    expect(() => text.draw('一', 0, 0, { scale: 3, alpha: Number.NaN })).toThrow(RangeError)
    expect(() => text.measure('一', 0)).toThrow(RangeError)
    expect(() => text.measure('一', Number.MAX_VALUE)).toThrow(RangeError)
    expect(indices).toEqual([])
    text.dispose()
  })

  it('enforces device dimensions and the padded atlas budget before upload; releases all handles on GL failure', () => {
    const { gl, driver, live, uploads } = context()
    const lines = {
      H: { advance: 4, strokes: [[0.5, 0.5, 3.5, 0.5]] },
      V: { advance: 4, strokes: [[0.5, 0.5, 0.5, 3.5]] },
    }
    // 两块 8×5 和 5×8 的字形只用 80 个纹素，但整张矩形图集需要 104 个。
    expect(() => createSdfText2D(gl, lines, { radius: 0.5, resolution: 1, maxPixels: 100 })).toThrow(RangeError)
    expect(() => createSdfText2D(gl, glyphs, { radius: 1, resolution: 1024 })).toThrow(RangeError)
    expect(() => createSdfText2D(gl, { A: { advance: 1, strokes: [[0, 1, 2]] } }, { radius: 1 })).toThrow(RangeError)
    expect(uploads).toEqual([])
    driver.getError.mockReturnValueOnce(0x0505)
    expect(() => createSdfText2D(gl, glyphs, { radius: 1 })).toThrow(/0x505/)
    expect(live.size).toBe(0)
  })
})
