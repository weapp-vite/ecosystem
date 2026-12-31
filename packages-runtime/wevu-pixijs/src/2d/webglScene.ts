import type { CanvasTarget } from '../canvas'
import type { SpritePipelineOptions, Texture2D } from '../effects'
import type { Filter2D } from './effectFilters'
import type { FilterOptions2D } from './effectRegion'
import type { Surface } from './effectSurface'
import type { Image2D, Node2D, Renderer2D } from './index'
import type { World2D } from './sceneGeometry'
import type { SceneQuad } from './sceneQueue'
import type { SpriteRegion } from './spriteBatch'
import { activeContexts, watchCanvasContext } from '../3d/contextRecovery'
import { resizeCanvas } from '../canvas'
import { sourceImageHeight, sourceImageWidth } from '../imageSize'
import { createFilters } from './effectFilters'
import { checkGL, createSurfaces } from './effectSurface'
import { Container2D, drawCanvasNode2D, Rect2D, Sprite2D } from './index'
import { displayOrder, watchOrder } from './order'
import { Clip, composeWorld, projectQuad } from './sceneGeometry'
import { createSceneQueue } from './sceneQueue'
import { batchCapacity, region } from './spriteBatch'
import { shapeClip, spritePaint } from './spritePaint'

export interface WebGLRendererOptions2D extends SpritePipelineOptions {
  /** 借用已有树；销毁渲染器不会移除节点。 */
  stage?: Container2D
  /** 所有离屏 2D 层合计的物理像素上限，默认 4 Mi 像素。设为零禁止离屏层。 */
  maxRasterPixels?: number
  /** 文字、路径、九宫格或自定义绘制需要独立的离屏 2D 画布。每次调用须返回新画布。 */
  createCanvas?: (width: number, height: number) => CanvasTarget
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
  rasterized: number
  rasterPixels: number
  passes: number
}

export interface WebGLRenderer2D extends Renderer2D {
  /** 同一个统计对象原地更新。uploadedBytes 只计顶点写入，不含贴图和索引。 */
  readonly stats: Readonly<WebGLSceneStats2D>
  render: (filters?: readonly Filter2D[], options?: FilterOptions2D) => void
  /** 缓存容器内部的绘制队列；变动其子节点属性后须调用 invalidate。容器自身的变换仍自动生效。 */
  cache: (container: Container2D, enabled?: boolean) => void
  /** 使静态子树失效。可同时通知一张原位修改的源图需要更新。 */
  invalidate: (image?: Image2D) => void
  /** 为 mask 提供源图引用，仅当前渲染器可用，闲置 GPU 存储在下一次渲染时回收。 */
  texture: (image: Image2D) => Texture2D
  dispose: () => void
}

const identity: World2D = { a: 1, b: 0, c: 0, d: 1, x: 0, y: 0, alpha: 1, blend: 'source-over', clip: undefined }

class Entry implements World2D, SceneQuad {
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

