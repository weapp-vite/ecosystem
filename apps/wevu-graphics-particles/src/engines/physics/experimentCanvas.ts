import type { CanvasTarget } from '@wevu/pixijs'
import type { RigidBody2D } from '@wevu/pixijs/physics'
import type { Experiment } from './experiments'

const mint = '#61e4ca'
const gold = '#ffbf75'
const lilac = '#b29aff'
const coral = '#f789a9'
const ink = '#17152e'
const palette = [lilac, gold, mint, coral]

function disc(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number, color: string) {
  ctx.beginPath()
  ctx.arc(x, y, radius, 0, Math.PI * 2)
  ctx.fillStyle = color
  ctx.fill()
}

function drawLink(ctx: CanvasRenderingContext2D, scene: Experiment) {
  const a = scene.bodies[0]!
  const b = scene.bodies[1]!
  const dx = b.x - a.x
  const dy = b.y - a.y
  const distance = Math.hypot(dx, dy)
  ctx.save()
  ctx.translate(a.x, a.y)
  ctx.rotate(Math.atan2(dy, dx))
  ctx.strokeStyle = scene.link === 'spring' ? mint : gold
  ctx.lineWidth = 2.5
  ctx.beginPath()
  ctx.moveTo(0, 0)
  if (scene.link === 'spring') {
    for (let i = 1; i < 24; i++) {
      ctx.lineTo(i * distance / 24, i % 2 ? -6 : 6)
    }
    ctx.lineTo(distance, 0)
  }
  else {
    const sag = Math.sqrt(Math.max(0, 154 ** 2 - distance ** 2)) * 0.55
    ctx.quadraticCurveTo(distance / 2, dx < 0 ? -sag : sag, distance, 0)
  }
  ctx.stroke()
  ctx.restore()
}

function drawBody(ctx: CanvasRenderingContext2D, body: RigidBody2D, i: number, highlighted: boolean) {
  const { width, height } = body
  const half = width / 2
  const color = palette[i % palette.length]!
  ctx.save()
  ctx.translate(body.x, body.y)
  ctx.rotate(body.angle)
  if (body.shape === 'circle') {
    if (!body.mass && half > 10) {
      disc(ctx, 0, 0, half + 4, highlighted ? '#fff' : '#383252')
      disc(ctx, 0, 0, half, color)
      disc(ctx, 0, 0, half - 3, ink)
      disc(ctx, 0, 0, half - 8, highlighted ? '#fff' : color)
    }
    else {
      disc(ctx, 0, 0, half, body.mass ? mint : lilac)
      disc(ctx, -half * 0.28, -half * 0.28, half * 0.27, '#eaffff')
    }
  }
  else {
    ctx.fillStyle = body.sleeping ? '#786d98' : body.mass ? color : gold
    ctx.fillRect(-half, -height / 2, width, height)
    if (!body.mass && width > height) {
      disc(ctx, i % 2 ? -half + 17 : half - 17, 0, 4, ink)
    }
    if (body.mass) {
      ctx.strokeStyle = '#423659'
      ctx.lineWidth = 1.5
      ctx.strokeRect(-half + 3, -half + 3, width - 6, width - 6)
      ctx.beginPath()
      ctx.moveTo(-half + 3, -half + 3)
      ctx.lineTo(half - 3, half - 3)
      ctx.moveTo(-half + 3, half - 3)
      ctx.lineTo(half - 3, -half + 3)
      ctx.stroke()
    }
  }
  ctx.restore()
}

export function createExperimentCanvas(canvas: CanvasTarget) {
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | null
  if (!ctx) {
    throw new Error('无法获取 Canvas 2D')
  }
  let current: Experiment | undefined
  return {
    set(scene: Experiment) {
      current?.world.clear()
      current = scene
    },
    resize(width: number, height: number, dpr: number) {
      canvas.width = Math.round(width * dpr)
      canvas.height = Math.round(height * dpr)
    },
    render() {
      if (!current) {
        return
      }
      ctx.setTransform(canvas.width / 320, 0, 0, canvas.height / 320, 0, 0)
      ctx.fillStyle = ink
      ctx.fillRect(0, 0, 320, 320)
      ctx.fillStyle = '#35314f'
      for (let y = 16; y < 320; y += 24) {
        for (let x = 16; x < 320; x += 24) {
          ctx.fillRect(x, y, 1.5, 1.5)
        }
      }
      if (current.link) {
        drawLink(ctx, current)
      }
      if (current.trail) {
        const y = current.bodies[1]!.y
        ctx.fillStyle = '#423b62'
        ctx.fillRect(16, y - 1, 288, 2)
        for (const x of current.trail) {
          disc(ctx, x, y, 4, '#7b77a4')
        }
      }
      for (let i = 0; i < current.bodies.length; i++) {
        const b = current.bodies[i]!
        drawBody(ctx, b, i, current.highlight === b)
      }
    },
    dispose() {
      current?.world.clear()
      current = undefined
    },
  }
}
