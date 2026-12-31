import type { Image2D } from '../../2d'
import type { DrawableSlot, Region, RegionSlot2D } from './rig'
import { Container2D } from '../../2d'
import { updateMasks } from './clip'
import { meshRegion } from './meshPaint'

interface Color { r: number, g: number, b: number, a: number }
interface LiveSlot {
  data: { name: string, blendMode: number }
  color: Color
  darkColor: Color | null
  bone: { active: boolean }
  getAttachment: () => object | null
}
interface Vertex<S> {
  worldVerticesLength: number
  computeWorldVertices: (slot: S, start: number, count: number, out: Float32Array, offset: number, stride: number) => void
}
interface Textured {
  color: Color
  region: object | null
  uvs: ArrayLike<number>
}
interface Picture<S> extends Textured {
  computeWorldVertices: (slot: S, out: Float32Array, offset: number, stride: number) => void
}
interface Polygon<S> extends Textured, Vertex<S> {
  triangles: ArrayLike<number>
}
interface Runtime<S> {
  RegionAttachment: abstract new (...args: never[]) => Picture<S>
  MeshAttachment: abstract new (...args: never[]) => Polygon<S>
  ClippingAttachment: abstract new (...args: never[]) => Vertex<S> & { endSlot: { name: string } | null }
  Physics: { update: number }
}
interface Skeleton<S> {
  drawOrder: readonly S[]
  color: Color
  update: (delta: number) => void
  updateWorldTransform: (mode: number) => void
}
const modes = ['source-over', 'lighter', 'multiply', 'screen'] as const
const quad = /* @__PURE__ */ new Uint16Array([0, 1, 2, 2, 3, 0])

/**
 * 将调用方已加载的 Spine 4.2 Skeleton 和 AnimationState 接到现有双端绘制器。
 * 二进制、皮肤、队列、混合和事件均由原运行时管理。resolve 返回整张图集页，
 * 坐标默认从 Spine 的 Y 向上转换为画布的 Y 向下。调用方保留图集与状态的所有权。
 */
