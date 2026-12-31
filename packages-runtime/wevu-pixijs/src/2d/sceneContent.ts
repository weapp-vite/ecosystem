import type { Node2D } from './index'
import { sourceImageHeight, sourceImageWidth } from '../imageSize'
import { Container2D, Path2DNode, Polygon2D, Rect2D, Sprite2D } from './index'
import { shapeClip, spritePaint } from './spritePaint'

/** 对外保持普通可变节点，不改写用户对象、不安装代理。只在缓存和复杂图元上记录影响绘制的字段。 */
export class SceneContent {
  private readonly values: unknown[] = []
  private index = 0
  private saving = false
  private changed = false

  private field(value: unknown) {
    const i = this.index++
    if (!Object.is(value, this.values[i])) {
      this.changed = true
      if (this.saving) {
        this.values[i] = value
      }
    }
  }

  check(n: Node2D, save = false) {
    this.index = 0
    this.saving = save
    this.changed = false
    if (n instanceof Container2D) {
      const clip = n.clipRect
      this.field(n[shapeClip])
      this.field(clip?.x)
      this.field(clip?.y)
      this.field(clip?.width)
      this.field(clip?.height)
    }
    else if (n instanceof Rect2D) {
      this.field(n.width)
      this.field(n.height)
      this.field(n.color)
      this.field(n.cornerRadius)
    }
    else if (n instanceof Sprite2D) {
      this.field(n.image)
      if (n.slice || n[spritePaint]) {
        this.field('version' in n.image ? n.image.version : undefined)
      }
      this.field(sourceImageWidth(n.image))
      this.field(sourceImageHeight(n.image))
      this.field(n.width)
      this.field(n.height)
      this.field(n.frame)
      this.field(n.anchorX)
      this.field(n.anchorY)
      this.field(n.slice)
      this.field(n[spritePaint])
    }
    else if (n instanceof Polygon2D) {
      this.field(n.color)
      for (const point of n.points) {
        this.field(point)
      }
    }
    else if (n instanceof Path2DNode) {
      this.field(n.path)
      this.field('version' in n.path ? n.path.version : undefined)
      this.field(n.fill)
      this.field(n.fillRule)
      this.field(n.stroke)
      this.field(n.lineWidth)
    }
    else {
      this.field(n.text)
      this.field(n.font)
      this.field(n.color)
      this.field(n.align)
      this.field(n.baseline)
      this.field(n.lineHeight)
      this.field(n.maxWidth)
    }
    if (this.values.length !== this.index) {
      this.changed = true
      if (save) {
        this.values.length = this.index
      }
    }
    return this.changed
  }
}
