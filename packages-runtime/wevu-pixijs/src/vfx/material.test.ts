import type { VfxGraph } from './material'
import { expect, it } from 'vitest'
import { compileVfxMaterial } from './material'

const pos = { x: 0, y: 1 }
const graph = {
  nodes: [
    { ...pos, id: 'red', kind: 'color', value: [1, 0, 0] },
    { ...pos, id: 'age', kind: 'age' },
  ],
  color: 'red',
  opacity: 'age',
  scale: 'age',
} as const satisfies VfxGraph

it('samples shared dependencies in any node order and overwrites only the selected particle', () => {
  const material = compileVfxMaterial({
    nodes: [
      { ...pos, id: 'tint', kind: 'mix', a: 'red', b: 'blue', t: 'sum' },
      { ...pos, id: 'fade', kind: 'invert', input: 'sum' },
      { ...pos, id: 'size', kind: 'multiply', a: 'wave', b: 'gain' },
      { ...pos, id: 'wave', kind: 'sine', input: 'clock' },
      { ...pos, id: 'clock', kind: 'time' },
      { ...pos, id: 'sum', kind: 'add', a: 'age', b: 'seed' },
      { ...pos, id: 'seed', kind: 'random' },
      { ...pos, id: 'gain', kind: 'number', value: 6 },
      { ...pos, id: 'blue', kind: 'color', value: [0, 0.5, 1] },
      ...graph.nodes,
    ],
    color: 'tint',
    opacity: 'fade',
    scale: 'size',
  } satisfies VfxGraph)
  const out = new Float32Array(10)
  material.sample(0.25, 0.5, Math.PI / 6, out, 5)
  material.sample(1, 0.75, Math.PI / 2, out)
  expect([...out]).toEqual([0, 0.5, 1, 0, 4, 0.25, 0.375, 0.75, 0.25, 3])
  material.sample(0, 0, -Math.PI / 2, out, 5)
  expect([...out.slice(5)]).toEqual([1, 0, 0, 1, 0])
  expect(material.typeOf('tint')).toBe('color')
  expect(material.typeOf('wave')).toBe('number')
  expect(material.typeOf('constructor')).toBeUndefined()
})

it('preserves unconnected nodes in a frozen JSON snapshot independent of editor mutations', () => {
  const rgb = [1, 0, 0]
  const color = { ...graph.nodes[0], value: rgb, temporary: true }
  const spare = { ...pos, kind: 'invert', id: '__proto__', input: 'age' }
  const nodes = [color, spare, graph.nodes[1]]
  const material = compileVfxMaterial({ ...graph, nodes, selected: 'red' })
  rgb[0] = 0
  color.x = 1
  nodes.reverse()
  expect(material.graph).toEqual({ ...graph, nodes: [graph.nodes[0], spare, graph.nodes[1]] })
  expect(material.typeOf('__proto__')).toBe('number')
  const first = material.graph.nodes[0]
  expect(Object.isFrozen(material.graph)).toBe(true)
  expect(Object.isFrozen(material.graph.nodes)).toBe(true)
  expect(Object.isFrozen(first)).toBe(true)
  expect(first.kind === 'color' && Object.isFrozen(first.value)).toBe(true)
  const out = new Float32Array(5)
  compileVfxMaterial(JSON.parse(JSON.stringify(material.graph))).sample(0.5, 0, 0, out)
  expect([...out]).toEqual([1, 0, 0, 0.5, 0.5])
})

it('keeps overflow out of downstream arithmetic and clamps RGB and opacity', () => {
  const material = compileVfxMaterial({
    nodes: [
      { ...pos, id: 'light', kind: 'color', value: [-2, 0.5, 3] },
      { ...pos, id: 'max', kind: 'number', value: Number.MAX_VALUE },
      { ...pos, id: 'double', kind: 'add', a: 'max', b: 'max' },
      { ...pos, id: 'product', kind: 'multiply', a: 'double', b: 'age' },
      graph.nodes[1],
    ],
    color: 'light',
    opacity: 'double',
    scale: 'product',
  })
  const out = new Float32Array(5)
  material.sample(0, 0, 0, out)
  expect([...out]).toEqual([0, 0.5, 1, 1, 0])
})

it('counts unconnected nodes toward the 32 node limit', () => {
  const nodes = [...graph.nodes, ...Array.from({ length: 30 }, (_, i) => ({ ...pos, kind: 'time', id: `clock${i}` }))]
  expect(compileVfxMaterial({ ...graph, nodes }).typeOf('clock29')).toBe('number')
  expect(() => compileVfxMaterial({ ...graph, nodes: [...nodes, { ...pos, kind: 'time', id: 'extra' }] })).toThrow(/node count/)
})

it('rejects cycles both on the output path and in detached subgraphs', () => {
  const nodes = [
    ...graph.nodes,
    { ...pos, kind: 'add', id: 'a', a: 'age', b: 'b' },
    { ...pos, kind: 'sine', id: 'b', input: 'a' },
  ]
  expect(() => compileVfxMaterial({ ...graph, nodes, scale: 'a' })).toThrow(/cycle/)
  expect(() => compileVfxMaterial({ ...graph, nodes })).toThrow(/cycle/)
})

it.each([
  { color: 'age' },
  { opacity: 'red' },
  { scale: 'unknown' },
  { nodes: [] },
  { nodes: null },
])('rejects invalid graph outputs or nodes: %j', (change) => {
  expect(() => compileVfxMaterial({ ...graph, ...change })).toThrow(RangeError)
})

it.each([
  { kind: 'age', id: 'red' },
  { kind: 'random', id: '  ' },
  { kind: 'time', id: 'x'.repeat(65) },
  { kind: 'age', x: -0.1 },
  { kind: 'age', y: 1.1 },
  { kind: 'time', x: Number.NaN },
  { kind: 'number', value: Infinity },
  { kind: 'number', value: '1' },
  { kind: 'color', value: [1, 0] },
  { kind: 'color', value: [1, Number.NaN, 0] },
  { kind: 'invert', input: 'missing' },
  { kind: 'sine', input: 'red' },
  { kind: 'multiply', a: 'age', b: 'red' },
  { kind: 'mix', a: 'age', b: 'red', t: 'age' },
  { kind: 'mix', a: 'red', b: 'red', t: 'red' },
  { kind: 'script' },
])('rejects invalid detached node: %j', (change) => {
  const nodes = [...graph.nodes, { ...pos, id: 'extra', ...change }]
  expect(() => compileVfxMaterial({ ...graph, nodes })).toThrow(RangeError)
})

it('rejects invalid samples and partial writes before modifying the caller buffer', () => {
  const { sample } = compileVfxMaterial(graph)
  const out = new Float32Array(6).fill(-1)
  expect(() => sample(-1, 0, 0, out)).toThrow(RangeError)
  expect(() => sample(0, 1.01, 0, out)).toThrow(RangeError)
  expect(() => sample(0, 0, Number.NaN, out)).toThrow(RangeError)
  expect(() => sample(0, 0, 0, out, 0.5)).toThrow(RangeError)
  expect(() => sample(0, 0, 0, out, 2)).toThrow(RangeError)
  expect([...out]).toEqual([-1, -1, -1, -1, -1, -1])
})
