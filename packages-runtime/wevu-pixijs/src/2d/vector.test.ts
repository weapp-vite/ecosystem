import type { CanvasPath2D, Image2D, Node2D } from './index'
import type { SceneFeature2D } from './sceneFeature'
import { describe, expect, it } from 'vitest'
import { Container2D } from './index'
import { createVectorFeature2D, createVectorPath2D } from './vector'

interface Piece {
  source: Image2D | string
  vertices: number[]
}

function collect(node: Node2D, feature: SceneFeature2D = createVectorFeature2D()) {
  const pieces: Piece[] = []
  const handled = feature.build(node, (source, data, offset = 0, length = data.length - offset) => {
    const vertices = Array.from(data).slice(offset, offset + length)
    // 场景队列按凸扇展开；凹角会造成额外三角形或重叠混合。
    const n = vertices.length
    expect(n).toBeGreaterThanOrEqual(12)
    for (let i = 0; i < n; i += 4) {
      const j = (i + 4) % n
      const k = (i + 8) % n
      const cross = (vertices[j]! - vertices[i]!) * (vertices[k + 1]! - vertices[i + 1]!)
        - (vertices[j + 1]! - vertices[i + 1]!) * (vertices[k]! - vertices[i]!)
      expect(cross).toBeGreaterThanOrEqual(-1e-8)
    }
    pieces.push({ source, vertices })
  })
  expect(handled).toBe(true)
  return pieces
}

function area(pieces: Piece[]) {
  let sum = 0
  for (const { vertices: v } of pieces) {
    for (let i = 0; i < v.length; i += 4) {
      const j = (i + 4) % v.length
      sum += v[i]! * v[j + 1]! - v[j]! * v[i + 1]!
    }
  }
  return sum / 2
}

function coverage(pieces: Piece[], x: number, y: number) {
  return pieces.filter(({ vertices: v }) => {
    let inside = false
    for (let i = 0; i < v.length; i += 4) {
      const j = (i + 4) % v.length
      if ((v[i + 1]! > y) !== (v[j + 1]! > y)
        && x < v[i]! + (v[j]! - v[i]!) * (y - v[i + 1]!) / (v[j + 1]! - v[i + 1]!)) {
        inside = !inside
      }
    }
    return inside
  }).map(piece => piece.source)
}

