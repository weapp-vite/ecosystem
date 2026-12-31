import type { Sprite2D, SpriteAtlasFrame2D } from '../../2d'
import type { LocalClip, RigMask } from './clip'
import type { Inheritance } from './constraints'
import type { RigPath } from './constraints/path'
import type { RigMesh } from './deform'
import type { Json } from './json'
import type { RigEvent2D, RigSlotTracks } from './slotTracks'
import { Container2D } from '../../2d'
import { updateMasks } from './clip'
import { inheritance, updateWorld } from './constraints'
import { concatenate, localMatrix, matrixAt } from './constraints/world'
import { named, num, required } from './json'

/** 按附件 path 查找已解码图页和源矩形，可直接传图集的 frameSource。 */
export type RegionResolver2D = (path: string) => RigImage
export interface RigImage extends SpriteAtlasFrame2D {
  readonly halfTurn?: boolean
}

export interface RegionRigOptions2D {
  /** 省略时选第一个动画；没有动画时显示绑定姿态。 */
  readonly animation?: string
  readonly skin?: string
  /** Spine 默认循环；DragonBones 默认遵循 playTimes。 */
  readonly loop?: boolean
}

/** 在采样时按引用更新；XY 数组相对于骨架原点，UV 以源区域未裁边尺寸归一化。 */
export interface RegionMesh2D {
  readonly positions: Float32Array
  readonly uvs: Float32Array
  readonly triangles: Uint16Array | Uint32Array
}

export interface RegionSlot2D {
  readonly name: string
  readonly node: Container2D
  /** 隐藏时无精灵，网格附件与区域附件都可通过精灵参与原有拾取。 */
  readonly sprite: Sprite2D | undefined
  readonly mesh?: RegionMesh2D
  readonly tint: readonly [number, number, number]
  readonly dark?: readonly [number, number, number]
  readonly offset?: readonly [number, number, number, number]
  readonly alphaMultiplier?: number
}

export interface RegionRig2D {
  readonly root: Container2D
  /** 单次播放时长（秒）。 */
  readonly duration: number
  /** 按绘制顺序排列，切换层级不会替换槽位对象。 */
  readonly slots: readonly RegionSlot2D[]
  readonly events: readonly RigEvent2D[]
  readonly time: number
  /** 返回实时骨骼矩阵，单位为画布局部坐标。 */
  readonly bone: (name: string) => Readonly<Matrix>
  /** 静默定位，不重发历史事件；返回本轮归一化进度。 */
  readonly sample: (seconds: number) => number
  /** 从当前位置向前推进，跨过多轮时按发生顺序派发每一键。 */
  readonly advance: (seconds: number, emit?: (event: RigEvent2D) => void) => number
}

export interface Pose {
  x: number
  y: number
  rotation: number
  shearX: number
  shearY: number
  scaleX: number
  scaleY: number
}

export interface Matrix {
  x: number
  y: number
  a: number
  b: number
  c: number
  d: number
}

export interface JointMatrix {
  world: Matrix
  local?: Matrix
  surface?: {
    update: () => void
    at: (x: number, y: number, local?: Matrix) => Matrix
  }
}

export interface Bone extends JointMatrix {
  alpha?: number
  worldAlpha?: number
  length: number
  inherit: Inheritance
  pose: Pose
  parent?: Bone
  children: Bone[]
}

export interface Region {
  sprite?: Sprite2D
  clip?: RigMask
  path?: RigPath
  local?: Matrix
  mesh?: RigMesh
  pixels?: Float32Array
  color?: [number, number, number, number]
}

export interface DrawableSlot extends RegionSlot2D {
  current: Region | undefined
  mask?: RigMask
  clip?: LocalClip
  sprite: Sprite2D | undefined
  mesh?: RigMesh
  tint: [number, number, number]
  dark?: [number, number, number]
  offset?: [number, number, number, number]
  alphaMultiplier?: number
}

export interface Slot extends DrawableSlot {
  bone: Bone
}

export type Update = (time: number, last: boolean) => void

const identity: Matrix = { x: 0, y: 0, a: 1, b: 0, c: 0, d: 1 }

// 骨链的非均匀缩放和旋转可合成斜切。分解为「旋转 × 有符号缩放 × 旋转」，
// 在保持槽位顺序的同时复用场景树的绘制、裁边和拾取，不对零缩放做除法。
function apply(node: Container2D, sprite: Sprite2D, { x, y, a, b, c, d }: Matrix) {
  const sum = Math.atan2(b - c, a + d)
  const diff = Math.atan2(b + c, a - d)
  const major = Math.hypot(a + d, b - c)
  const minor = Math.hypot(a - d, b + c)
  node.x = x
  node.y = y
  node.rotation = (sum + diff) / 2
  node.scaleX = (major + minor) / 2
  node.scaleY = (major - minor) / 2
  sprite.rotation = (sum - diff) / 2
}

