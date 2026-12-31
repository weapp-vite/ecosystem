import type { Image2D, SpriteFrameTrim2D } from '../../2d'
import type { RegionResolver2D, RigImage } from './rig'
import { fitsSpriteTrim, isSpriteResolution } from '../../2d/spriteFrame'
import { sourceImageHeight, sourceImageWidth } from '../../imageSize'
import { integer, list, name, num, object, required } from './json'

/** 页名来自导出文件，图像由调用方预先解码。 */
export type RigPageResolver2D = (page: string) => Image2D

function store(index: Map<string, RigImage>, key: string, image: Image2D, x: number, y: number, w: number, h: number, resolution: number, turn: number, trim?: SpriteFrameTrim2D) {
  const rotated = turn === 90 || turn === 270
  const width = rotated ? h : w
  const height = rotated ? w : h
  if (index.has(key) || ![0, 90, 180, 270].includes(turn) || !isSpriteResolution(resolution)
    || !(x >= 0 && y >= 0 && w > 0 && h > 0 && x + width <= sourceImageWidth(image) && y + height <= sourceImageHeight(image))
    || (trim && !fitsSpriteTrim(w, h, trim))) {
    throw new RangeError(`Invalid or duplicate atlas region: ${key}`)
  }
  // 基础精灵只描述顺时针打包。另半周在附件变换中消化，裁边偏移也必须随之翻转。
  const halfTurn = turn >= 180
  const crop = halfTurn && trim
    ? { ...trim, offsetX: trim.originalWidth - w - trim.offsetX, offsetY: trim.originalHeight - h - trim.offsetY }
    : trim
  index.set(key, { image, frame: { x, y, width, height, resolution, rotated, trim: crop }, halfTurn })
}

function values(text: string | undefined, count: number) {
  const fields = text?.split(',')
  if (!fields || fields.length !== count || fields.some(field => !field.trim())) {
    throw new TypeError('Missing or invalid atlas tuple')
  }
  return fields.map(field => integer(Number(field)))
}

/** 兼容 Spine 的 xy/size/orig/offset 和 bounds/offsets 两种图集格式。 */
export function createSpineAtlas2D(text: string, resolve: RigPageResolver2D, resolution = 1): RegionResolver2D {
  const regions = new Map<string, RigImage>()
  const lines = text.trim().split(/\r\n?|\n/).map(line => line.trim())
  let image: Image2D | undefined
  for (let i = 0; i < lines.length;) {
    const line = lines[i++]!
    if (!line) {
      image = undefined
      continue
    }
    const fields = new Map<string, string>()
    while (i < lines.length) {
      const next = lines[i]!
      const split = next.indexOf(':')
      if (split <= 0) {
        break
      }
      fields.set(next.slice(0, split).trim(), next.slice(split + 1).trim())
      i++
    }
    if (!image) {
      image = resolve(line)
      continue
    }
    const xywh = fields.has('bounds') ? values(fields.get('bounds'), 4) : [...values(fields.get('xy'), 2), ...values(fields.get('size'), 2)]
    const w = xywh[2]!
    const h = xywh[3]!
    const trim = fields.has('offsets')
      ? values(fields.get('offsets'), 4)
      : [...(fields.has('offset') ? values(fields.get('offset'), 2) : [0, 0]), ...(fields.has('orig') ? values(fields.get('orig'), 2) : [w, h])]
    const rotation = fields.get('rotate')
    const ccw = rotation === 'true' ? 90 : !rotation || rotation === 'false' ? 0 : Number(rotation)
    store(regions, line, image, xywh[0]!, xywh[1]!, w, h, resolution, (360 - ccw) % 360, {
      offsetX: trim[0]!,
      offsetY: trim[3]! - h - trim[1]!,
      originalWidth: trim[2]!,
      originalHeight: trim[3]!,
    })
  }
  if (!regions.size) {
    throw new RangeError('Missing atlas regions')
  }
  return key => required(regions, key)
}

/** DragonBones TextureAtlas JSON，frameX / frameY 表示未裁边画面的负偏移。 */
export function createDragonBonesAtlas2D(data: unknown, resolve: RigPageResolver2D): RegionResolver2D {
  const regions = new Map<string, RigImage>()
  for (const page of Array.isArray(data) ? list(data) : [object(data)]) {
    const image = resolve(name(page.imagePath))
    const resolution = num(page.scale, 1)
    for (const item of list(page.SubTexture)) {
      const rotated = item.rotated === true || item.rotated === 'true'
      const w = integer(rotated ? item.height : item.width, 1)
      const h = integer(rotated ? item.width : item.height, 1)
      const trim = item.frameWidth === undefined && item.frameHeight === undefined
        ? undefined
        : {
            originalWidth: integer(item.frameWidth, 1),
            originalHeight: integer(item.frameHeight, 1),
            offsetX: -num(item.frameX, 0),
            offsetY: -num(item.frameY, 0),
          }
      store(regions, name(item.name), image, integer(item.x), integer(item.y), w, h, resolution, rotated ? 90 : 0, trim)
    }
  }
  if (!regions.size) {
    throw new RangeError('Missing atlas regions')
  }
  return key => required(regions, key)
}
