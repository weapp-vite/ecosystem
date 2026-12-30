import { describe, expect, it } from 'vitest'
import { createMeshSurface3D } from './surface'
import { compileSvg2D } from './svg'

const head = '<svg viewBox="-4 2 80 50">'

describe('static SVG asset limits', () => {
  it('rejects malformed paths, recursive documents and executable elements before drawing', () => {
    for (const element of ['<path d="M12 15 L1"/>', '<script>untrusted()</script>', '<image href="file.png"/>', '<rect fill="url(https://invalid)" width="1" height="1"/>', '<g transform="scale(1) garbage"/>']) {
      expect(() => compileSvg2D(`${head}${element}</svg>`)).toThrow()
    }
    expect(() => compileSvg2D(`<!DOCTYPE svg>${head}</svg>`)).toThrow(/DTD/)
    expect(() => compileSvg2D(`${head}${'<g>'.repeat(32)}${'</g>'.repeat(32)}</svg>`)).toThrow(/complexity/)
    expect(() => compileSvg2D('<svg viewBox="0 0 0 1"/>')).toThrow(/positive/)
  })

  it('loads the viewport independently from the requested output size', () => {
    const { width, height } = compileSvg2D(`${head}<path d="M2 0H5v12Z"/></svg>`)
    expect([width, height]).toEqual([80, 50])
    const pixels = compileSvg2D('<svg width="128px" height="256px"/>')
    expect([pixels.width, pixels.height]).toEqual([128, 256])
  })
})

it('rejects corrupt indices without acquiring an irreversible canvas context', async () => {
  const canvas = {
    width: 10,
    height: 10,
    getContext() {
      throw new Error('cannot change canvas type after acquisition')
    },
  }
  const shape = { positions: new Float32Array(9), normals: new Float32Array(9), indices: new Uint16Array([0, 1, 3]) }
  await expect(createMeshSurface3D(canvas, shape)).rejects.toThrow(/missing vertex/)
  shape.indices[2] = 2
  shape.positions[1] = Number.NaN
  await expect(createMeshSurface3D(canvas, shape)).rejects.toThrow(/finite/)
})
