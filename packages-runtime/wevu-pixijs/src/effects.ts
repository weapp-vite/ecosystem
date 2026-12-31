import type { Filter2D } from './2d/effectFilters'
import type { EffectRegion2D, FilterOptions2D } from './2d/effectRegion'
import type { Pixels2D, Surface } from './2d/effectSurface'
import type { Image2D } from './2d/index'
import type { BatchSprite2D, SpriteRegion } from './2d/spriteBatch'
import type { SpriteFrame2D } from './2d/spriteFrame'
import type { CanvasTarget, ImageScaleMode } from './canvas'
import { createFilters } from './2d/effectFilters'
import { createDrawList } from './2d/effectProgram'
import { checkGL, createSurfaces } from './2d/effectSurface'
import { batchCapacity, region } from './2d/spriteBatch'
import { activeContexts, watchCanvasContext } from './3d/contextRecovery'
import { resizeCanvas } from './canvas'
import { sourceImageHeight, sourceImageWidth } from './imageSize'

export { createBlendFilter2D, createMaskFilter2D } from './2d/composite'
export type { BlendFilterOptions2D, BlendMode2D, CompositeOptions2D, MaskFilterOptions2D } from './2d/composite'
export { createShaderFilter2D } from './2d/customFilter'
export type { ShaderFilter2D, ShaderFilterOptions2D, Uniform2D } from './2d/customFilter'
export type { Filter2D } from './2d/effectFilters'
export { createAdaptiveFilterQuality2D } from './2d/effectQuality'
export type { FilterScale2D } from './2d/effectQuality'
export { createEffectRegion2D } from './2d/effectRegion'
export type { EffectRegion2D, FilterOptions2D } from './2d/effectRegion'
export type { Pixels2D } from './2d/effectSurface'
export { createGlyphAtlas2D } from './2d/glyphAtlas'
export type { GlyphAtlas2D, GlyphAtlasOptions2D, GlyphAtlasStats2D } from './2d/glyphAtlas'
export type { SceneEmit2D, SceneFeature2D } from './2d/sceneFeature'
export { createSdfText2D } from './2d/sdfText'
export type { SdfText2D, SdfTextOptions2D, SdfTextStyle2D } from './2d/sdfText'
export * from './2d/vector'
export { createWebGLRenderer2D } from './2d/webglScene'
export type { SceneImage2D, WebGLRenderer2D, WebGLRendererOptions2D, WebGLSceneStats2D } from './2d/webglScene'
export type { SdfGlyph2D } from './studio/tiles/sdf'

export interface Texture2D {
  readonly kind: 'image' | 'target'
  readonly width: number
  readonly height: number
}
export interface RenderTexture2D extends Texture2D {
  readonly kind: 'target'
}
export interface PipelineSprite2D extends BatchSprite2D {
  texture: Texture2D
}
export interface SpritePipelineOptions {
  /** 单次提交的精灵上限，超出时在原顺序上继续分批。 */
  capacity?: number
  /** 纹理槽上限 1–8，默认 8；同时受设备限制。 */
  maxTextures?: number
  scaleMode?: ImageScaleMode
  /** 没有 WebGL 帧缓冲附件时，允许用默认缓冲区同步读回。默认拒绝。 */
  allowReadback?: boolean
  /** 恢复后原图重新上传，所有离屏内容需要重画。 */
  onRestored?: () => void
}

interface Resource extends Surface {
  // 仅记小句柄和数值，不保留源图像、滤镜列表或可变区域的引用。
  filteredFrom?: Texture2D | undefined
  scale?: number
  areaX?: number | undefined
  areaY?: number | undefined
  areaWidth?: number | undefined
  areaHeight?: number | undefined
  whole: SpriteRegion
  frames?: WeakMap<SpriteFrame2D, SpriteRegion>
}

function resource(width: number, height: number): Resource {
  const whole = region({ x: 0, y: 0, width, height }, width, height, 0)
  return { width, height, whole, ready: false }
}

