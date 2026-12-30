import type { FilterScale2D } from './effectQuality'
import type { ClipRect2D } from './index'
import type { BatchSprite2D, SpriteRegion } from './spriteBatch'

/** 区域和变化范围以输入纹理左上角为原点。未指定的部分按整张纹理处理。 */
export interface FilterOptions2D {
  scale?: FilterScale2D
  /** 仅在这个区域输出滤镜结果，外围保留输入图像。 */
  area?: EffectRegion2D
  /** 输入变化的像素范围。仅对同一输出纹理有效。自定义滤镜按 padding 扩边；更换滤镜、uniform 或遮罩时应全量重绘。 */
  dirty?: EffectRegion2D
}
/** 复用半开区间，向外取整，先截取再扩边，避免空矩形污染相邻像素。 */
export class Bounds {
  x: number
  y: number
  right: number
  bottom: number

  constructor() {
    this.x = this.y = this.right = this.bottom = 0
  }

  set(w: number, h: number, rect: ClipRect2D) {
    const { x = 0, y = 0, width, height } = rect
    if (!Number.isFinite(x + y + width + height) || width < 0 || height < 0) {
      throw new RangeError('Invalid effect region')
    }
    this.x = Math.max(0, Math.floor(x))
    this.y = Math.max(0, Math.floor(y))
    this.right = width ? Math.min(w, Math.ceil(x + width)) : this.x
    this.bottom = height ? Math.min(h, Math.ceil(y + height)) : this.y
    return this
  }

  get empty() {
    return this.right <= this.x || this.bottom <= this.y
  }

  expand(src: Bounds, pad: number, w: number, h: number) {
    this.x = Math.max(0, src.x - pad)
    this.y = Math.max(0, src.y - pad)
    this.right = Math.min(w, src.right + pad)
    this.bottom = Math.min(h, src.bottom + pad)
    return this
  }

  intersect(src: Bounds) {
    this.x = Math.max(this.x, src.x)
    this.y = Math.max(this.y, src.y)
    this.right = Math.min(this.right, src.right)
    this.bottom = Math.min(this.bottom, src.bottom)
  }

  outside(sprite: BatchSprite2D, rect: SpriteRegion) {
    // 绕任意锚点旋转后的保守包围圆，宁可多画，不能漏掉透明叠层。
    const ax = sprite.anchorX ?? rect.anchorX
    const ay = sprite.anchorY ?? rect.anchorY
    const a = (0.5 + Math.abs(ax - 0.5)) * (sprite.width ?? rect.width) * sprite.scaleX
    const b = (0.5 + Math.abs(ay - 0.5)) * (sprite.height ?? rect.height) * sprite.scaleY
    const dx = Math.max(0, this.x - sprite.x, sprite.x - this.right)
    const dy = Math.max(0, this.y - sprite.y, sprite.y - this.bottom)
    return dx * dx + dy * dy > a * a + b * b
  }

  scissor(gl: WebGLRenderingContext, offscreen: boolean, w: number, h: number, sourceWidth: number, sourceHeight: number) {
    const x = Math.floor(this.x * w / sourceWidth)
    const y = Math.floor(this.y * h / sourceHeight)
    const right = Math.ceil(this.right * w / sourceWidth)
    const bottom = Math.ceil(this.bottom * h / sourceHeight)
    gl.scissor(x, offscreen ? y : h - bottom, right - x, bottom - y)
    return (right - x) * (bottom - y)
  }
}

/** 保留传入的矩形引用；跨帧可直接修改坐标。暂存区仅在首次局部更新像素时分配。 */
export function createEffectRegion2D(rect: ClipRect2D) {
  const bounds = new Bounds()
  const changed = new Bounds()
  const work = new Bounds()
  let patch: Uint8Array | undefined
  return {
    rect,
    bounds(width: number, height: number) {
      return bounds.set(width, height, rect)
    },
    changed(width: number, height: number, pad: number) {
      changed.set(width, height, rect)
      return changed.empty ? changed : changed.expand(changed, pad, width, height)
    },
    work(output: Bounds, pad: number, width: number, height: number) {
      return work.expand(output, pad, width, height)
    },
    // WebGL1 没有 UNPACK_ROW_LENGTH。整行直接取视图，窄矩形只打包其覆盖字节。
    upload(gl: WebGLRenderingContext, texture: WebGLTexture, width: number, height: number, pixels: Uint8Array) {
      bounds.set(width, height, rect)
      if (bounds.empty) {
        return
      }
      if (pixels.length !== width * height * 4) {
        throw new RangeError('Expected tightly packed RGBA pixels')
      }
      const w = bounds.right - bounds.x
      const h = bounds.bottom - bounds.y
      const n = w * h * 4
      const row = width * 4
      const base = bounds.y * row + bounds.x * 4
      let data: Uint8Array
      if (w === width || h === 1) {
        data = pixels.subarray(base, base + n)
      }
      else {
        if (!patch || patch.length < n) {
          patch = new Uint8Array(n)
        }
        for (let y = 0; y < h; y++) {
          const i = base + y * row
          patch.set(pixels.subarray(i, i + 4 * w), y * 4 * w)
        }
        data = patch.length === n ? patch : patch.subarray(0, n)
      }
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, texture)
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
      try {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, bounds.x, bounds.y, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data)
      }
      finally {
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
      }
    },
  }
}

export type EffectRegion2D = ReturnType<typeof createEffectRegion2D>
