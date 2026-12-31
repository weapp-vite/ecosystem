import type { Json } from './json'
import type { Pose, Region, RegionResolver2D, RegionRig2D, RegionRigOptions2D } from './rig'
import { inheritance, spineConstraints } from './constraints'
import { spineMesh, spineVertices } from './deform'
import { numbers } from './deform/bind'
import { integer, name, named, num, object, required } from './json'
import { meshRegion } from './meshPaint'
import { buildRig, region } from './rig'
import { spineSlots } from './slotTracks'
import { spineColor } from './slotTracks/colors'
import { channel, keys, selection } from './timeline'

// Spine 使用 Y 向上的坐标，翻转位移、旋转和两个剪切角，保留原有的镜像缩放。
function pose(data: Json): Pose {
  return {
    x: num(data.x, 0),
    y: -num(data.y, 0),
    rotation: -num(data.rotation, 0),
    shearX: -num(data.shearX, 0),
    shearY: -num(data.shearY, 0),
    scaleX: num(data.scaleX, 1),
    scaleY: num(data.scaleY, 1),
  }
}

function skins(data: unknown, skin?: string) {
  const source = new Map<string, Json>()
  if (Array.isArray(data)) {
    for (const [key, value] of named(data)) {
      source.set(key, object(value.attachments ?? {}))
    }
  }
  else {
    for (const [key, value] of Object.entries(object(data ?? {}))) {
      source.set(key, object(value))
    }
  }
  const selected = skin ?? (source.has('default') ? 'default' : source.keys().next().value ?? 'default')
  if (source.size || skin !== undefined) {
    required(source, selected)
  }
  // 同名皮肤只覆盖自己定义的附件；链接父级可以来自未选中的皮肤。
  function get(slot: string, key: string, skinName = selected) {
    for (const id of skinName === 'default' ? ['default'] : [skinName, 'default']) {
      const entries = source.get(id)
      if (entries && Object.prototype.hasOwnProperty.call(entries, slot)) {
        const slotData = object(entries[slot])
        if (Object.prototype.hasOwnProperty.call(slotData, key)) {
          return { item: object(slotData[key]), skin: id, key }
        }
      }
    }
    throw new RangeError(`Unknown reference: ${skinName}/${slot}/${key}`)
  }
  const names = new Set([...Object.keys(source.get('default') ?? {}), ...Object.keys(source.get(selected) ?? {})])
  return { selected, get, names }
}

function deformKeys(clip: Json, skin: string, slot: string, key: string) {
  const modern = clip.attachments !== undefined
  let data: unknown = clip.attachments ?? clip.deform ?? clip.ffd
  for (const field of [skin, slot, key]) {
    if (!data || !Object.prototype.hasOwnProperty.call(data, field)) {
      return undefined
    }
    data = object(data)[field]
  }
  return modern ? object(data).deform : data
}

const channels: Record<string, readonly (keyof Pose)[]> = {
  rotate: ['rotation'],
  translate: ['x', 'y'],
  scale: ['scaleX', 'scaleY'],
  shear: ['shearX', 'shearY'],
  translatex: ['x'],
  translatey: ['y'],
  scalex: ['scaleX'],
  scaley: ['scaleY'],
  shearx: ['shearX'],
  sheary: ['shearY'],
}

