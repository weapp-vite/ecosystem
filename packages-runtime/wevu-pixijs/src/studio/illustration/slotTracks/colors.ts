import type { Json } from '../json'
import type { Slot, Update } from '../rig'
import type { Key } from '../timeline'
import { num, object } from '../json'
import { numberTrack } from '../timeline'

type Rgba = [number, number, number, number]

function clamp(value: number) {
  return Math.min(1, Math.max(0, value))
}

/** Spine 槽位和附件共用的十六进制颜色，省略透明度时不透明。 */
export function spineColor(value: unknown): Rgba {
  if (value === undefined) {
    return [1, 1, 1, 1]
  }
  if (typeof value !== 'string' || !/^[\da-f]{6}(?:[\da-f]{2})?$/i.test(value)) {
    throw new RangeError('Invalid Spine color')
  }
  const bits = Number.parseInt(value, 16)
  const rgb = value.length === 8 ? bits >>> 8 : bits
  return [(rgb >>> 16) / 255, ((rgb >>> 8) & 255) / 255, (rgb & 255) / 255, value.length === 8 ? (bits & 255) / 255 : 1]
}

function rgbTrack(target: Slot['tint'], keys: Key[], colors: Rgba[], modern: boolean, start: number, duration?: number): Update {
  const channels = target.map((setup, i) => numberTrack(keys, colors.map(color => color[i]!), setup, modern, start + i, duration))
  return (time, last) => {
    for (let i = 0; i < 3; i++) {
      target[i] = clamp(channels[i]!(time, last))
    }
  }
}

/** Spine 的亮色、暗色和透明度都是绝对值，独立 RGB 轨不覆盖透明度。 */
export function spineColors(slot: Slot, setup: Json, tracks: Json, timeline: (data: unknown) => Key[], modern: boolean, updates: Update[]) {
  const [r, g, b, a] = spineColor(setup.color)
  slot.tint[0] = r
  slot.tint[1] = g
  slot.tint[2] = b
  slot.node.alpha = a
  if (setup.dark !== undefined) {
    const [r, g, b] = spineColor(setup.dark)
    slot.dark = [r, g, b]
  }
  for (const [kind, data] of Object.entries(tracks)) {
    if (kind === 'alpha') {
      const keys = timeline(data)
      const alpha = numberTrack(keys, keys.map(k => num(k.frame.value, 0)), a, modern)
      updates.push((time, last) => {
        slot.node.alpha = clamp(alpha(time, last))
      })
      continue
    }
    const two = kind === 'twoColor' || kind === 'rgba2' || kind === 'rgb2'
    if (!two && kind !== 'color' && kind !== 'rgba' && kind !== 'rgb') {
      continue
    }
    const keys = timeline(data)
    const colors = keys.map(({ frame }) => spineColor(two ? frame.light : frame.color))
    const hasAlpha = kind !== 'rgb' && kind !== 'rgb2'
    updates.push(rgbTrack(slot.tint, keys, colors, modern, 0))
    if (hasAlpha) {
      const alpha = numberTrack(keys, colors.map(color => color[3]), a, modern, 3)
      updates.push((time, last) => {
        slot.node.alpha = clamp(alpha(time, last))
      })
    }
    if (two) {
      slot.dark ??= [0, 0, 0]
      updates.push(rgbTrack(slot.dark, keys, keys.map(k => spineColor(k.frame.dark)), modern, hasAlpha ? 4 : 3))
    }
  }
}

function transform(value: unknown) {
  const color = object(value ?? {})
  const multipliers: Rgba = [num(color.rM, 100) / 100, num(color.gM, 100) / 100, num(color.bM, 100) / 100, num(color.aM, 100) / 100]
  const offsets: Rgba = [num(color.rO, 0) / 255, num(color.gO, 0) / 255, num(color.bO, 0) / 255, num(color.aO, 0) / 255]
  return { multipliers, offsets }
}

/** DragonBones 先应用颜色变换，再乘独立的槽位透明度；偏移量保留符号。 */
export function dragonColors(slot: Slot, setup: Json, colors: Key[], opacity: Key[], duration: number, updates: Update[]) {
  const color = setup.color ?? setup.colorTransform
  const initialAlpha = num(setup.alpha, 1)
  if (color === undefined && !colors.length && !opacity.length) {
    slot.node.alpha = clamp(initialAlpha)
    return
  }
  const base = transform(color)
  for (let i = 0; i < 3; i++) {
    slot.tint[i] = clamp(base.multipliers[i]!)
  }
  function applyAlpha(multiplier: number, opacity: number) {
    // 有透明度偏移时必须在纹理像素上先乘后加，不能把乘数合并进节点。
    const additive = slot.offset?.[3]
    slot.alphaMultiplier = additive ? clamp(multiplier) : 1
    slot.node.alpha = clamp(opacity) * (additive ? 1 : clamp(multiplier))
  }
  if (!colors.length && !opacity.length) {
    if (base.offsets.some(Boolean)) {
      slot.offset = base.offsets
    }
    applyAlpha(base.multipliers[3], initialAlpha)
    return
  }
  const values = colors.map(({ frame }) => transform(frame.color ?? frame.colorTransform ?? frame.value))
  const alpha = numberTrack(opacity, opacity.map(k => num(k.frame.value, 1)), initialAlpha, false, 0, duration)
  const multiplier = numberTrack(colors, values.map(v => v.multipliers[3]), base.multipliers[3], false, 0, duration)
  const offsets = base.offsets.some(Boolean) || values.some(v => v.offsets.some(Boolean))
    ? base.offsets.map((setup, i) => numberTrack(colors, values.map(v => v.offsets[i]!), setup, false, 0, duration))
    : undefined
  if (offsets) {
    slot.offset = base.offsets
  }
  if (colors.length) {
    updates.push(rgbTrack(slot.tint, colors, values.map(v => v.multipliers), false, 0, duration))
  }
  updates.push((time, last) => {
    if (offsets) {
      for (let i = 0; i < 4; i++) {
        slot.offset![i] = offsets[i]!(time, last)
      }
    }
    applyAlpha(multiplier(time, last), alpha(time, last))
  })
}