/** 独占同一 WebGL1 画布。逻辑原点为左上角，离屏目标以纹理像素为单位。 */
export function createSpritePipeline2D(canvas: CanvasTarget, options: SpritePipelineOptions = {}) {
  const capacity = batchCapacity(options)
  const requested = options.maxTextures ?? 8
  if (!Number.isInteger(requested) || requested < 1 || requested > 8) {
    throw new RangeError('Expected 1–8 texture slots')
  }
  const context = canvas.getContext('webgl') as WebGLRenderingContext | null
  if (!context || activeContexts.has(context)) {
    throw new Error('Sprite pipeline requires an available WebGL 1 context')
  }
  const gl = context
  const attributes = gl.getContextAttributes()
  if (attributes?.alpha && !attributes.premultipliedAlpha) {
    throw new Error('Sprite pipeline requires a premultiplied canvas')
  }
  const nearest = options.scaleMode === 'nearest'
  const resources = new Map<Texture2D, Resource>()
  let filterPixels = 0
  let width = canvas.width
  let height = canvas.height
  let disposed = false
  let lost = false
  let detach: (() => void) | undefined
  let renderer: ReturnType<typeof createDrawList> | undefined
  let surfaces: ReturnType<typeof createSurfaces>
  let filters: ReturnType<typeof createFilters> | undefined

  function invalidate() {
    renderer = filters = undefined
    for (const r of resources.values()) {
      r.texture = r.framebuffer = undefined
      r.ready = false
    }
  }
  function current() {
    if (disposed || lost || (!detach && gl.isContextLost?.())) {
      throw new Error('Sprite pipeline unavailable')
    }
    if (renderer && !detach && !gl.isProgram(renderer.program)) {
      invalidate()
    }
    if (!renderer) {
      surfaces = createSurfaces(gl, nearest, !!options.allowReadback)
      gl.disable(gl.SCISSOR_TEST)
      gl.disable(gl.STENCIL_TEST)
      gl.disable(gl.DEPTH_TEST)
      gl.disable(gl.CULL_FACE)
      gl.colorMask(true, true, true, true)
      gl.blendEquation(gl.FUNC_ADD)
      gl.clearColor(0, 0, 0, 0)
      renderer = createDrawList(gl, capacity, requested)
      checkGL(gl, 'pipeline setup')
    }
    return renderer
  }
  function dispose() {
    if (!disposed) {
      disposed = true
      activeContexts.delete(gl)
      detach?.()
      if (renderer) {
        gl.useProgram(null)
        gl.disableVertexAttribArray(0)
        gl.disableVertexAttribArray(1)
        resources.forEach(surfaces.release)
        surfaces.dispose()
        filters?.dispose()
        renderer.dispose()
      }
      resources.clear()
      renderer = filters = undefined
    }
  }
  activeContexts.add(gl)
  try {
    current()
    detach = watchCanvasContext(canvas, () => {
      lost = true
      invalidate()
    }, () => {
      lost = false
      options.onRestored?.()
    })
  }
  catch (error) {
    dispose()
    throw error
  }

  function get(texture: Texture2D) {
    const r = resources.get(texture)
    if (!r) {
      throw new Error('Foreign or released texture')
    }
    return r
  }
  function input(texture: Texture2D) {
    const r = get(texture)
    if (!r.ready) {
      if (!r.source) {
        throw new Error('RenderTexture has no content; render into it first')
      }
      surfaces.allocate(r)
    }
    return r
  }
  function output(target?: RenderTexture2D) {
    if (!target) {
      return
    }
    const r = get(target)
    if (r.source) {
      throw new Error('Expected a RenderTexture target')
    }
    return r
  }
  function resolve(r: Resource, frame?: SpriteFrame2D) {
    if (!frame) {
      return r.whole
    }
    const frames = r.frames ??= new WeakMap<SpriteFrame2D, SpriteRegion>()
    let rect = frames.get(frame)
    if (!rect) {
      rect = region(frame, r.width, r.height, nearest ? 0 : 0.5)
      frames.set(frame, rect)
    }
    return rect
  }
  function restore() {
    const backup = surfaces.end()
    if (backup) {
      filters ??= createFilters(gl, surfaces)
      filters.restore(backup)
    }
  }
  return {
    /** 最近一次 apply 所有遍的裁剪矩形像素和，不等同 GPU 实测时间。 */
    get filterPixels() { return filterPixels },
    get maxTextures() { return current().slots },
    get offscreenBackend() {
      current()
      return surfaces.backend
    },
    resize(w: number, h: number, pixelRatio?: number) {
      current()
      resizeCanvas(canvas, w, h, pixelRatio)
      width = w
      height = h
    },
    createTexture(image: Image2D | Pixels2D): Texture2D {
      current()
      const r = resource(sourceImageWidth(image), sourceImageHeight(image))
      r.source = image
      surfaces.allocate(r)
      const texture: Texture2D = { kind: 'image', width: r.width, height: r.height }
      resources.set(texture, r)
      return texture
    },
    updateTexture(texture: Texture2D, dirty?: EffectRegion2D) {
      current()
      const r = get(texture)
      if (!r.source || sourceImageWidth(r.source) !== r.width || sourceImageHeight(r.source) !== r.height) {
        throw new RangeError('Expected an image with unchanged dimensions')
      }
      if (r.texture && dirty && 'pixels' in r.source && typeof gl.texSubImage2D === 'function') {
        dirty.upload(gl, r.texture, r.width, r.height, r.source.pixels)
        checkGL(gl, 'texture region')
      }
      else if (r.texture) {
        surfaces.upload(r)
      }
      else {
        surfaces.allocate(r)
      }
    },
    createRenderTexture(w: number, h: number): RenderTexture2D {
      current()
      const r = resource(w, h)
      surfaces.allocate(r)
      const target: RenderTexture2D = { kind: 'target', width: w, height: h }
      resources.set(target, r)
      return target
    },
    /** 新分配成功后再释放旧附件。尺寸改变会清空内容。 */
    resizeRenderTexture(target: RenderTexture2D, w: number, h: number) {
      current()
      const old = output(target)!
      if (old.width !== w || old.height !== h) {
        const next = resource(w, h)
        surfaces.allocate(next)
        resources.set(target, next)
        Object.assign(target, { width: w, height: h })
        surfaces.release(old)
      }
    },
    release(texture: Texture2D) {
      const r = resources.get(texture)
      if (!r) {
        return false
      }
      resources.delete(texture)
      if (renderer) {
        surfaces.release(r)
      }
      return true
    },
    sprite(texture: Texture2D, frame?: SpriteFrame2D): PipelineSprite2D {
      resolve(get(texture), frame)
      return { texture, frame, x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, alpha: 1, visible: true }
    },
    /** 传入完整列表。脏区只重绘已初始化 FBO 的局部，首次或无附件时整帧绘制。 */
    render(sprites: readonly PipelineSprite2D[], target?: RenderTexture2D, dirty?: EffectRegion2D) {
      const batch = current()
      if (target && sprites.some(sprite => sprite.texture === target)) {
        throw new Error('RenderTexture feedback loop')
      }
      const dest = output(target)
      const clip = dirty && dest?.ready && surfaces.backend === 'framebuffer' ? dirty.bounds(dest.width, dest.height) : undefined
      if (clip?.empty) {
        return 0
      }
      surfaces.begin(dest)
      try {
        surfaces.bind(dest)
        if (dest) {
          dest.filteredFrom = undefined
        }
        if (clip) {
          surfaces.clip(dest, clip, dest!.width, dest!.height)
        }
        batch.begin(dest?.width ?? width, dest?.height ?? height, !!dest)
        for (const sprite of sprites) {
          if (!sprite.visible || !(sprite.alpha > 0) || !sprite.scaleX || !sprite.scaleY || (sprite.width ?? 1) <= 0 || (sprite.height ?? 1) <= 0) {
            continue
          }
          const r = input(sprite.texture)
          const rect = resolve(r, sprite.frame)
          if (clip?.outside(sprite, rect)) {
            continue
          }
          batch.push(sprite, rect, r.texture!)
        }
        const calls = batch.end()
        surfaces.finish(dest)
        return calls
      }
      finally {
        restore()
      }
    },
    /** 按顺序执行滤镜，最后一遍缩放到目标；空数组表示复制。 */
    apply(texture: Texture2D, effects: readonly Filter2D[], target?: RenderTexture2D, options?: FilterOptions2D) {
      current()
      if (texture === target || (target && effects.some(f => 'texture' in f && f.texture === target))) {
        throw new Error('RenderTexture feedback loop')
      }
      const src = input(texture)
      const dest = output(target)
      filters ??= createFilters(gl, surfaces)
      const scale = options?.scale ?? 1
      const area = options?.area?.rect
      // 同一对象的 rect 也可能在两帧间被修改。换档、移动选区或切换来源须重建外围像素。
      const dirty = options?.dirty && dest?.ready && surfaces.backend === 'framebuffer'
        && dest.filteredFrom === texture && dest.scale === scale
        && dest.areaX === area?.x && dest.areaY === area?.y
        && dest.areaWidth === area?.width && dest.areaHeight === area?.height
        ? options.dirty
        : undefined
      if (dest) {
        dest.filteredFrom = undefined
      }
      surfaces.begin(dest)
      try {
        let passes = filters.apply(src, effects, dest, input, options, dirty)
        // 首次分配低分辨率中间纹理时才发现附件不完整，默认缓冲没有目标的上一帧。
        if (dirty && surfaces.backend !== 'framebuffer') {
          passes += filters.apply(src, effects, dest, input, options)
        }
        if (dest) {
          dest.filteredFrom = texture
          dest.scale = scale
          dest.areaX = area?.x
          dest.areaY = area?.y
          dest.areaWidth = area?.width
          dest.areaHeight = area?.height
        }
        filterPixels = surfaces.pixels
        return passes
      }
      finally {
        restore()
      }
    },
    dispose,
  }
}

export type SpritePipeline2D = ReturnType<typeof createSpritePipeline2D>
