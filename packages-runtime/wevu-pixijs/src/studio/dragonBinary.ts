import type { Clip } from './dragonBinary/frames'
import type { Binding } from './dragonBinary/mesh'
import type { Sections } from './dragonBinary/sections'
import type { Json } from './illustration/json'
import { timeline } from './dragonBinary/frames'
import { bindings } from './dragonBinary/mesh'
import { check, sections } from './dragonBinary/sections'
import { integer, list, name, object } from './illustration/json'

const boneKeys = ['frame', 'translateFrame', 'rotateFrame', 'scaleFrame']
const slotKeys = ['displayFrame', 'colorFrame', 'ffd', 'zIndexFrame', 'alphaFrame']

function animation(data: Sections, armature: Json, source: Json, geometry: Map<number, Binding>) {
  const bases = source.offset
  check(Array.isArray(bases) && bases.length === 3, 'animation offsets')
  const clip: Clip = {
    data,
    duration: integer(source.duration ?? 1, 1),
    intBase: integer(bases[0]),
    floatBase: integer(bases[1]),
    frameBase: integer(bases[2]),
    actions: list(armature.actions),
    slots: list(armature.slot).length,
    geometry,
  }
  data.frameInts.range(clip.intBase, 0)
  data.frameFloats.range(clip.floatBase, 0)
  data.frames.range(clip.frameBase, 0)
  const bones = new Map<string, Json>()
  const slots = new Map<string, Json>()
  const constraints: Json[] = []
  const deforms: Json[] = []
  const extra: Json[] = []
  function add(type: number, offset: unknown, target?: unknown, position?: Json) {
    const { frame, scale, offset: shift, targets } = timeline(clip, type, integer(offset), target)
    const timed = scale !== 1 || shift !== 0
    const timing = timed ? { scale, offset: shift } : {}
    if (type === 0) {
      if (timed) {
        extra.push({ type, ...timing, frame })
      }
      else {
        source.frame = frame
      }
    }
    else if (type === 1) {
      source.zOrder = { ...timing, frame }
    }
    else if (targets) {
      for (const display of targets) {
        deforms.push({ ...display, ...timing, frame })
      }
    }
    else if (type === 30) {
      constraints.push({ name: name(target), ...timing, frame })
    }
    else if (type < 30 && !timed) {
      const key = name(target)
      const tracks = type < 20 ? bones : slots
      const property = type < 20 ? boneKeys[type - 10] : slotKeys[type - 20]
      const track: Json = tracks.get(key) ?? { name: key }
      check(property && !(property in track), 'duplicate or unknown channel')
      track[property] = frame
      tracks.set(key, track)
    }
    else {
      // 同名骨骼的平移、旋转等通道各有自己的时钟，不能合到同一个 scale/offset 下。
      const track: Json = { type, name: name(target), ...timing, frame }
      if (type === 40 && position) {
        track.x = position.x
        track.y = position.y
      }
      extra.push(track)
    }
  }
  if (source.action !== undefined && source.action !== -1) {
    add(0, source.action)
  }
  if (source.zOrder !== undefined && source.zOrder !== -1) {
    add(1, source.zOrder)
  }
  else {
    delete source.zOrder
  }
  // 5.5 的按名称分组表和 5.6 的通用时间轴可以同时出现。
  for (const group of ['bone', 'slot', 'constraint', 'animation']) {
    for (const [target, tracks] of Object.entries(object(source[group] ?? {}))) {
      check(Array.isArray(tracks), 'timeline pairs')
      let i = 0
      for (; i + 1 < tracks.length; i += 2) {
        const type = integer(tracks[i])
        check(type !== 50 || group === 'bone', 'surface target')
        add(type, tracks[i + 1], target)
      }
      // 旧版 Tools 的 animation.ffd 导出路径在槽位列表末尾只追加形变地址。
      if (i < tracks.length) {
        check(group === 'slot', 'timeline pairs')
        add(22, tracks[i], target)
      }
    }
  }
  for (const track of list(source.timeline)) {
    const type = integer(track.type ?? 0)
    if (type === 50 && track.frame !== undefined) {
      check(Array.isArray(track.frame) && !track.frame.length, 'conflicting surface frames')
    }
    add(type, track.offset ?? 0, track.name, track)
  }
  source.name = source.name || 'default'
  source.bone = Array.from(bones.values())
  source.slot = Array.from(slots.values())
  source.constraint = constraints
  source.ffd = deforms
  source.timeline = extra
  delete source.animation
  delete source.action
  delete source.offset
}

/**
 * 读取 DragonBones 5.x 的 DBDT（.dbbin），返回可直接交给 createDragonBones2D 的骨架数据。
 * 不修改或保留输入缓冲区，贴图仍由调用方按附件路径解析。
 */
export function decodeDragonBonesBinary2D(data: ArrayBuffer | ArrayBufferView): Record<string, unknown> {
  const input = sections(data)
  const armatures = list(input.header.armature)
  check(armatures.length, 'armature')
  for (const armature of armatures) {
    const geometry = bindings(input, armature)
    for (const clip of list(armature.animation)) {
      animation(input, armature, clip, geometry)
    }
  }
  return input.header
}
