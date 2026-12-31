import type { CanvasTarget } from '../canvas'
import type { SpritePipelineOptions, Texture2D } from '../effects'
import type { Filter2D } from './effectFilters'
import type { FilterScale2D } from './effectQuality'
import type { FilterOptions2D } from './effectRegion'
import type { Surface } from './effectSurface'
import type { Image2D, Node2D, Renderer2D } from './index'
import type { SceneFeature2D } from './sceneFeature'
import type { World2D } from './sceneGeometry'
import type { SceneQuad } from './sceneQueue'
import type { SpriteRegion } from './spriteBatch'
import { activeContexts, watchCanvasContext } from '../3d/contextRecovery'
import { resizeCanvas } from '../canvas'
import { sourceImageHeight, sourceImageWidth } from '../imageSize'
import { createFilters } from './effectFilters'
import { checkGL, createSurfaces, TextureBudgetError } from './effectSurface'
import { Container2D, drawCanvasNode2D, Rect2D, Sprite2D } from './index'
import { displayOrder, watchOrder } from './order'
import { SceneContent } from './sceneContent'
import { RepackScene } from './sceneFeature'
import { Clip, composeWorld, projectPolygon, projectQuad } from './sceneGeometry'
import { createSceneQueue } from './sceneQueue'
import { batchCapacity, region } from './spriteBatch'
import { shapeClip, spritePaint } from './spritePaint'

export interface WebGLRendererOptions2D extends SpritePipelineOptions {
  /** 借用已有树；销毁渲染器不会移除节点。 */
  stage?: Container2D
  /** 按顺序选用第一个能处理节点的几何生成器，释放与重建由本场景管理。 */
  features?: readonly SceneFeature2D[]
  /** 源图、离屏层和滤镜中间目标的 RGBA8 总预算，单位字节。 */
  maxTextureBytes?: number
  /** 所有离屏 2D 层合计的物理像素上限，默认 4 Mi 像素。设为零禁止离屏层。 */
  maxRasterPixels?: number
  /** 文字、路径、九宫格或自定义绘制需要独立的离屏 2D 画布。每次调用须返回新画布。 */
  createCanvas?: (width: number, height: number) => CanvasTarget
}

/** 可选的动态纹理源。像素被原位更新后递增版本，下次使用时只上传一次。 */
export interface SceneImage2D extends Image2D {
  readonly version?: number
}

export interface WebGLSceneStats2D {
  visited: number
  cached: number
  culled: number
  draws: number
  quads: number
  uploadedBytes: number
  bufferBytes: number
  textures: number
  textureBytes: number
  peakTextureBytes: number
  /** 当前生效的纹理字节上限；Infinity 表示不限制。 */
  maxTextureBytes: number
  /** 本帧模糊、辉光的实际采样比例。 */
  filterScale: FilterScale2D
  uploads: number
  rebuilt: number
  rasterized: number
  rasterPixels: number
  passes: number
}

export interface WebGLRenderer2D extends Renderer2D {
  /** 同一个统计对象原地更新。uploadedBytes 只计顶点写入，不含贴图和索引。 */
  readonly stats: Readonly<WebGLSceneStats2D>
  render: (filters?: readonly Filter2D[], options?: FilterOptions2D) => void
  /** 缓存显示顺序与几何；子节点的可观察属性变化自动使相关内容失效。 */
  cache: (container: Container2D, enabled?: boolean) => void
  /** 使静态子树失效。可同时通知一张原位修改的源图需要更新。 */
  invalidate: (image?: Image2D) => void
  /** 原生路径或自定义绘制内部发生不可观测变动时，仅重建指定节点。 */
  markDirty: (node: Node2D) => void
  /** 在内存告警时释放 GPU 资源与派生数据，下一帧保留原树重新绘制。 */
  trim: () => void
  /** 帧间调整纹理预算。优先释放临时附件；下一帧仍放不下时降低模糊和辉光采样率。 */
  setTextureBudget: (bytes: number) => void
  /** 帧间释放闲置图集和滤镜附件，不销毁场景几何、活跃源图和着色器。 */
  memoryPressure: () => void
  /** 为 mask 提供源图引用，仅当前渲染器可用，闲置 GPU 存储在下一次渲染时回收。 */
  texture: (image: SceneImage2D) => Texture2D
  dispose: () => void
}

