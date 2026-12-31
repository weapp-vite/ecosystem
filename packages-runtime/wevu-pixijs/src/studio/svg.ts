import type { Attributes, Painter } from './svg/path'
import { SaxesParser } from 'saxes'
import { numbers, path, scalar, transforms } from './svg/path'

interface Gradient {
  attrs: Attributes
  radial: boolean
  stops: [number, string][]
}
interface Group {
  paint: Attributes
  opacity: number
  ops: Painter[]
  hidden: boolean
  gradient?: Gradient
}

function fraction(value: string) {
  return value.endsWith('%') ? scalar(value.slice(0, -1)) / 100 : scalar(value)
}

function brush(source: string, outline: ReturnType<typeof path>, gradients: Map<string, Gradient>) {
  if (!source.startsWith('url(')) {
    return () => source
  }
  const ref = /^url\(#([\w.-]+)\)$/.exec(source)
  if (!ref) {
    throw new TypeError('Only local SVG paint servers are allowed')
  }
  return (ctx: CanvasRenderingContext2D) => {
    const gradient = gradients.get(ref[1])
    if (!gradient) {
      throw new RangeError(`Missing SVG gradient: ${ref[1]}`)
    }
    const { attrs: a, stops, radial } = gradient
    const user = a.gradientUnits === 'userSpaceOnUse'
    const x = (v: string) => user ? scalar(v) : outline.minX + fraction(v) * outline.width
    const y = (v: string) => user ? scalar(v) : outline.minY + fraction(v) * outline.height
    const style = radial
      ? ctx.createRadialGradient(
          x(a.fx ?? a.cx ?? '0.5'),
          y(a.fy ?? a.cy ?? '0.5'),
          0,
          x(a.cx ?? '0.5'),
          y(a.cy ?? '0.5'),
          fraction(a.r ?? '0.5') * (user ? 1 : Math.max(outline.width, outline.height)),
        )
      : ctx.createLinearGradient(x(a.x1 ?? '0'), y(a.y1 ?? '0'), x(a.x2 ?? '1'), y(a.y2 ?? '0'))
    for (const [at, color] of stops) {
      style.addColorStop(at, color)
    }
    return style
  }
}

function shape(tag: string, attrs: Attributes, group: Group, gradients: Map<string, Gradient>): Painter {
  const outline = path(tag, attrs)
  const { ops, paint: a, opacity } = group
  const fill = a.fill === 'none' || tag === 'line' ? null : brush(a.fill ?? '#000', outline, gradients)
  const width = scalar(a['stroke-width'], 1)
  const stroke = width > 0 && a.stroke && a.stroke !== 'none' ? brush(a.stroke, outline, gradients) : null
  const fillOpacity = opacity * scalar(a['fill-opacity'], 1)
  const strokeOpacity = opacity * scalar(a['stroke-opacity'], 1)
  return (ctx) => {
    if (!outline.commands.length) {
      return
    }
    ctx.save()
    try {
      for (const op of ops) {
        op(ctx)
      }
      ctx.beginPath()
      for (const command of outline.commands) {
        command(ctx)
      }
      const alpha = ctx.globalAlpha
      if (fill) {
        ctx.globalAlpha = alpha * fillOpacity
        ctx.fillStyle = fill(ctx)
        if (a['fill-rule'] === 'evenodd') {
          ctx.fill('evenodd')
        }
        else {
          ctx.fill()
        }
      }
      if (stroke) {
        ctx.globalAlpha = alpha * strokeOpacity
        ctx.lineWidth = width
        ctx.lineCap = (a['stroke-linecap'] ?? 'butt') as CanvasLineCap
        ctx.lineJoin = (a['stroke-linejoin'] ?? 'miter') as CanvasLineJoin
        ctx.strokeStyle = stroke(ctx)
        ctx.stroke()
      }
    }
    finally {
      ctx.restore()
    }
  }
}

/** 编译静态 SVG 图形。仅访问文档内的渐变，不装载外部资源或执行脚本。 */
export function compileSvg2D(xml: string) {
  if (xml.length > 1024 * 1024) {
    throw new RangeError('SVG exceeds 1 MiB of text')
  }
  const parser = new SaxesParser({ xmlns: false })
  const gradients = new Map<string, Gradient>()
  const stack: Group[] = []
  const paints: Painter[] = []
  let view: number[] = []
  let elements = 0
  let stretch = false
  parser.on('doctype', () => {
    throw new TypeError('SVG DTD is not supported')
  })
  parser.on('opentag', ({ name, attributes: attrs }) => {
    if (++elements > 4096 || stack.length >= 32) {
      throw new RangeError('SVG complexity limit exceeded')
    }
    if (attrs.style) {
      for (const declaration of attrs.style.split(';')) {
        const colon = declaration.indexOf(':')
        if (colon > 0) {
          attrs[declaration.slice(0, colon).trim()] = declaration.slice(colon + 1).trim()
        }
      }
    }
    if (!stack.length) {
      if (name !== 'svg') {
        throw new TypeError('Expected SVG root')
      }
      view = attrs.viewBox ? numbers(attrs.viewBox) : [0, 0, scalar(attrs.width), scalar(attrs.height)]
      if (view.length !== 4 || view[2] <= 0 || view[3] <= 0) {
        throw new RangeError('SVG requires a positive viewBox or size')
      }
      stretch = attrs.preserveAspectRatio === 'none'
    }
    const parent = stack[stack.length - 1]
    const ops = parent?.ops ?? []
    const group: Group = {
      paint: { ...parent?.paint, ...attrs },
      opacity: (parent?.opacity ?? 1) * Math.min(1, Math.max(0, scalar(attrs.opacity, 1))),
      ops: attrs.transform ? ops.concat(transforms(attrs.transform.trim())) : ops,
      hidden: parent?.hidden || attrs.display === 'none' || name === 'defs',
    }
    stack.push(group)
    if (name === 'linearGradient' || name === 'radialGradient') {
      if (!attrs.id || gradients.has(attrs.id)) {
        throw new TypeError('Expected a unique SVG gradient id')
      }
      group.gradient = { attrs, radial: name === 'radialGradient', stops: [] }
      gradients.set(attrs.id, group.gradient)
    }
    else if (name === 'stop' && parent?.gradient) {
      const stops = parent.gradient.stops
      const offset = Math.max(stops[stops.length - 1]?.[0] ?? 0, Math.min(1, fraction(attrs.offset ?? '0')))
      if (stops.length >= 256) {
        throw new RangeError('Too many gradient stops')
      }
      stops.push([offset, attrs['stop-color'] ?? '#000'])
    }
    else if (!group.hidden && !['svg', 'title', 'desc', 'g'].includes(name)) {
      paints.push(shape(name, attrs, group, gradients))
    }
  })
  parser.on('closetag', () => stack.pop())
  parser.write(xml).close()
  const [left, top, width, height] = view
  return {
    width,
    height,
    draw(ctx: CanvasRenderingContext2D, x = 0, y = 0, w = width, h = height) {
      if (!(w > 0 && h > 0)) {
        return
      }
      const sx = w / width
      const sy = h / height
      const scale = Math.min(sx, sy)
      ctx.save()
      try {
        ctx.beginPath()
        ctx.rect(x, y, w, h)
        ctx.clip()
        ctx.translate(stretch ? x : x + (w - width * scale) / 2, stretch ? y : y + (h - height * scale) / 2)
        ctx.scale(stretch ? sx : scale, stretch ? sy : scale)
        ctx.translate(-left, -top)
        for (const paint of paints) {
          paint(ctx)
        }
      }
      finally {
        ctx.restore()
      }
    },
  }
}

/** 将 SVG 栅格化至独占的画布并返回可供图集与材质使用的 RGBA8。普通绘制请用 draw，避免同步读回。 */
export function rasterizeSvg2D(ctx: CanvasRenderingContext2D, xml: string) {
  const { width, height } = ctx.canvas
  const vector = compileSvg2D(xml)
  ctx.save()
  try {
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.globalAlpha = 1
    ctx.globalCompositeOperation = 'source-over'
    ctx.clearRect(0, 0, width, height)
    vector.draw(ctx, 0, 0, width, height)
    const { data } = ctx.getImageData(0, 0, width, height)
    return { width, height, rgba: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) }
  }
  finally {
    ctx.restore()
  }
}
