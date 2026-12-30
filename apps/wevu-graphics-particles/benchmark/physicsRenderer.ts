import type { PhysicsBody2D } from '@wevu/pixijs/2d'
import { createWeappOffscreenCanvas } from '@wevu/pixijs'
import { createParticleBatch2D, createRenderer2D } from '@wevu/pixijs/2d'

const colors = ['#b195ff', '#59dec4', '#ffbd74', '#f484ad']

// 两种后端按同一添加顺序绘制，偶数槽为圆，奇数槽为方块。
export function physicsSheet() {
  const sheet = createWeappOffscreenCanvas({ width: 128, height: 32 })
  if (!sheet) {
    throw new Error('无法创建离屏图集')
  }
  const ctx = sheet.getContext('2d') as CanvasRenderingContext2D
  const frames = colors.map((color, i) => {
    const x = i * 32 + 2
    ctx.fillStyle = color
    if (i % 2) {
      ctx.fillRect(x, 2, 28, 28)
    }
    else {
      ctx.beginPath()
      ctx.arc(x + 14, 16, 14, 0, Math.PI * 2)
      ctx.fill()
    }
    return { x, y: 2, width: 28, height: 28 }
  })
  return { sheet, frames }
}

export function canvasPhysics(canvas: WechatMiniprogram.Canvas, bodies: PhysicsBody2D[], size: number) {
  const renderer = createRenderer2D(canvas)
  renderer.resize(320, 320, 1.5)
  const half = size / 2
  const sprites = bodies.map((body, i) => renderer.stage.rect({
    width: size,
    height: size,
    cornerRadius: body.shape === 'circle' ? half : 0,
    color: colors[i % colors.length]!,
    pickable: false,
  }))
  return {
    backend: 'Canvas2D',
    sync() {
      for (let i = 0; i < bodies.length; i++) {
        const sprite = sprites[i]!
        const body = bodies[i]!
        sprite.x = body.x - half
        sprite.y = body.y - half
      }
    },
    render: renderer.render,
    dispose: undefined,
  }
}

export function webglPhysics(canvas: WechatMiniprogram.Canvas, bodies: (PhysicsBody2D & { readonly angle?: number })[], size: number, atlas: ReturnType<typeof physicsSheet>) {
  const rotating = bodies[0]?.angle !== undefined
  let submitted = false
  const batch = createParticleBatch2D(canvas, atlas.sheet, {
    capacity: bodies.length,
    onTiming() {
      submitted = true
    },
  })
  try {
    batch.resize(320, 320, 1.5)
    const frameSize = { width: size, height: size, anchorX: 0.5, anchorY: 0.5 }
    for (let i = 0; i < bodies.length; i++) {
      const frame = (i % 4 < 2 ? 0 : 2) + (bodies[i]!.shape === 'box' ? 1 : 0)
      batch.setFrame(i, atlas.frames[frame]!, frameSize)
    }
    batch.count = bodies.length
  }
  catch (error) {
    batch.dispose()
    throw error
  }
  const { x, y, backend } = batch
  return {
    backend: `WebGL-${backend}`,
    sync() {
      const rotation = batch.rotation
      for (let i = 0; i < bodies.length; i++) {
        const body = bodies[i]!
        x[i] = body.x
        y[i] = body.y
        if (rotating) {
          rotation[i] = body.angle!
        }
      }
      if (rotating) {
        batch.commit()
      }
      else {
        batch.commitPositions()
      }
    },
    render() {
      submitted = false
      batch.render()
      if (!submitted || batch.backend !== backend) {
        throw new Error('WebGL 上下文或后端改变，样本作废')
      }
    },
    dispose: batch.dispose,
  }
}
