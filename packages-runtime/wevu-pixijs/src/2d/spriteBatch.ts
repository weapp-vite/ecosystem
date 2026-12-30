import type { CanvasTarget, ImageScaleMode } from '../canvas'
import type { Image2D } from './index'
import type { InstanceLayout, QuadBuffer, QuadLayout } from './quadBuffer'
import type { SpriteFrame2D } from './spriteFrame'
import { activeContexts, watchCanvasContext } from '../3d/contextRecovery'
import { createElapsedTimeReader } from '../animationClock'
import { resizeCanvas } from '../canvas'
import { sourceImageHeight, sourceImageWidth } from '../imageSize'
import { createQuadBuffer } from './quadBuffer'
import { fitsSpriteTrim, isSpriteResolution, spriteFrameAnchor, spriteFrameHeight, spriteFrameWidth } from './spriteFrame'

/** 批绘精灵使用画布逻辑坐标，绕锚点旋转。归还后不再持有或修改该对象。 */
export interface BatchSprite2D {
  x: number
  y: number
  rotation: number
  scaleX: number
  scaleY: number
  alpha: number
  visible: boolean
  width?: number | undefined
  height?: number | undefined
  anchorX?: number | undefined
  anchorY?: number | undefined
  frame?: SpriteFrame2D | undefined
}

export interface SpriteBatchOptions {
  /** 单批上限 1 至 16384，默认 256。 */
  capacity?: number
  scaleMode?: ImageScaleMode
  /** 恢复上下文时请求按需页面重绘。 */
  onRestored?: () => void
  /** 可选诊断：返回顶点打包与 WebGL 调用的 CPU 毫秒数，不等待 GPU。 */
  onTiming?: (packMs: number, submitMs: number) => void
}

export interface SpriteBatch2D {
  readonly size: number
  readonly capacity: number
  /** 当前实际使用的绘制路径；上下文恢复后可能变化。 */
  readonly backend: 'indexed' | 'instanced'
  /** 按添加顺序绘制，省略帧时使用整张图片。 */
  add: (frame?: SpriteFrame2D) => BatchSprite2D
  /** 归还精灵，保持其他精灵的相对绘制顺序。 */
  release: (sprite: BatchSprite2D) => boolean
  /** 归还所有精灵，保留图集和缓冲。 */
  clear: () => void
  /** 仅当图页像素发生变化时调用；更新前后图页尺寸必须相同。 */
  updateTexture: () => void
  resize: (width: number, height: number, pixelRatio?: number) => void
  render: () => void
  dispose: () => void
}

export function region(frame: SpriteFrame2D, imageWidth: number, imageHeight: number, inset: number) {
  const { x, y, width, height, trim, resolution = 1 } = frame
  const w = spriteFrameWidth(frame)
  const h = spriteFrameHeight(frame)
  if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y) || !Number.isSafeInteger(width) || !Number.isSafeInteger(height)
    || x < 0 || y < 0 || width <= 0 || height <= 0 || x + width > imageWidth || y + height > imageHeight
    || !isSpriteResolution(resolution) || (trim && !fitsSpriteTrim(w, h, trim))) {
    throw new RangeError('Invalid sprite batch frame')
  }
  const originalWidth = trim?.originalWidth ?? w
  const originalHeight = trim?.originalHeight ?? h
  const anchor = spriteFrameAnchor(frame)
  return {
    frame,
    width: originalWidth / resolution,
    height: originalHeight / resolution,
    anchorX: anchor?.x ?? 0,
    anchorY: anchor?.y ?? 0,
    left: (trim?.offsetX ?? 0) / originalWidth,
    top: (trim?.offsetY ?? 0) / originalHeight,
    spanX: w / originalWidth,
    spanY: h / originalHeight,
    u0: (x + inset) / imageWidth,
    u1: (x + width - inset) / imageWidth,
    v0: (y + inset) / imageHeight,
    v1: (y + height - inset) / imageHeight,
    rotated: frame.rotated === true,
  }
}

export type SpriteRegion = ReturnType<typeof region>