const identity: World2D = { a: 1, b: 0, c: 0, d: 1, x: 0, y: 0, alpha: 1, blend: 'source-over', clip: undefined }

interface Part extends SceneQuad {
  image: Image2D
  local: number[]
}

function visible(n: Node2D) {
  return n.visible && n.alpha > 0 && !!n.scaleX && !!n.scaleY
}

class Entry implements World2D, SceneQuad {
  content: SceneContent | undefined
  hidden = false
  parts: Part[] | undefined
  a = 1
  b = 0
  c = 0
  d = 1
  x = 0
  y = 0
  alpha = 1
  blend: GlobalCompositeOperation = 'source-over'
  clip: Clip | undefined
  box: Clip | undefined
  source: Page | undefined
  vertices: number[] = []
  dirty = true
  frame = -1
  start = -1
  slot = -1
  revision = -1
  end = 0
  rasterPixels = 0
  image: Image2D | undefined
  rect: SpriteRegion | undefined
  raster: CanvasTarget | undefined
  width = 0
  height = 0
  ax = 0
  ay = 0
  private parent: World2D | undefined
  private tx = 0
  private ty = 0
  private sx = 1
  private sy = 1
  private px: number | undefined
  private py: number | undefined
  private rotation = 0
  private opacity = 1
  private mode: GlobalCompositeOperation | undefined

  constructor(readonly node: Node2D) {}

  same() {
    const n = this.node
    return this.tx === n.x && this.ty === n.y && this.sx === n.scaleX && this.sy === n.scaleY
      && this.px === n.pivotX && this.py === n.pivotY && this.rotation === n.rotation && this.opacity === n.alpha && this.mode === n.blendMode
  }

  update(parent: World2D, changed: boolean) {
    const n = this.node
    if (!changed && this.parent === parent && this.same()) {
      return false
    }
    this.parent = parent
    this.tx = n.x
    this.ty = n.y
    this.sx = n.scaleX
    this.sy = n.scaleY
    this.px = n.pivotX
    this.py = n.pivotY
    this.rotation = n.rotation
    this.opacity = n.alpha
    this.mode = n.blendMode
    composeWorld(n, this, parent)
    return true
  }
}

interface Page extends Surface {
  frame: number
  version?: number | undefined
  source: SceneImage2D
  whole: SpriteRegion
}

function rgba(color: string) {
  if (!/^#(?:[a-f\d]{3,4}|[a-f\d]{6}|[a-f\d]{8})$/i.test(color)) {
    return
  }
  const bytes = new Uint8Array([255, 255, 255, 255])
  const step = color.length < 6 ? 1 : 2
  for (let i = 1; i < color.length; i += step) {
    bytes[(i - 1) / step] = Number.parseInt(color.slice(i, i + step), 16) * (step === 1 ? 17 : 1)
  }
  return { pixels: bytes, width: 1, height: 1 }
}

function textureBudget(bytes: number) {
  if (bytes !== Infinity && (!Number.isSafeInteger(bytes) || bytes < 0)) {
    throw new RangeError('Invalid texture budget')
  }
  return bytes
}

