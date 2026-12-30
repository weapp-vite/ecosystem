import type { DragonSlots } from './dragonTracks'
import type { Json } from './json'
import type { Slot, Update } from './rig'
import type { RigEvent2D } from './slotTracks/events'
import type { Key } from './timeline'
import { compiled } from './dragonTracks'
import { list, name, num, object, required } from './json'
import { dragonColors, spineColors } from './slotTracks/colors'
import { spineEvents } from './slotTracks/events'
import { drawOrder } from './slotTracks/order'
import { numberTrack } from './timeline'

export type { RigEvent2D } from './slotTracks/events'

export interface RigSlotTracks {
  readonly update: Update
  readonly events: readonly RigEvent2D[]
}

type Timeline = (data: unknown) => Key[]

// DragonBones 的数值编号和名称指向同一组混合模式。Canvas 无法直接表达反相和减色。
const blends = ['normal', 'add', 'alpha', 'darken', 'difference', 'erase', 'hardlight', 'invert', 'layer', 'lighten', 'multiply', 'overlay', 'screen', 'subtract']

function blendMode(value: unknown): GlobalCompositeOperation | undefined {
  if (value === undefined) {
    return undefined
  }
  const mode = typeof value === 'number' ? blends[value] : name(value).toLowerCase()
  switch (mode) {
    case 'normal':
    case 'layer': return 'source-over'
    case 'additive':
    case 'add': return 'lighter'
    case 'alpha': return 'destination-in'
    case 'erase': return 'destination-out'
    case 'hardlight': return 'hard-light'
    case 'darken':
    case 'difference':
    case 'lighten':
    case 'multiply':
    case 'overlay':
    case 'screen': return mode
    default: throw new RangeError(`Unsupported slot blend mode: ${value}`)
  }
}

function compile(updates: Update[], events: RigEvent2D[]): RigSlotTracks {
  return {
    events,
    update(time, last) {
      for (const apply of updates) {
        apply(time, last)
      }
    },
  }
}

/** 编译 Spine 3/4 槽位的颜色、绘制次序和片段事件。 */
export function spineSlots(source: Json, clip: Json, slots: Map<string, Slot>, timeline: Timeline, modern: boolean): RigSlotTracks {
  const updates: Update[] = []
  const tracks = new Map(Object.entries(object(clip.slots ?? {})))
  for (const setup of list(source.slots)) {
    const slot = required(slots, setup.name)
    slot.node.blendMode = blendMode(setup.blend)
    spineColors(slot, setup, object(tracks.get(slot.name) ?? {}), timeline, modern, updates)
  }
  drawOrder(slots, timeline(clip.drawOrder ?? clip.draworder), false, updates)
  return compile(updates, spineEvents(source, clip, timeline))
}

/** 对已归一化的插槽轨应用颜色、层级透明度和绘制顺序。 */
export function dragonSlots(armature: Json, slots: Map<string, Slot>, { slots: tracks, order, duration, events }: DragonSlots): RigSlotTracks {
  const updates: Update[] = []
  const layers = new Map<Slot, (time: number, last: boolean) => number>()
  for (const setup of list(armature.slot)) {
    const slot = required(slots, setup.name)
    const track = tracks.get(slot.name)
    slot.node.blendMode = blendMode(setup.blendMode)
    const color = compiled(track?.colorFrame)
    const opacity = compiled(track?.alphaFrame)
    dragonColors(slot, setup, color, opacity, duration, updates)
    if (slot.bone.alpha !== undefined) {
      const initial = slot.node.alpha
      updates.push(() => {
        slot.node.alpha = (color.length || opacity.length ? slot.node.alpha : initial) * slot.bone.worldAlpha!
      })
    }
    if (setup.zIndex !== undefined || track?.zIndexFrame !== undefined) {
      const keys = compiled(track?.zIndexFrame)
      layers.set(slot, numberTrack(keys, keys.map(k => num(k.frame.value, 0)), num(setup.zIndex, 0), false, 0, duration))
    }
  }
  drawOrder(slots, order, true, updates, layers)
  return compile(updates, events)
}