export function writeQuad(out: Float32Array, offset: number, sprite: BatchSprite2D, rect: SpriteRegion, alpha: number) {
  const width = (sprite.width ?? rect.width) * sprite.scaleX
  const height = (sprite.height ?? rect.height) * sprite.scaleY
  const dx = (rect.left - (sprite.anchorX ?? rect.anchorX)) * width
  const dy = (rect.top - (sprite.anchorY ?? rect.anchorY)) * height
  const cos = sprite.rotation === 0 ? 1 : Math.cos(sprite.rotation)
  const sin = sprite.rotation === 0 ? 0 : Math.sin(sprite.rotation)
  const x = sprite.x + cos * dx - sin * dy
  const y = sprite.y + sin * dx + cos * dy
  const w = rect.spanX * width
  const h = rect.spanY * height
  for (let i = 0; i < 4; i++) {
    const right = i === 1 || i === 2
    const bottom = i >= 2
    out[offset++] = x + (right ? cos * w : 0) - (bottom ? sin * h : 0)
    out[offset++] = y + (right ? sin * w : 0) + (bottom ? cos * h : 0)
    out[offset++] = (rect.rotated ? !bottom : right) ? rect.u1 : rect.u0
    out[offset++] = (rect.rotated ? right : bottom) ? rect.v1 : rect.v0
    out[offset++] = alpha
  }
}

export function batchCapacity({ capacity = 256 }: SpriteBatchOptions) {
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 16384) {
    throw new RangeError('Sprite batch capacity must be an integer between 1 and 16384')
  }
  return capacity
}

type BufferFactory<L extends QuadLayout> = (gl: WebGLRenderingContext, image: Image2D, capacity: number, mode: ImageScaleMode) => QuadBuffer<L>

export function createBatchSurface<L extends QuadLayout>(
  canvas: CanvasTarget,
  image: Image2D,
  capacity: number,
  { scaleMode = 'linear', onRestored, onTiming }: SpriteBatchOptions,
  createBuffer: BufferFactory<L>,
) {
  const now = onTiming && createElapsedTimeReader()
  const iw = sourceImageWidth(image)
  const ih = sourceImageHeight(image)
  const whole = region({ x: 0, y: 0, width: iw, height: ih }, iw, ih, 0)
  const regions = new WeakMap<SpriteFrame2D, typeof whole>()
  function resolve(frame?: SpriteFrame2D) {
    if (!frame) {
      return whole
    }
    let rect = regions.get(frame)
    if (!rect) {
      rect = region(frame, iw, ih, scaleMode === 'nearest' ? 0 : 0.5)
      regions.set(frame, rect)
    }
    return rect
  }

  const context = canvas.getContext('webgl') as WebGLRenderingContext | null
  if (!context || activeContexts.has(context)) {
    throw new Error('Sprite batch requires an available WebGL 1 context')
  }
  // 持有已销毁的批次不应连带保留宿主画布、图页、监听器及业务回调。
  let live: {
    canvas: CanvasTarget
    image: Image2D
    gl: WebGLRenderingContext
    onRestored: SpriteBatchOptions['onRestored']
    onTiming: SpriteBatchOptions['onTiming']
    detach?: () => void
  } | undefined = { canvas, image, gl: context, onRestored, onTiming }
  let width = canvas.width
  let height = canvas.height
  let lost = false
  let gpu: QuadBuffer<L> | undefined
  function check() {
    if (!live) {
      throw new Error('Sprite batch has been disposed')
    }
    return live
  }
  function dispose() {
    if (!live) {
      return
    }
    const owner = live
    const buffer = gpu
    live = undefined
    gpu = undefined
    try {
      owner.detach?.()
    }
    finally {
      activeContexts.delete(owner.gl)
      buffer?.dispose()
    }
  }
  activeContexts.add(context)
  try {
    gpu = createBuffer(context, image, capacity, scaleMode)
    live.detach = watchCanvasContext(canvas, () => {
      lost = true
      gpu = undefined
    }, () => {
      lost = false
      const notify = live?.onRestored
      notify?.()
    })
  }
  catch (error) {
    dispose()
    throw error
  }

  function currentBuffer(owner: NonNullable<typeof live>) {
    const { gl, image, detach } = owner
    if (lost || (!detach && gl.isContextLost?.())) {
      gpu = undefined
      return
    }
    if (gpu && (detach || gpu.isValid())) {
      return gpu
    }
    if (sourceImageWidth(image) !== iw || sourceImageHeight(image) !== ih) {
      throw new RangeError('Sprite batch texture dimensions changed')
    }
    gpu = createBuffer(gl, image, capacity, scaleMode)
    return gpu
  }

  return {
    check,
    resolve,
    get backend(): SpriteBatch2D['backend'] { return gpu?.layout ? 'instanced' : 'indexed' },
    resize(w: number, h: number, pixelRatio?: number) {
      resizeCanvas(check().canvas, w, h, pixelRatio)
      width = w
      height = h
    },
    updateTexture() {
      const previous = gpu
      if (currentBuffer(check()) === previous) {
        previous?.updateTexture()
      }
    },
    render(pack: (buffer: QuadBuffer<L>) => number) {
      const owner = check()
      const buffer = currentBuffer(owner)
      if (!width || !height || !buffer) {
        return
      }
      const start = now ? now() : 0
      const count = pack(buffer)
      const packed = now ? now() : 0
      buffer.draw(count, width, height)
      const report = owner.onTiming
      if (report && now) {
        report(packed - start, now() - packed)
      }
    },
    dispose,
  }
}

