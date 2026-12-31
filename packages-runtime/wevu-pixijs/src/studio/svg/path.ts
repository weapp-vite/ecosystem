import svgpath from 'svgpath'

export type Attributes = Record<string, string>
export type Painter = (ctx: CanvasRenderingContext2D) => void

export function scalar(s: string | undefined, fallback = 0) {
  if (s === undefined) {
    return fallback
  }
  const n = Number(s.replace(/px$/, ''))
  if (!Number.isFinite(n) || Math.abs(n) > 1e8 || !s.trim()) {
    throw new RangeError('Invalid SVG coordinate')
  }
  return n
}

export function numbers(s: string) {
  const tokens = s.match(/[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?|[^\s,]/gi)
  return tokens?.map(t => scalar(t)) ?? []
}

export function transforms(value: string): Painter[] {
  const list: Painter[] = []
  const pattern = /([a-z]+)\s*\(([^()]*)\)[\s,]*/iy
  let at = 0
  while (at < value.length) {
    const token = pattern.exec(value)
    if (!token || list.length >= 64) {
      throw new TypeError('Invalid SVG transform list')
    }
    at = pattern.lastIndex
    const args = numbers(token[2])
    const [a, b, c, d, e, f] = args
    const n = args.length
    const op = token[1]
    if (op === 'matrix' && n === 6) {
      list.push(ctx => ctx.transform(a, b, c, d, e, f))
    }
    else if (op === 'translate' && (n === 1 || n === 2)) {
      list.push(ctx => ctx.translate(a, b ?? 0))
    }
    else if (op === 'scale' && (n === 1 || n === 2)) {
      list.push(ctx => ctx.scale(a, b ?? a))
    }
    else if (op === 'rotate' && (n === 1 || n === 3)) {
      const angle = a * Math.PI / 180
      list.push((ctx) => {
        if (n === 3) {
          ctx.translate(b, c)
        }
        ctx.rotate(angle)
        if (n === 3) {
          ctx.translate(-b, -c)
        }
      })
    }
    else if ((op === 'skewX' || op === 'skewY') && n === 1) {
      const tangent = Math.tan(a * Math.PI / 180)
      list.push(ctx => ctx.transform(1, op === 'skewY' ? tangent : 0, op === 'skewX' ? tangent : 0, 1, 0, 0))
    }
    else {
      throw new TypeError(`Invalid SVG transform: ${op}`)
    }
  }
  return list
}

function data(tag: string, a: Attributes) {
  if (tag === 'path') {
    return a.d ?? ''
  }
  if (tag === 'line') {
    return `M${scalar(a.x1)} ${scalar(a.y1)}L${scalar(a.x2)} ${scalar(a.y2)}`
  }
  if (tag === 'polygon' || tag === 'polyline') {
    return `M${a.points ?? ''}${tag === 'polygon' ? 'Z' : ''}`
  }
  if (tag === 'rect') {
    const x = scalar(a.x)
    const y = scalar(a.y)
    const w = scalar(a.width)
    const h = scalar(a.height)
    if (w <= 0 || h <= 0) {
      return ''
    }
    const rx = Math.min(w / 2, scalar(a.rx ?? a.ry))
    const ry = Math.min(h / 2, scalar(a.ry ?? a.rx))
    if (rx <= 0 || ry <= 0) {
      return `M${x} ${y}h${w}v${h}h${-w}Z`
    }
    const arc = `a${rx} ${ry} 0 0 1 `
    return `M${x + rx} ${y}H${x + w - rx}${arc}${rx} ${ry}V${y + h - ry}${arc}${-rx} ${ry}H${x + rx}${arc}${-rx} ${-ry}V${y + ry}${arc}${rx} ${-ry}Z`
  }
  if (tag === 'circle' || tag === 'ellipse') {
    const x = scalar(a.cx)
    const y = scalar(a.cy)
    const rx = scalar(a.r ?? a.rx)
    const ry = scalar(a.r ?? a.ry)
    const arc = `a${rx} ${ry} 0 1 0 `
    return rx > 0 && ry > 0 ? `M${x - rx} ${y}${arc}${2 * rx} 0${arc}${-2 * rx} 0Z` : ''
  }
  throw new TypeError(`Unsupported SVG element: ${tag}`)
}

/** 预编译曲线，微信节点不要求 Path2D 或 ellipse。 */
export function path(tag: string, attrs: Attributes) {
  const source = data(tag, attrs)
  const normalized = svgpath(source)
  if ((normalized as { err?: string }).err) {
    throw new TypeError('Invalid SVG path')
  }
  const commands: Painter[] = []
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  function include(x: number, y: number) {
    minX = Math.min(minX, x)
    minY = Math.min(minY, y)
    maxX = Math.max(maxX, x)
    maxY = Math.max(maxY, y)
  }
  normalized.abs().unshort().unarc().iterate((s, _, x, y) => {
    if (commands.length >= 16384 || !s.slice(1).every(Number.isFinite)) {
      throw new RangeError('Invalid or excessive SVG path')
    }
    switch (s[0]) {
      case 'M':
        include(s[1], s[2])
        commands.push(ctx => ctx.moveTo(s[1], s[2]))
        break
      case 'L':
      case 'H':
      case 'V': {
        const px = s[0] === 'V' ? x : s[1]
        const py = s[0] === 'H' ? y : s[0] === 'V' ? s[1] : s[2]
        include(px, py)
        commands.push(ctx => ctx.lineTo(px, py))
        break
      }
      case 'Q':
        include(s[1], s[2])
        include(s[3], s[4])
        commands.push(ctx => ctx.quadraticCurveTo(s[1], s[2], s[3], s[4]))
        break
      case 'C':
        include(s[1], s[2])
        include(s[3], s[4])
        include(s[5], s[6])
        commands.push(ctx => ctx.bezierCurveTo(s[1], s[2], s[3], s[4], s[5], s[6]))
        break
      case 'Z':
      case 'z':
        commands.push(ctx => ctx.closePath())
        break
      default:
        throw new TypeError('Unexpected SVG path command')
    }
  })
  return { commands, minX, minY, width: maxX - minX, height: maxY - minY }
}
