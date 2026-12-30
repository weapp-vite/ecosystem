import type { Container2D } from '../../2d'
import type { RigMesh } from './deform'
import type { DrawableSlot } from './rig'
import { shapeClip } from '../../2d/spritePaint'

export interface RigMask extends Pick<RigMesh, 'positions' | 'update'> {
  end?: string
}

/** 将骨架局部多边形逆变换至每个受影响的槽位，避免在祖先缩放后重复计算。 */
function localClip(node: Container2D, positions: Float32Array) {
  return {
    positions,
    clip(ctx: CanvasRenderingContext2D) {
      const p = this.positions
      const c = Math.cos(node.rotation)
      const s = Math.sin(node.rotation)
      ctx.beginPath()
      if (node.scaleX && node.scaleY) {
        for (let i = 0; i < p.length; i += 2) {
          const dx = p[i]! - node.x
          const dy = p[i + 1]! - node.y
          const x = (c * dx + s * dy) / node.scaleX
          const y = (c * dy - s * dx) / node.scaleY
          if (!i) {
            ctx.moveTo(x, y)
          }
          else {
            ctx.lineTo(x, y)
          }
        }
        ctx.closePath()
      }
      ctx.clip()
      ctx.beginPath()
    },
    contains(x: number, y: number) {
      const p = this.positions
      const c = Math.cos(node.rotation)
      const s = Math.sin(node.rotation)
      const px = node.x + c * node.scaleX * x - s * node.scaleY * y
      const py = node.y + s * node.scaleX * x + c * node.scaleY * y
      let inside = false
      for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
        const a = p[i + 1]!
        const b = p[j + 1]!
        if ((a > py) !== (b > py) && px < (p[j]! - p[i]!) * (py - a) / (b - a) + p[i]!) {
          inside = !inside
        }
      }
      return inside
    },
  }
}

export function updateMasks(slots: readonly DrawableSlot[]) {
  let mask: RigMask | undefined
  for (const slot of slots) {
    if (mask) {
      const cached = slot.clip ??= localClip(slot.node, mask.positions)
      cached.positions = mask.positions
      slot.node[shapeClip] = cached
    }
    else if (slot.node[shapeClip]) {
      slot.node[shapeClip] = undefined
    }
    slot.mask = mask
    if (!mask) {
      mask = slot.current?.clip
    }
    if (mask?.end === slot.name) {
      mask = undefined
    }
  }
}

export type LocalClip = ReturnType<typeof localClip>