export function createSpineRuntime2D<S extends LiveSlot, T extends Skeleton<S>>(
  runtime: Runtime<S>,
  skeleton: T & Skeleton<S>,
  state: { update: (delta: number) => void, apply: (skeleton: T) => void },
  resolve: (page: string) => Image2D,
  yDown = false,
) {
  const root = new Container2D()
  root.sortableChildren = true
  const slots: DrawableSlot[] = []
  const bindings = new Map<S, ReturnType<typeof bind>>()
  const pages = new Map<string, Image2D>()
  function page(region: object) {
    const name = (region as { page?: { name?: string } }).page?.name
    if (!name) {
      throw new RangeError('Expected a Spine atlas page')
    }
    let image = pages.get(name)
    if (!image) {
      image = resolve(name)
      if (!(image.width > 0 && image.height > 0)) {
        throw new RangeError(`Invalid Spine page: ${name}`)
      }
      pages.set(name, image)
    }
    return image
  }
  function orient(positions: Float32Array) {
    if (!yDown) {
      for (let i = 1; i < positions.length; i += 2) {
        positions[i] = -positions[i]!
      }
    }
  }
  function bind(source: S) {
    const node = root.group()
    const slot: DrawableSlot = { name: source.data.name, tint: [1, 1, 1], node, current: undefined, sprite: undefined }
    const cache = new WeakMap<object, () => Region>()
    function bindAttachment(attachment: object) {
      if (attachment instanceof runtime.ClippingAttachment) {
        const size = attachment.worldVerticesLength
        const positions = new Float32Array(size)
        const clip = {
          positions,
          end: attachment.endSlot?.name,
          update() {
            attachment.computeWorldVertices(source, 0, size, positions, 0, 2)
            orient(positions)
          },
        }
        const result = { clip }
        return () => {
          clip.update()
          return result
        }
      }
      const polygon = attachment instanceof runtime.MeshAttachment ? attachment : undefined
      const picture = attachment instanceof runtime.RegionAttachment ? attachment : undefined
      const textured = polygon ?? picture
      if (!textured) {
        return
      }
      const positions = new Float32Array(polygon?.worldVerticesLength ?? 8)
      const Index = positions.length > 131072 ? Uint32Array : Uint16Array
      const triangles = polygon ? new Index(polygon.triangles) : quad
      // 序列帧可能更换区域甚至跨页；仅共享求值位置，UV 和裁剪逆变换每区域独立。
      const frames = new Map<object, Region>()
      function update() {
        if (polygon) {
          polygon.computeWorldVertices(source, 0, positions.length, positions, 0, 2)
        }
        else {
          picture!.computeWorldVertices(source, positions, 0, 2)
        }
        orient(positions)
      }
      return () => {
        update()
        const { region, color, uvs } = textured
        if (!region || uvs.length !== positions.length) {
          throw new RangeError('Missing Spine UVs or region')
        }
        let result = frames.get(region)
        if (!result) {
          const image = page(region)
          // 运行时已将旋转和裁边写入页内 UV；只还原打包矩形以便纹理过滤不串图。
          const { u, v, u2, v2 } = region as { u: number, v: number, u2: number, v2: number }
          const w = Math.abs(u2 - u)
          const h = Math.abs(v2 - v)
          if (!(w > 0 && h > 0 && w <= 1 && h <= 1)) {
            throw new RangeError('Invalid Spine atlas bounds')
          }
          const left = Math.min(u, u2)
          const top = Math.min(v, v2)
          const frame = { x: left * image.width, y: top * image.height, width: w * image.width, height: h * image.height }
          const local = new Float32Array(uvs.length)
          for (let i = 0; i < local.length; i += 2) {
            local[i] = (uvs[i]! - left) / w
            local[i + 1] = (uvs[i + 1]! - top) / h
          }
          result = meshRegion(slot, { image, frame }, { positions, triangles, uvs: local, update })
          frames.set(region, result)
        }
        const light = source.color
        const base = skeleton.color
        slot.tint[0] = base.r * light.r * color.r
        slot.tint[1] = base.g * light.g * color.g
        slot.tint[2] = base.b * light.b * color.b
        node.alpha = base.a * light.a * color.a
        const dark = source.darkColor
        if (dark) {
          const values = slot.dark ??= [0, 0, 0]
          values[0] = dark.r
          values[1] = dark.g
          values[2] = dark.b
        }
        else {
          slot.dark = undefined
        }
        return result
      }
    }
    return (z: number) => {
      node.zIndex = z
      node.blendMode = modes[source.data.blendMode]
      const attachment = source.bone.active && source.getAttachment()
      let current: Region | undefined
      if (attachment) {
        let evaluate = cache.get(attachment)
        if (!evaluate) {
          evaluate = bindAttachment(attachment)
          if (evaluate) {
            cache.set(attachment, evaluate)
          }
        }
        current = evaluate?.()
      }
      slot.current = current
      if (slot.sprite !== current?.sprite) {
        if (slot.sprite) {
          slot.sprite.visible = false
        }
        slot.sprite = current?.sprite
        slot.mesh = current?.mesh
        if (slot.sprite) {
          slot.sprite.visible = true
        }
      }
      return slot
    }
  }
  function sync() {
    const order = skeleton.drawOrder
    for (let i = 0; i < order.length; i++) {
      const source = order[i]!
      let binding = bindings.get(source)
      if (!binding) {
        binding = bind(source)
        bindings.set(source, binding)
      }
      slots[i] = binding(i)
    }
    updateMasks(slots)
  }
  function advance(delta: number) {
    if (!Number.isFinite(delta) || delta < 0) {
      throw new RangeError('Expected non-negative elapsed seconds')
    }
    state.update(delta)
    state.apply(skeleton)
    skeleton.update(delta)
    skeleton.updateWorldTransform(runtime.Physics.update)
    sync()
  }
  sync()
  return { root, slots: slots as readonly RegionSlot2D[], advance, sync }
}
