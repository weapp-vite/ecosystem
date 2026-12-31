import type { dragonBonesBlend2D } from './dragonBlend'
import type { dragonBonesSurface2D } from './dragonSurface'
import type { Json } from './json'
import type { Pose, Region, RegionResolver2D, RegionRig2D, RegionRigOptions2D } from './rig'
import { dragonConstraints } from './constraints'
import { dragonMesh } from './deform'
import { dragonTracks, compiled as timeline } from './dragonTracks'
import { integer, list, name, named, num, object, required } from './json'
import { meshRegion } from './meshPaint'
import { dragonPose as pose } from './pose'
import { buildRig, region } from './rig'
import { dragonSlots } from './slotTracks'
import { channel, numberTrack, selection } from './timeline'

export interface DragonBonesOptions2D extends RegionRigOptions2D {
  /** 默认使用第一个骨架。 */
  readonly armature?: string
  /** 动画混合轨需传入 studio/runtime-rig 的 dragonBonesBlend2D。 */
  readonly blend?: typeof dragonBonesBlend2D
  /** 含 Surface 骨骼时传入 studio/dragon 的 dragonBonesSurface2D。 */
  readonly surface?: typeof dragonBonesSurface2D
  /** 根动画初始混合坐标，默认原点。子动画由参数轨驱动。 */
  readonly parameterX?: number
  readonly parameterY?: number
  /** 每次采样读取根混合坐标；可返回复用的数对。 */
  readonly parameters?: () => readonly [number, number]
}

function choose(source: unknown, key?: string) {
  const index = named(source)
  return index.size || key !== undefined ? required(index, key ?? index.keys().next().value) : undefined
}

/** 读取 DragonBones JSON 的区域与网格附件、FFD、IK、插槽和时间轴；坐标与 Canvas 同向。 */
export function createDragonBones2D(data: unknown, resolve: RegionResolver2D, options: DragonBonesOptions2D = {}): RegionRig2D {
  const source = object(data)
  const armature = choose(source.armature, options.armature)
  if (!armature) {
    throw new RangeError('Missing DragonBones armature')
  }
  const rate = integer(armature.frameRate ?? source.frameRate ?? 24, 1)
  const animation = choose(armature.animation, options.animation)
  const repeats = options.loop === undefined ? integer(animation?.playTimes ?? 1) : options.loop ? 0 : 1
  const skins = new Map<string, Json>()
  for (const skin of list(armature.skin)) {
    const key = name(skin.name || 'default')
    if (skins.has(key)) {
      throw new RangeError(`Duplicate skin: ${key}`)
    }
    skins.set(key, skin)
  }
  const skin = skins.size || options.skin !== undefined
    ? required(skins, options.skin ?? (skins.has('default') ? 'default' : skins.keys().next().value))
    : undefined
  const plan = dragonTracks(armature, animation, rate, repeats, options, skin)
  const { duration, slots, bones, displays, deforms } = plan
  const rig = buildRig(armature.bone, armature.slot, false, pose, (slot, definition, updates, bones) => {
    const items = list(displays.get(slot.name)?.display)
    const cache = new Map<number, Region>()
    function display(value: unknown) {
      const i = integer(value, -1)
      if (i === -1) {
        return undefined
      }
      const cached = cache.get(i)
      if (cached) {
        return cached
      }
      const item = items[i]
      if (!item) {
        throw new RangeError(`Invalid DragonBones image display: ${i}`)
      }
      const path = name(item.path ?? item.name)
      let result: Region
      if (item.type === 'mesh' || item.type === 2) {
        const mesh = dragonMesh(item, slot.bone, bones, timeline(deforms.get(item)?.frame), duration)
        result = meshRegion(slot, resolve(path), mesh)
      }
      else if (item.type === undefined || item.type === 'image' || item.type === 0) {
        const pivot = object(item.pivot ?? {})
        result = region(slot.node, resolve(path), pose(item), undefined, undefined, num(pivot.x, 0.5), num(pivot.y, 0.5))
      }
      else {
        throw new RangeError(`Unsupported DragonBones display: ${i}`)
      }
      cache.set(i, result)
      return result
    }
    slot.current = display(definition.displayIndex ?? (items.length ? 0 : -1))
    const track = timeline(slots.get(slot.name)?.displayFrame)
    if (track.length) {
      const update = selection(track, slot.current, frame => display(frame.value ?? frame.displayIndex ?? 0), (region) => {
        slot.current = region
      })
      updates.push(update)
    }
  })
  for (const key of displays.keys()) {
    required(rig.slots, key)
  }
  for (const key of slots.keys()) {
    required(rig.slots, key)
  }
  for (const [key, tracks] of bones) {
    const bone = required(rig.bones, key)
    if (tracks.alphaFrame) {
      const opacity = timeline(tracks.alphaFrame)
      const alpha = numberTrack(opacity, opacity.map(k => num(k.frame.value, 1)), bone.alpha!, false, 0, duration)
      rig.updates.push((time, last) => {
        bone.alpha = alpha(time, last)
      })
    }
    for (const kind of ['frame', 'translateFrame', 'rotateFrame', 'scaleFrame']) {
      const track = timeline(tracks[kind])
      if (!track.length) {
        continue
      }
      function add(property: keyof Pose, values: number[]) {
        rig.updates.push(channel({ pose: bone.pose, property, track, values, duration }))
      }
      if (kind === 'frame') {
        const poses = track.map(({ frame }) => pose(frame))
        for (const property of ['x', 'y', 'rotation', 'shearY', 'scaleX', 'scaleY'] as const) {
          add(property, poses.map(value => value[property]))
        }
      }
      else if (kind === 'rotateFrame') {
        add('rotation', track.map(({ frame }) => num(frame.rotate ?? frame.x, 0)))
        add('shearY', track.map(({ frame }) => num(frame.skew ?? frame.y, 0)))
      }
      else {
        const scale = kind === 'scaleFrame'
        add(scale ? 'scaleX' : 'x', track.map(({ frame }) => num(frame.x, scale ? 1 : 0)))
        add(scale ? 'scaleY' : 'y', track.map(({ frame }) => num(frame.y, scale ? 1 : 0)))
      }
    }
  }
  for (const item of list(armature.bone)) {
    const track = bones.get(name(item.name))?.surface
    if (item.type === 1 || item.type === 'surface' || track) {
      if (!options.surface) {
        throw new RangeError('Expected dragonBonesSurface2D')
      }
      options.surface(required(rig.bones, item.name), item, timeline(track), duration, rig.updates)
    }
  }
  const constraints = dragonConstraints(armature, rig.bones, plan)
  const tracks = dragonSlots(armature, rig.slots, plan)
  return rig.playback(duration, repeats, constraints, tracks, plan)
}