/** 独占 WebGL 1；复用 2D 舞台与拾取，透明图元按原顺序批绘。 */
export function createWebGLRenderer2D(canvas: CanvasTarget, options: WebGLRendererOptions2D = {}): WebGLRenderer2D {
  const capacity = batchCapacity(options)
  const textures = options.maxTextures ?? 8
  const rasterLimit = options.maxRasterPixels ?? 4 * 1024 * 1024
  if (!Number.isSafeInteger(rasterLimit) || rasterLimit < 0) {
    throw new RangeError('Invalid raster pixel budget')
  }
  if (!Number.isInteger(textures) || textures < 1 || textures > 8) {
    throw new RangeError('Expected 1–8 texture slots')
  }
  const context = canvas.getContext('webgl') as WebGLRenderingContext | null
  if (!context || activeContexts.has(context)) {
    throw new Error('A free WebGL context is required')
  }
  const gl = context
  const attrs = gl.getContextAttributes()
  if (attrs?.alpha && !attrs.premultipliedAlpha) {
    throw new Error('WebGL scene requires a premultiplied canvas')
  }
  const features = options.features ?? []
  const maxTextureBytes = textureBudget(options.maxTextureBytes ?? Infinity)
  const pending = new WeakSet<Node2D>()
  const nearest = options.scaleMode === 'nearest'
  const stage = options.stage ?? new Container2D()
  const stats: WebGLSceneStats2D = { visited: 0, cached: 0, culled: 0, draws: 0, quads: 0, uploadedBytes: 0, bufferBytes: 0, textures: 0, textureBytes: 0, peakTextureBytes: 0, maxTextureBytes, filterScale: 1, uploads: 0, rebuilt: 0, rasterized: 0, rasterPixels: 0, passes: 0 }
  const list: Entry[] = []
  const staticGroups = new WeakSet<Container2D>()
  const pages = new Map<Image2D, Page>()
  const handles = new WeakMap<Texture2D, Image2D>()
  const colors = new Map<string, Image2D>()
  const scratch: number[] = []
  let width = canvas.width
  let height = canvas.height
  let refresh = true
  let refreshContent = true
  let next = 0
  let frame = 0
  let activeBytes = 0
  let disposed = false
  let lost = false
  let detach: (() => void) | undefined
  let input: Surface | undefined
  let passes: ReturnType<typeof createFilters> | undefined
  let queue: ReturnType<typeof createSceneQueue> | undefined
  let surfaces: ReturnType<typeof createSurfaces>

  function reset() {
    queue = passes = input = undefined
    pages.clear()
    colors.clear()
    list.length = 0
    stats.textureBytes = stats.textures = stats.bufferBytes = 0
    refreshContent = refresh = true
  }
  function trim() {
    if (queue) {
      gl.useProgram(null)
      gl.disableVertexAttribArray(0)
      gl.disableVertexAttribArray(1)
      pages.forEach(surfaces.release)
      if (input) {
        surfaces.release(input)
      }
      passes?.dispose()
      surfaces.dispose()
      queue.dispose()
    }
    reset()
    if (!disposed) {
      for (const feature of features) {
        feature.reset?.()
      }
    }
  }
  function dispose() {
    if (disposed) {
      return
    }
    disposed = true
    activeContexts.delete(gl)
    detach?.()
    trim()
    for (const feature of features) {
      feature.dispose?.()
    }
  }
  function memoryPressure() {
    if (queue) {
      surfaces.dispose()
      if (input) {
        surfaces.release(input)
        input = undefined
      }
      stats.textureBytes = surfaces.bytes
    }
    for (const feature of features) {
      feature.memoryPressure?.()
    }
  }
  function evict(needed: number, includeActive = false) {
    for (const p of pages.values()) {
      if (p.texture && (includeActive || p.frame !== frame)) {
        surfaces.release(p)
        stats.textures--
        needed -= p.width * p.height * 4
        if (needed <= 0) {
          break
        }
      }
    }
  }
  function current() {
    if (disposed || lost || (!detach && gl.isContextLost?.())) {
      throw new Error('WebGL scene unavailable')
    }
    if (queue && !detach && !gl.isProgram(queue.program)) {
      reset()
    }
    if (!queue) {
      surfaces = createSurfaces(gl, nearest, !!options.allowReadback, stats, evict)
      queue = createSceneQueue(gl, capacity, textures)
      gl.disable(gl.SCISSOR_TEST)
      gl.disable(gl.STENCIL_TEST)
      gl.disable(gl.DEPTH_TEST)
      gl.disable(gl.CULL_FACE)
      gl.colorMask(true, true, true, true)
      gl.blendEquation(gl.FUNC_ADD)
      gl.clearColor(0, 0, 0, 0)
      checkGL(gl, 'scene setup')
    }
    return queue
  }
  function page(image: Image2D) {
    let p = pages.get(image)
    const w = sourceImageWidth(image)
    const h = sourceImageHeight(image)
    if (p && (p.width !== w || p.height !== h)) {
      surfaces.release(p)
      pages.delete(image)
      p = undefined
    }
    if (!p) {
      p = { frame: -1, width: w, height: h, source: image, ready: false, whole: region({ x: 0, y: 0, width: w, height: h }, w, h, 0) }
      pages.set(image, p)
    }
    return p
  }
  function upload(p: Page) {
    if (p.frame === frame) {
      return p
    }
    if (!p.texture || !p.ready || p.version !== p.source.version) {
      if (p.texture) {
        surfaces.upload(p)
      }
      else {
        surfaces.allocate(p)
      }
      p.version = p.source.version
      stats.uploads++
    }
    activeBytes += p.width * p.height * 4
    p.frame = frame
    return p
  }
  function mask(texture: Texture2D) {
    const image = handles.get(texture)
    if (!image) {
      throw new Error('Foreign mask texture')
    }
    return upload(page(image))
  }
  function reservePixels(pixels: number) {
    if (stats.rasterPixels + pixels > rasterLimit) {
      throw new RangeError('Offscreen 2D pixel budget exceeded')
    }
    stats.rasterPixels += pixels
  }
  function rasterize(entry: Entry, parent: World2D) {
    reservePixels(canvas.width * canvas.height)
    const target = entry.raster ??= options.createCanvas?.(canvas.width, canvas.height)
    if (!target || target === canvas) {
      throw new Error('This node needs createCanvas for an offscreen 2D layer')
    }
    if (target.width !== canvas.width || target.height !== canvas.height) {
      target.width = canvas.width
      target.height = canvas.height
    }
    const ctx = target.getContext('2d') as CanvasRenderingContext2D | null
    if (!ctx) {
      throw new Error('Offscreen 2D context unavailable')
    }
    const sx = canvas.width / width
    const sy = canvas.height / height
    ctx.save()
    try {
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      ctx.setTransform(parent.a * sx, parent.b * sy, parent.c * sx, parent.d * sy, parent.x * sx, parent.y * sy)
      ctx.globalAlpha = parent.alpha
      // 目标后绘制和加法可结合，层内也必须按原混合次序累积填充、描边等操作。
      ctx.globalCompositeOperation = entry.blend === 'destination-over' || entry.blend === 'lighter' ? entry.blend : 'source-over'
      if (typeof ctx.imageSmoothingEnabled === 'boolean') {
        ctx.imageSmoothingEnabled = !nearest
      }
      drawCanvasNode2D(ctx, entry.node, parent.alpha, true)
    }
    finally {
      ctx.restore()
    }
    stats.rasterized++
    const source = page(target)
    source.ready = false
    entry.image = target
    entry.source = source
    entry.rect = undefined
    entry.alpha = 1
    entry.clip = parent.clip
    entry.a = entry.d = 1
    entry.b = entry.c = entry.x = entry.y = 0
    projectQuad(entry.vertices, scratch, entry, source.whole, width, height, 0, 0, width, height)
    entry.dirty = true
  }

  // 保留原节点身份及层级。缓存验证只扫平铺状态，不重新排序或生成未变几何。
  function clean(end: number) {
    for (let i = next; i < end; i++) {
      const entry = list[i]!
      if (entry.hidden === visible(entry.node) || pending.has(entry.node)) {
        return false
      }
      if (!entry.hidden && (!entry.same() || entry.content?.check(entry.node))) {
        return false
      }
    }
    return true
  }
  function solid(color: string) {
    let image = colors.get(color)
    if (!image) {
      image = rgba(color)
      if (image) {
        colors.set(color, image)
      }
    }
    return image
  }

  let output: Part[] | undefined
  let written = 0
  function emit(source: Image2D | string, vertices: ArrayLike<number>, offset = 0, length = vertices.length - offset) {
    const image = typeof source === 'string' ? solid(source) : source
    if (!image || !output || !Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || length < 12 || length % 4 || offset < 0 || offset + length > vertices.length) {
      throw new RangeError('Invalid scene polygon')
    }
    const part = output[written++] ??= { image, local: [], vertices: [], dirty: true, alpha: 1, blend: 'source-over', frame: -1, start: -1, slot: -1 }
    part.image = image
    part.local.length = length
    for (let j = 0; j < length; j++) {
      part.local[j] = vertices[offset + j]!
    }
  }
  function rebuild(entry: Entry) {
    output = entry.parts ?? []
    try {
      for (const feature of features) {
        written = 0
        if (feature.build(entry.node, emit)) {
          output.length = written
          entry.parts = output
          stats.rebuilt++
          return
        }
      }
      entry.parts = undefined
    }
    finally {
      output = undefined
    }
  }
  function collect(node: Node2D, parent: World2D, changed: boolean, tracked = false) {
    stats.visited++
    const hidden = !visible(node)
    if (hidden && !tracked) {
      return
    }
    let entry = list[next]
    if (entry?.node !== node) {
      list[next] = entry = new Entry(node)
      changed = true
    }
    next++
    if (hidden) {
      entry.hidden = true
      entry.image = entry.source = entry.parts = entry.raster = undefined
      entry.end = 0
      return
    }
    const force = pending.delete(node) || refreshContent || entry.hidden
    entry.hidden = false
    const wasRaster = !!entry.raster
    changed = entry.update(parent, changed || force)
    let contentChanged = force
    if (tracked) {
      entry.content ??= new SceneContent()
      contentChanged = entry.content.check(node, true) || force
    }
    if (node instanceof Container2D && !node[shapeClip]) {
      const clip = node.clipRect
      entry.image = entry.raster = entry.source = entry.parts = undefined
      if (clip) {
        if (!clip.width || !clip.height || !Number.isFinite((clip.x ?? 0) + (clip.y ?? 0) + clip.width + clip.height)) {
          entry.end = 0
          return
        }
        if (!changed) {
          entry.clip = parent.clip
        }
        const box = entry.box ??= new Clip()
        changed = box.update(entry, clip, changed || !entry.end)
      }
      else if (entry.box) {
        entry.box = undefined
        entry.clip = parent.clip
        changed = true
      }
      const revision = staticGroups.has(node) ? watchOrder(node) : -1
      if (!changed && entry.end && revision !== -1 && revision === entry.revision && clean(entry.end)) {
        reservePixels(entry.rasterPixels)
        stats.cached += entry.end - next
        next = entry.end
        return
      }
      const before = stats.rasterPixels
      for (const child of displayOrder(node)) {
        collect(child, entry, changed, tracked || revision !== -1)
      }
      entry.rasterPixels = stats.rasterPixels - before
      entry.revision = revision
      entry.end = next
      return
    }
    entry.end = 0
    let image: Image2D | undefined
    if (node instanceof Sprite2D && !node.slice && !node[spritePaint]) {
      image = node.image
    }
    else if (node instanceof Rect2D && !node.cornerRadius) {
      image = solid(node.color)
    }
    if (!image) {
      if (!tracked) {
        entry.content ??= new SceneContent()
        contentChanged = entry.content.check(node, true) || force
      }
      if (features.length && (contentChanged || (!entry.parts && !wasRaster))) {
        rebuild(entry)
        contentChanged = true
      }
      if (entry.parts) {
        if (wasRaster) {
          // 上次离屏层已经烘焙了父级变换和透明度，恢复实际的节点矩阵再投影。
          changed = entry.update(parent, true)
        }
        entry.image = entry.raster = entry.source = entry.rect = undefined
        if (changed || contentChanged || wasRaster) {
          for (const part of entry.parts) {
            part.alpha = entry.alpha
            part.blend = entry.blend
            part.dirty = true
            projectPolygon(part.vertices, scratch, entry, part.local, width, height)
          }
        }
      }
      else if (!wasRaster || changed || contentChanged || !tracked) {
        rasterize(entry, parent)
      }
      else {
        reservePixels(canvas.width * canvas.height)
      }
      return
    }
    if (entry.raster || entry.parts) {
      entry.parts = undefined
      if (!tracked) {
        entry.content = undefined
      }
      changed = entry.update(parent, true)
    }
    const sprite = node instanceof Sprite2D ? node : undefined
    if (!(sourceImageWidth(image) > 0 && sourceImageHeight(image) > 0)) {
      entry.image = entry.source = undefined
      return
    }
    entry.raster = undefined
    const source = page(image)
    const frame = sprite?.frame
    let rect = entry.rect
    if (!frame) {
      changed ||= rect !== source.whole
      rect = source.whole
    }
    else if (!rect || rect.frame !== frame || entry.image !== image || entry.source !== source) {
      rect = region(frame, source.width, source.height, nearest ? 0 : 0.5)
      changed = true
    }
    const width2d = node instanceof Rect2D ? node.width : sprite?.width ?? rect.width
    const height2d = node instanceof Rect2D ? node.height : sprite?.height ?? rect.height
    const ax = sprite?.anchorX ?? 0
    const ay = sprite?.anchorY ?? 0
    if (changed || entry.image !== image || entry.width !== width2d || entry.height !== height2d || entry.ax !== ax || entry.ay !== ay) {
      entry.image = image
      entry.rect = rect
      entry.source = source
      entry.width = width2d
      entry.height = height2d
      entry.ax = ax
      entry.ay = ay
      if (width2d && height2d && (!sprite || (width2d > 0 && height2d > 0))) {
        projectQuad(entry.vertices, scratch, entry, rect, width2d, height2d, ax, ay, width, height)
      }
      else {
        entry.vertices.length = 0
      }
      entry.dirty = true
    }
  }

  // 仅在图集分配受阻时扫描。当前节点的旧几何即将被替换；后续未变的缓存仍可能持有同一页。
  function retained(image: Image2D, collecting = true) {
    for (let i = 0; i < list.length; i++) {
      const entry = list[i]!
      if (!entry.parts || (collecting && i === next - 1)) {
        continue
      }
      for (const part of entry.parts) {
        if (part.image === image) {
          if (!collecting || i < next || (!refreshContent && visible(entry.node) && !entry.content?.check(entry.node))) {
            return true
          }
          break
        }
      }
    }
    return false
  }
  function used(image: Image2D) {
    return pages.has(image) || (stats.culled > 0 && retained(image, false))
  }
  function filter(source: Surface, filters: readonly Filter2D[], options?: FilterOptions2D) {
    passes ??= createFilters(gl, surfaces)
    let scale = options?.scale ?? 1
    const adaptive = stats.maxTextureBytes !== Infinity && filters.some(f => f.type === 'blur' || f.type === 'glow')
    if (adaptive) {
      // 单次模糊全尺寸需一张临时图；半尺寸和四分之一尺寸需两张。先扣除不可缩放的在用源图。
      const pixels = source.width * source.height
      const free = stats.maxTextureBytes - activeBytes - pixels * 4
      if (scale === 1 && free < pixels * 4) {
        scale = 0.5
      }
      if (scale === 0.5 && free < Math.ceil(source.width / 2) * Math.ceil(source.height / 2) * 8) {
        scale = 0.25
      }
    }
    for (;;) {
      stats.filterScale = scale
      try {
        return passes.apply(source, filters, undefined, mask, scale === (options?.scale ?? 1) ? options : { ...options, scale })
      }
      catch (error) {
        // 多遍链的遮罩或中间合成也占预算。仅在分配超额时结束本轮并按下一档重算，绝不复用在读附件。
        if (!adaptive || !(error instanceof TextureBudgetError) || scale === 0.25) {
          throw error
        }
        surfaces.end()
        surfaces.begin()
        scale = scale === 1 ? 0.5 : 0.25
      }
    }
  }

  function draw(filters?: readonly Filter2D[], settings?: FilterOptions2D) {
    const batch = current()
    frame++
    stats.rebuilt = stats.uploads = stats.rasterized = stats.culled = stats.passes = activeBytes = 0
    stats.filterScale = 1
    let changed = refresh
    refresh = true
    const filtered = !!filters?.length
    const sourceBudget = stats.maxTextureBytes - (filtered ? canvas.width * canvas.height * 4 : 0)
    let begun = 0
    for (;;) {
      stats.visited = stats.cached = stats.rasterPixels = next = 0
      try {
        // 降低预算和收集新字形都可能要求重新排版，每个扩展每帧仍只开始一次。
        while (begun < features.length) {
          features[begun++]!.begin?.(retained, sourceBudget)
        }
        collect(stage, identity, changed)
        break
      }
      catch (error) {
        if (!(error instanceof RepackScene)) {
          throw error
        }
        changed = refreshContent = true
      }
    }
    list.length = next
    if (input && (!filtered || canvas.width !== input.width || canvas.height !== input.height)) {
      surfaces.release(input)
      input = undefined
    }
    if (filtered) {
      input ??= { width: canvas.width, height: canvas.height, ready: false }
    }
    surfaces.begin()
    try {
      batch.begin()
      for (const entry of list) {
        if (entry.parts) {
          for (const part of entry.parts) {
            if (part.vertices.length < 12) {
              stats.culled++
              continue
            }
            batch.push(part, upload(page(part.image)))
          }
        }
        else if (entry.image) {
          if (entry.vertices.length < 12) {
            stats.culled++
            continue
          }
          batch.push(entry, upload(entry.source!))
        }
      }
      surfaces.bind(input)
      stats.uploadedBytes = batch.submit(width, height, filtered)
      stats.bufferBytes = batch.bufferBytes
      stats.draws = batch.draws
      stats.quads = batch.quads
      surfaces.finish(input)
      if (input && filtered) {
        stats.passes = filter(input, filters, settings)
      }
      checkGL(gl, 'scene draw')
    }
    finally {
      surfaces.end()
    }
    for (const [key, surface] of pages) {
      if (surface.frame !== frame) {
        surfaces.release(surface)
        pages.delete(key)
      }
    }
    for (const [color, image] of colors) {
      if (!pages.has(image)) {
        colors.delete(color)
      }
    }
    for (const feature of features) {
      feature.end?.(used)
    }
    stats.textures = pages.size
    stats.textureBytes = surfaces.bytes
    stats.peakTextureBytes = Math.max(stats.peakTextureBytes, surfaces.peak)
    refresh = refreshContent = false
  }

  activeContexts.add(gl)
  try {
    current()
    detach = watchCanvasContext(canvas, () => {
      lost = true
      reset()
    }, () => {
      lost = false
      options.onRestored?.()
    })
  }
  catch (error) {
    dispose()
    throw error
  }
  return {
    stage,
    stats,
    render(filters, settings) {
      try {
        draw(filters, settings)
      }
      catch (error) {
        // 队列或图集可能只完成了一半，不能在下一帧命中这些内容。
        trim()
        throw error
      }
    },
    dispose,
    trim,
    memoryPressure,
    setTextureBudget(bytes) {
      stats.maxTextureBytes = textureBudget(bytes)
      if (stats.textureBytes > bytes) {
        memoryPressure()
        if (stats.textureBytes > bytes) {
          evict(stats.textureBytes - bytes, true)
          stats.textureBytes = surfaces.bytes
        }
      }
    },
    markDirty(node) {
      pending.add(node)
    },
    resize(w, h, pixelRatio) {
      current()
      resizeCanvas(canvas, w, h, pixelRatio)
      width = w
      height = h
      refresh = true
    },
    cache(group, enabled = true) {
      if (enabled) {
        staticGroups.add(group)
      }
      else {
        staticGroups.delete(group)
      }
      refresh = true
    },
    invalidate(image) {
      const source = image && pages.get(image)
      if (source) {
        source.ready = false
      }
      refreshContent = refresh = true
    },
    texture(image) {
      const handle: Texture2D = { kind: 'image', width: sourceImageWidth(image), height: sourceImageHeight(image) }
      handles.set(handle, image)
      return handle
    },
  }
}