export function region(node: Container2D, source: RigImage, pose: Pose, width?: number, height?: number, anchorX = 0.5, anchorY = 0.5): Region {
  if (source.halfTurn) {
    pose = { ...pose, rotation: pose.rotation + 180 }
    anchorX = 1 - anchorX
    anchorY = 1 - anchorY
  }
  const sprite = node.sprite(source.image, { frame: source.frame, anchorX, anchorY, width, height, visible: false })
  return { sprite, local: localMatrix(pose) }
}
export function buildRig(boneData: unknown, slotData: unknown, spine: boolean, pose: (item: Json) => Pose, bind: (slot: Slot, data: Json, updates: Update[], bones: readonly Bone[]) => void) {
  const root = new Container2D()
  root.sortableChildren = true
  const bones = new Map<string, Bone>()
  const order: Bone[] = []
  const definitions = named(boneData)
  for (const [key, item] of definitions) {
    bones.set(key, { pose: pose(item), inherit: inheritance(item, spine), length: num(item.length, 0), world: { ...identity }, children: [], alpha: spine ? undefined : num(item.alpha, 1) })
  }
  for (const [key, item] of definitions) {
    const bone = bones.get(key)!
    if (item.parent === undefined) {
      order.push(bone)
    }
    else {
      bone.parent = required(bones, item.parent)
      bone.parent.children.push(bone)
    }
  }
  for (let i = 0; i < order.length; i++) {
    for (const child of order[i]!.children) {
      order.push(child)
    }
  }
  if (!order.length || order.length !== bones.size) {
    throw new RangeError('Missing bones or cyclic bone hierarchy')
  }
  const indexed = [...bones.values()]
  const updates: Update[] = []
  const slots: Slot[] = []
  const byName = new Map<string, Slot>()
  for (const [key, data] of named(slotData)) {
    const bone = required(bones, data.bone ?? data.parent)
    const slot: Slot = { name: key, bone, tint: [1, 1, 1], node: root.group(), current: undefined, sprite: undefined }
    slots.push(slot)
    byName.set(key, slot)
    bind(slot, data, updates, indexed)
  }
  function playback(duration: number, repeats: number, constraints: Update, tracks: RigSlotTracks, timing?: { sync?: (elapsed: number) => void, eventScale: number, eventOffset: number }): RegionRig2D {
    const { sync, eventScale = 1, eventOffset = 0 } = timing ?? {}
    const world = { ...identity }
    const events = tracks.events
    const limit = repeats ? duration * repeats : Infinity
    const drawOrder = slots.slice()
    const baseOrder = new Map(slots.map((slot, index) => [slot, index]))
    const compare = (a: Slot, b: Slot) => a.node.zIndex - b.node.zIndex || baseOrder.get(a)! - baseOrder.get(b)!
    let elapsed = 0
    let includeStart = true
    let progress = 0
    function sample(seconds: number) {
      elapsed = repeats ? Math.max(0, Math.min(num(seconds), limit)) : num(seconds)
      includeStart = false
      let time = 0
      const tolerance = Math.abs(seconds) * Number.EPSILON
      if (duration > 0) {
        if (seconds + tolerance >= limit) {
          time = duration
        }
        else {
          time = (repeats ? Math.max(0, seconds) : seconds) % duration
          if (time < 0) {
            time += duration
          }
          if (duration - time <= tolerance) {
            time = 0
          }
        }
      }
      const last = repeats > 0 && seconds + tolerance >= duration * (repeats - 1)
      sync?.(elapsed)
      for (const update of updates) {
        update(time, last)
      }
      for (const bone of order) {
        updateWorld(bone)
        if (bone.alpha !== undefined) {
          bone.worldAlpha = Math.max(0, Math.min(1, bone.alpha)) * (bone.parent?.worldAlpha ?? 1)
        }
      }
      constraints(time, last)
      tracks.update(time, last)
      for (const slot of slots) {
        const current = slot.current
        const sprite = current?.sprite
        if (slot.sprite !== sprite) {
          if (slot.sprite) {
            slot.sprite.visible = false
          }
          slot.sprite = sprite
          slot.mesh = current?.mesh
          if (sprite) {
            sprite.visible = true
          }
          if (slot.mesh) {
            slot.node.x = slot.node.y = slot.node.rotation = 0
            slot.node.scaleX = slot.node.scaleY = 1
          }
        }
        if (current?.mesh) {
          current.mesh.update(time, last)
        }
        else if (current?.clip) {
          current.clip.update(time, last)
        }
        else if (current?.local && current.sprite) {
          const { x, y } = current.local
          concatenate(world, matrixAt(slot.bone, x, y), current.local)
          apply(slot.node, current.sprite, world)
        }
      }
      for (let i = 1; i < drawOrder.length; i++) {
        if (compare(drawOrder[i - 1]!, drawOrder[i]!) > 0) {
          drawOrder.sort(compare)
          break
        }
      }
      updateMasks(drawOrder)
      progress = duration ? time / duration || 0 : 0
      return progress
    }
    function advance(seconds: number, emit?: (event: RigEvent2D) => void) {
      if (!(seconds >= 0 && Number.isFinite(seconds))) {
        throw new RangeError('Expected a finite, nonnegative animation step')
      }
      const target = Math.min(limit, elapsed + seconds)
      const inclusive = includeStart
      if (!emit || !events.length || !(duration > 0) || target <= elapsed) {
        return seconds ? sample(target) : progress
      }
      const start = elapsed / eventScale + eventOffset
      const end = target / eventScale + eventOffset
      const eps = Math.max(Math.abs(start), Math.abs(end), duration) * Number.EPSILON * 2
      const first = Math.floor((start + eps) / duration)
      const final = Math.min(repeats ? repeats - 1 : Infinity, Math.floor((end + eps) / duration))
      if (!Number.isSafeInteger(first) || !Number.isSafeInteger(final) || (final - first) * events.length > 65536) {
        throw new RangeError('Animation step crosses too many events')
      }
      const result = sample(target)
      for (let i = first; i <= final; i++) {
        for (const event of events) {
          const at = i * duration + event.time
          if ((at > start + eps || (inclusive && at === start)) && at <= end + eps) {
            emit(event)
          }
        }
      }
      return result
    }
    sample(0)
    includeStart = true
    return {
      root,
      duration,
      slots: drawOrder,
      events,
      get time() { return elapsed },
      bone: key => required(bones, key).world,
      sample,
      advance,
    }
  }
  return { bones, slots: byName, updates, playback }
}