  update(parent: World2D, changed: boolean) {
    const n = this.node
    if (!changed && this.parent === parent && this.tx === n.x && this.ty === n.y && this.sx === n.scaleX && this.sy === n.scaleY
      && this.px === n.pivotX && this.py === n.pivotY && this.rotation === n.rotation && this.opacity === n.alpha && this.mode === n.blendMode) {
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
  source: Image2D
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
  const nearest = options.scaleMode === 'nearest'
  const stage = options.stage ?? new Container2D()
  const stats: WebGLSceneStats2D = { visited: 0, cached: 0, culled: 0, draws: 0, quads: 0, uploadedBytes: 0, bufferBytes: 0, textures: 0, rasterized: 0, rasterPixels: 0, passes: 0 }
  const list: Entry[] = []
  const staticGroups = new WeakSet<Container2D>()
  const pages = new Map<Image2D, Page>()
  const handles = new WeakMap<Texture2D, Image2D>()
  const colors = new Map<string, Image2D>()
  const scratch: number[] = []
  let width = canvas.width
  let height = canvas.height
  let refresh = true
  let next = 0
  let frame = 0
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
    refresh = true
  }
  function dispose() {
    if (disposed) {
      return
    }
    disposed = true
    activeContexts.delete(gl)
    detach?.()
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
  }
  function current() {
    if (disposed || lost || (!detach && gl.isContextLost?.())) {
      throw new Error('WebGL scene unavailable')
    }
    if (queue && !detach && !gl.isProgram(queue.program)) {
      reset()
    }
    if (!queue) {
      surfaces = createSurfaces(gl, nearest, !!options.allowReadback)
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
    if (!p.texture) {
      surfaces.allocate(p)
    }
    else if (!p.ready) {
      surfaces.upload(p)
    }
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

  function collect(node: Node2D, parent: World2D, changed: boolean) {
    stats.visited++
    if (!node.visible || !(node.alpha > 0) || !node.scaleX || !node.scaleY) {
      return
    }
    let entry = list[next]
    if (entry?.node !== node) {
      list[next] = entry = new Entry(node)
      changed = true
    }
    next++
    const wasRaster = !!entry.raster
    changed = entry.update(parent, changed || wasRaster)
    if (node instanceof Container2D && !node[shapeClip]) {
      const clip = node.clipRect
      entry.image = entry.raster = entry.source = undefined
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
      if (!changed && entry.end && revision !== -1 && revision === entry.revision) {
        reservePixels(entry.rasterPixels)
        stats.cached += entry.end - next
        next = entry.end
        return
      }
      const before = stats.rasterPixels
      for (const child of displayOrder(node)) {
        collect(child, entry, changed)
      }
      entry.rasterPixels = stats.rasterPixels - before
      entry.revision = revision
      entry.end = next
      return
    }
    let image: Image2D | undefined
    if (node instanceof Sprite2D && !node.slice && !node[spritePaint]) {
      image = node.image
    }
    else if (node instanceof Rect2D && !node.cornerRadius) {
      image = colors.get(node.color)
      if (!image) {
        image = rgba(node.color)
        if (image) {
          colors.set(node.color, image)
        }
      }
    }
    if (!image) {
      rasterize(entry, parent)
      return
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

  function render(filters?: readonly Filter2D[], settings?: FilterOptions2D) {
    const batch = current()
    frame++
    stats.visited = stats.cached = stats.rasterized = stats.rasterPixels = stats.culled = stats.passes = 0
    const changed = refresh
    refresh = true
    next = 0
    collect(stage, identity, changed)
    list.length = next
    batch.begin()
    for (const entry of list) {
      if (!entry.image) {
        continue
      }
      if (entry.vertices.length < 12) {
        stats.culled++
        continue
      }
      batch.push(entry, upload(entry.source!))
    }
    const filtered = !!filters?.length
    if (input && (!filtered || canvas.width !== input.width || canvas.height !== input.height)) {
      surfaces.release(input)
      input = undefined
    }
    if (filtered) {
      input ??= { width: canvas.width, height: canvas.height, ready: false }
    }
    surfaces.begin()
    try {
      surfaces.bind(input)
      stats.uploadedBytes = batch.submit(width, height, filtered)
      stats.bufferBytes = batch.bufferBytes
      stats.draws = batch.draws
      stats.quads = batch.quads
      surfaces.finish(input)
      if (input && filtered) {
        passes ??= createFilters(gl, surfaces)
        stats.passes = passes.apply(input, filters, undefined, mask, settings)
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
    stats.textures = pages.size
    refresh = false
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
    render,
    dispose,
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
      refresh = true
    },
    texture(image) {
      const handle: Texture2D = { kind: 'image', width: sourceImageWidth(image), height: sourceImageHeight(image) }
      handles.set(handle, image)
      return handle
    },
  }
}