describe('vector scene geometry', () => {
  it('keeps a mirrored concavity empty and splits crossing edges at their intersection', () => {
    const stage = new Container2D()
    const node = stage.polygon([0, 0, -10, 0, -10, 10, -7, 10, -7, 3, -3, 3, -3, 10, 0, 10], { color: '#1238' })
    const pieces = collect(node)
    expect(area(pieces)).toBe(72)
    expect(coverage(pieces, -5, 6)).toEqual([])
    expect(coverage(pieces, -8, 6)).toEqual(['#1238'])
    node.points.splice(0, node.points.length, 0, 0, 8, 8, 0, 8, 8, 0)
    expect(area(collect(node))).toBe(32)
  })

  it('resolves evenodd and nonzero holes without blending a nested fill twice', () => {
    const path = createVectorPath2D()
    path.rect(0, 0, 12, 10)
    const hole = createVectorPath2D()
    hole.rect(3, 2, 6, 6)
    const version = path.version
    path.addPath(hole)
    hole.clear()
    expect(path.version).toBeGreaterThan(version)
    const node = new Container2D().path(path, { fill: '#fed8', fillRule: 'evenodd' })
    const feature = createVectorFeature2D()
    const ring = collect(node, feature)
    expect(area(ring)).toBe(84)
    expect(coverage(ring, 5, 5)).toEqual([])
    node.fillRule = 'nonzero'
    expect(area(collect(node, feature))).toBe(120)
    path.clear()
    path.rect(0, 0, 12, 10)
    path.rect(9, 2, -6, 6)
    expect(area(collect(node, feature))).toBe(84)
  })

  it('clips corner radii to both signed extents and preserves local coordinates under a node mirror', () => {
    const panel = new Container2D().rect({ width: -20, height: -10, cornerRadius: 40, color: '#abc', scaleX: -1 })
    const pieces = collect(panel)
    expect(coverage(pieces, -0.3, -0.3)).toEqual([])
    expect(coverage(pieces, -19, -5)).toEqual(['#abc'])
    expect(coverage(pieces, 2, -5)).toEqual([])
    expect(area(pieces)).toBeCloseTo(100 + Math.PI * 25, -1)
  })

  it('projects trimmed, rotated nine-slice texels using source pixels, frame resolution and anchor', () => {
    const image = { width: 16, height: 16, naturalWidth: 32, naturalHeight: 32 }
    const frame = {
      x: 4,
      y: 8,
      width: 6,
      height: 8,
      rotated: true,
      resolution: 2,
      anchor: { x: 0.5, y: 0.5 },
      trim: { offsetX: 2, offsetY: 1, originalWidth: 12, originalHeight: 8 },
    }
    const slice = { left: 4, right: 4, top: 2, bottom: 2 }
    const node = new Container2D().sprite(image, { frame, slice, width: 20, height: 10, scaleX: -1 })
    const pieces = collect(node)
    expect(area(pieces)).toBe(162)
    expect(coverage(pieces, -9.5, -4.2)).toEqual([])
    expect(coverage(pieces, -8.5, -4.2)).toEqual([image])
    const vertices = pieces.flatMap(({ vertices: v }) => [v.slice(0, 4), v.slice(4, 8), v.slice(8, 12), v.slice(12, 16)])
    expect(vertices).toContainEqual([-9, -4.5, 10 / 32, 8 / 32])
    expect(vertices).toContainEqual([-8, -4, 9 / 32, 10 / 32])
    expect(vertices).toContainEqual([8, 4, 5 / 32, 14 / 32])
    node.width = 2
    expect(area(collect(node))).toBe(9.5)
    node.slice = { left: 12 }
    expect(() => collect(node)).toThrow(/stretchable center/)
  })

  it('emits butt ends, mitered joins and one layer of translucent stroke at crossings', () => {
    const path = createVectorPath2D()
    path.moveTo(0, 0)
    path.lineTo(10, 0)
    path.lineTo(10, 10)
    const node = new Container2D().path(path, { stroke: '#f008', lineWidth: 2 })
    const pieces = collect(node)
    expect(area(pieces)).toBe(40)
    expect(coverage(pieces, -0.5, 0)).toEqual([])
    expect(coverage(pieces, 10.7, -0.7)).toEqual(['#f008'])
    path.moveTo(6, -5)
    path.lineTo(6, 5)
    expect(area(collect(node))).toBe(56)
    path.clear()
    path.rect(0, 0, 10, 10)
    node.fill = '#12345678'
    const frame = collect(node)
    expect(coverage(frame, 0.4, 0.4)).toEqual(['#12345678', '#f008'])
    expect(coverage(frame, -0.8, -0.8)).toEqual(['#f008'])
    expect(area(frame)).toBe(180)
  })

  it('follows a quadratic, a cubic, a tangent arc and a rotated elliptical hole', () => {
    const path = createVectorPath2D()
    path.moveTo(0, 0)
    path.quadraticCurveTo(5, -10, 10, 0)
    path.bezierCurveTo(10, 8, 0, 8, 0, 0)
    path.closePath()
    const node = new Container2D().path(path, { fill: '#fff', stroke: '#111', lineWidth: 1 })
    const curves = collect(node)
    expect(coverage(curves, 5, -4.9)).toContain('#111')
    expect(coverage(curves, 5, 5.9)).toContain('#111')
    expect(coverage(curves, 5, 2)).toEqual(['#fff'])
    path.clear()
    path.moveTo(0, 0)
    path.arcTo(10, 0, 10, 10, 5)
    path.lineTo(10, 10)
    const tangent = collect(node)
    expect(coverage(tangent, 8.5, 1.5)).toContain('#111')
    expect(coverage(tangent, 9.9, 0.2)).toEqual([])
    path.clear()
    path.arc(0, 0, 20, 0, 2 * Math.PI)
    path.moveTo(0, 10)
    path.ellipse(0, 0, 10, 4, Math.PI / 2, 0, -2 * Math.PI, true)
    const ring = collect(node)
    expect(coverage(ring, 0, 7)).toEqual([])
    expect(coverage(ring, 7, 0)).toEqual(['#fff'])
  })

  it('rejects runaway inputs before submission and reuses the feature after failure', () => {
    const stage = new Container2D()
    const path = createVectorPath2D()
    path.rect(0, 0, 4, 4)
    const version = path.version
    expect(() => path.arc(0, 0, 1e12, 0, 6)).toThrow(RangeError)
    expect(() => path.arcTo(1, 2, 3, 4, -1)).toThrow(RangeError)
    expect(() => path.lineTo(Number.NaN, 0)).toThrow(RangeError)
    expect(path.version).toBe(version)
    const feature = createVectorFeature2D()
    const node = stage.path(path, { fill: '#fff', stroke: '#000' })
    let submitted = 0
    const emit = () => {
      submitted++
    }
    for (let x = 0; x < 150; x++) {
      path.rect(x, 0, 1, 4)
    }
    expect(() => feature.build(node, emit)).toThrow(/budget/)
    expect(submitted).toBe(0)
    path.clear()
    path.rect(0, 0, 4, 4)
    expect(area(collect(node, feature))).toBe(32)
    const opaque = {} as CanvasPath2D
    expect(feature.build(stage.path(opaque, { fill: '#fff' }), emit)).toBe(false)
    expect(() => path.addPath(opaque)).toThrow(TypeError)
    node.stroke = 'red'
    expect(feature.build(node, emit)).toBe(false)
    expect(submitted).toBe(0)
  })
})
