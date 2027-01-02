import type { VfxGraph, VfxNode, VfxOutput, VfxPort } from '@wevu/pixijs/vfx'
import { vfxPorts } from '@wevu/pixijs/vfx'

export const nodeKinds = ['color', 'number', 'age', 'random', 'time', 'mix', 'multiply', 'add', 'sine', 'invert'] as const
export const nodeTitles = { age: '寿命', random: '随机', time: '时间', number: '常量', color: '颜色', mix: '混色', multiply: '乘法', add: '加法', sine: '正弦', invert: '反相' }
export const outputs: VfxOutput[] = ['color', 'opacity', 'scale']
const labels = ['颜色', '透明度', '尺寸']
export const palette = [
  [1, 0.83, 0.32],
  [1, 0.12, 0.23],
  [0.15, 0.95, 0.82],
  [0.22, 0.56, 1],
  [0.7, 0.32, 1],
  [1, 1, 1],
] as const
const graphW = 384
const graphH = 168
const w = 72
const h = 30
const spanX = 210
const spanY = graphH - h - 8
const exitX = 300
const exitTop = (i: number) => 14 + 54 * i
const nodeX = (n: VfxNode) => 6 + spanX * n.x
const nodeY = (n: VfxNode) => 4 + spanY * n.y
const clamp = (v: number) => Math.min(1, Math.max(0, v))

export function nodeAt(graph: VfxGraph, x: number, y: number) {
  for (let i = graph.nodes.length - 1; i >= 0; i--) {
    const node = graph.nodes[i]!
    if (x >= nodeX(node) && x <= nodeX(node) + w && y >= nodeY(node) && y <= nodeY(node) + h) {
      return node
    }
  }
}
export function outputAt(x: number, y: number) {
  if (x >= exitX && x <= exitX + 77) {
    return outputs.find((_, i) => y >= exitTop(i) && y <= exitTop(i) + h)
  }
}
export function shiftNode(node: VfxNode, dx: number, dy: number): VfxNode {
  return { ...node, x: clamp(node.x + dx / spanX), y: clamp(node.y + dy / spanY) }
}
export function newNode(graph: VfxGraph, kind: VfxNode['kind']): VfxNode {
  let next = 1
  while (graph.nodes.some(n => n.id === `n${next}`)) {
    next++
  }
  const n = { id: `n${next}`, x: 0.45, y: 0.05 + (next - 1) % 4 * 0.28 }
  const source = graph.opacity
  switch (kind) {
    case 'number': return { ...n, kind, value: 1 }
    case 'color': return { ...n, kind, value: palette[2] }
    case 'invert':
    case 'sine': return { ...n, kind, input: source }
    case 'add':
    case 'multiply': return { ...n, kind, a: source, b: graph.scale }
    case 'mix': return { ...n, kind, a: graph.color, b: graph.color, t: source }
    default: return { ...n, kind }
  }
}

function input(node: VfxNode, port: VfxPort) {
  if (port === 'input' && 'input' in node) {
    return node.input
  }
  if (port === 't' && node.kind === 'mix') {
    return node.t
  }
  if ((port === 'a' || port === 'b') && 'a' in node) {
    return node[port]
  }
}

export function drawGraph(ctx: CanvasRenderingContext2D, graph: VfxGraph, selected: string, source: string, preview?: VfxNode) {
  const nodes = graph.nodes.map(n => preview?.id === n.id ? preview : n)
  ctx.setTransform(2, 0, 0, 2, 0, 0)
  ctx.fillStyle = '#0b1327'
  ctx.fillRect(0, 0, graphW, graphH)
  function line(from: string | undefined, x: number, y: number) {
    const origin = nodes.find(node => node.id === from)
    if (!origin) {
      return
    }
    const sx = nodeX(origin) + w
    const sy = nodeY(origin) + h / 2
    const mid = (sx + x) / 2
    ctx.strokeStyle = origin.id === (source || selected) ? '#ffcc80' : '#619bb6'
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.moveTo(sx, sy)
    ctx.bezierCurveTo(mid, sy, mid, y, x, y)
    ctx.stroke()
    ctx.fillStyle = ctx.strokeStyle
    ctx.fillRect(x - 3, y - 2, 4, 4)
  }
  for (const node of nodes) {
    const ports = vfxPorts(node)
    ports.forEach((port, i) => line(input(node, port), nodeX(node), nodeY(node) + h * (i + 1) / (ports.length + 1)))
  }
  outputs.forEach((key, index) => line(graph[key], exitX, exitTop(index) + h / 2))
  ctx.font = '12px sans-serif'
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'center'
  for (const node of nodes) {
    const x = nodeX(node)
    const y = nodeY(node)
    ctx.fillStyle = source === node.id ? '#ffcc80' : node.id === selected ? '#7ee6cf' : '#294369'
    ctx.fillRect(x, y, w, h)
    ctx.fillStyle = node.id === source || node.id === selected ? '#10192f' : '#f5f8ff'
    const name = node.kind === 'number' ? node.value.toFixed(2) : nodeTitles[node.kind]
    ctx.fillText(name, x + w / 2, y + h / 2, w - 6)
    if (node.kind === 'color') {
      ctx.fillStyle = `rgb(${node.value.map(n => Math.round(clamp(n) * 255)).join(',')})`
      ctx.fillRect(x, y, 9, h)
    }
  }
  for (let i = 0; i < outputs.length; i++) {
    const y = exitTop(i)
    ctx.fillStyle = '#214643'
    ctx.fillRect(exitX, y, 77, h)
    ctx.fillStyle = '#9af3df'
    ctx.fillText(`→ ${labels[i]}`, exitX + 38, y + h / 2)
  }
}