/** 读取 Spine 3/4 JSON 的皮肤、图块与网格、形变、约束、插槽与动画。 */
export function createSpine2D(data: unknown, resolve: RegionResolver2D, options: RegionRigOptions2D = {}): RegionRig2D {
  const source = object(data)
  const version = object(source.skeleton ?? {}).spine
  const modern = typeof version === 'string' && version.startsWith('4.')
  const skin = skins(source.skins, options.skin)
  const animations = new Map(Object.entries(object(source.animations ?? {})))
  const clip = animations.size || options.animation !== undefined
    ? object(required(animations, options.animation ?? animations.keys().next().value))
    : {}
  const slotTracks = new Map(Object.entries(object(clip.slots ?? {})))
  let duration = 0
  function timeline(value: unknown) {
    const track = keys(value)
    duration = Math.max(duration, track[track.length - 1]?.time ?? 0)
    return track
  }
  const ends = new Set<string>()
  const rig = buildRig(source.bones, source.slots, true, pose, (slot, definition, updates, bones) => {
    const cache = new Map<string, Region>()
    function attachment(value: unknown) {
      if (value === null || value === undefined) {
        return undefined
      }
      const key = name(value)
      const existing = cache.get(key)
      if (existing) {
        return existing
      }
      const entry = skin.get(slot.name, key)
      const { item } = entry
      const type = item.type ?? 'region'
      const path = name(item.path ?? item.name ?? key)
      let result: Region
      if (type === 'path') {
        const count = integer(item.vertexCount, 3)
        const track = timeline(deformKeys(clip, entry.skin, slot.name, key))
        result = {
          path: {
            ...spineVertices(item, count, slot.bone, bones, track, modern),
            closed: item.closed === true,
            constantSpeed: item.constantSpeed !== false,
            lengths: item.lengths === undefined ? undefined : numbers(item.lengths),
          },
        }
      }
      else if (type === 'clipping') {
        const count = integer(item.vertexCount, 3)
        if (count > 256) {
          throw new RangeError('Clipping polygon exceeds 256 vertices')
        }
        const end = item.end ? name(item.end) : undefined
        if (end) {
          ends.add(end)
        }
        const track = timeline(deformKeys(clip, entry.skin, slot.name, key))
        result = { clip: { ...spineVertices(item, count, slot.bone, bones, track, modern), end } }
      }
      else if (type === 'region') {
        const width = item.width === undefined ? undefined : num(item.width)
        const height = item.height === undefined ? undefined : num(item.height)
        result = region(slot.node, resolve(path), pose(item), width, height)
      }
      else if (type === 'mesh' || type === 'weightedmesh' || type === 'skinnedmesh' || type === 'linkedmesh') {
        let parent = entry
        let deform = entry
        const seen = new Set<Json>()
        while (parent.item.parent !== undefined) {
          if (seen.has(parent.item)) {
            throw new RangeError(`Cyclic linked mesh: ${key}`)
          }
          seen.add(parent.item)
          const inherit = deform === parent && parent.item.deform !== false && parent.item.timelines !== false
          parent = skin.get(slot.name, name(parent.item.parent), name(parent.item.skin ?? 'default'))
          if (inherit) {
            deform = parent
          }
        }
        const ffd = timeline(deformKeys(clip, deform.skin, slot.name, deform.key))
        const mesh = spineMesh(parent.item, slot.bone, bones, ffd, modern)
        result = meshRegion(slot, resolve(path), mesh)
      }
      else {
        throw new RangeError(`Unsupported Spine attachment: ${key} (${String(type)})`)
      }
      if (item.color !== undefined && result.sprite) {
        result.color = spineColor(item.color)
        result.sprite.alpha = result.color[3]
      }
      cache.set(key, result)
      return result
    }
    slot.current = attachment(definition.attachment)
    const track = timeline(object(slotTracks.get(slot.name) ?? {}).attachment)
    if (track.length) {
      updates.push(selection(track, slot.current, frame => attachment(frame.name), (region) => {
        slot.current = region
      }))
    }
  })
  for (const end of ends) {
    required(rig.slots, end)
  }
  for (const key of skin.names) {
    required(rig.slots, key)
  }
  for (const key of slotTracks.keys()) {
    required(rig.slots, key)
  }
  for (const [key, tracks] of Object.entries(object(clip.bones ?? {}))) {
    const bone = required(rig.bones, key)
    for (const [kind, frames] of Object.entries(object(tracks))) {
      if (kind === 'inherit') {
        rig.updates.push(selection(timeline(frames), bone.inherit, frame => inheritance(frame, true), (mode) => {
          bone.inherit = mode
        }))
        continue
      }
      const properties = channels[kind]
      if (!Array.isArray(properties)) {
        throw new RangeError(`Unsupported Spine timeline: ${kind}`)
      }
      const track = timeline(frames)
      const absolute = modern || (version === undefined && track.some(key => key.frame.value !== undefined))
      for (const [index, property] of properties.entries()) {
        const fallback = property.startsWith('scale') ? 1 : 0
        const sign = property === 'x' || fallback ? 1 : -1
        const values = track.map(({ frame }) => {
          const value = properties.length === 1 ? frame.value ?? frame.angle : index ? frame.y : frame.x
          return num(value, fallback)
        })
        rig.updates.push(channel({ pose: bone.pose, property, track, values, index, sign, absolute }))
      }
    }
  }
  const constraints = spineConstraints(source, clip, rig.bones, timeline, modern, skin.selected, rig.slots)
  const tracks = spineSlots(source, clip, rig.slots, timeline, modern)
  return rig.playback(duration, options.loop === false ? 1 : 0, constraints, tracks)
}