export function createBatch(canvas: CanvasTarget, image: Image2D, options: SpriteBatchOptions, createBuffer: BufferFactory<InstanceLayout>): SpriteBatch2D {
  const capacity = batchCapacity(options)
  const surface = createBatchSurface(canvas, image, capacity, options, createBuffer)
  const { resolve, check } = surface
  const pool: BatchSprite2D[] = []
  let size = 0
  function pack(buffer: QuadBuffer<InstanceLayout>) {
    let count = 0
    for (let i = 0; i < size; i++) {
      const sprite = pool[i]!
      if (sprite.visible && sprite.alpha > 0 && sprite.scaleX && sprite.scaleY && (sprite.width ?? 1) > 0 && (sprite.height ?? 1) > 0) {
        if (buffer.layout) {
          const cached = buffer.layout.slots[count]
          const rect = cached && cached.frame === sprite.frame ? cached : resolve(sprite.frame)
          buffer.layout.write(count, sprite, rect)
        }
        else {
          writeQuad(buffer.vertices!, count * 20, sprite, resolve(sprite.frame), Math.min(1, sprite.alpha))
        }
        count++
      }
    }
    return count
  }
  return {
    capacity,
    get size() { return size },
    get backend() { return surface.backend },
    add(frame) {
      check()
      if (size === capacity) {
        throw new RangeError('Sprite batch is full')
      }
      resolve(frame)
      const sprite = pool[size] ??= { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, alpha: 1, visible: true }
      size++
      sprite.x = sprite.y = sprite.rotation = 0
      sprite.scaleX = sprite.scaleY = sprite.alpha = 1
      sprite.visible = true
      sprite.anchorX = sprite.anchorY = sprite.width = sprite.height = undefined
      sprite.frame = frame
      return sprite
    },
    release(sprite) {
      const index = pool.indexOf(sprite)
      if (index < 0 || index >= size) {
        return false
      }
      pool.copyWithin(index, index + 1, size)
      sprite.frame = undefined
      pool[--size] = sprite
      return true
    },
    clear() {
      while (size) {
        pool[--size]!.frame = undefined
      }
    },
    resize: surface.resize,
    updateTexture: surface.updateTexture,
    render: () => surface.render(pack),
    dispose() {
      size = pool.length = 0
      surface.dispose()
    },
  }
}

/** 独占 WebGL 1 画布，同一张图页的可见精灵合并为一次绘制，不改变透明叠放顺序。 */
export function createSpriteBatch2D(canvas: CanvasTarget, image: Image2D, options: SpriteBatchOptions = {}): SpriteBatch2D {
  return createBatch(canvas, image, options, createQuadBuffer)
}
