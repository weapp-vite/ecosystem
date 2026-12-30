import type { PbrTexture } from '../light'

type Sampler = NonNullable<PbrTexture['sampler']>

function wrap(value?: number) {
  return value === undefined || value === 33071 || value === 10497 || value === 33648
}

function filter(value?: number, mipmaps = false) {
  return value === undefined || value === 9728 || value === 9729
    || (mipmaps && value >= 9984 && value <= 9987 && Number.isInteger(value))
}

export function checkSampler(value: Partial<Record<keyof Sampler, number>>): asserts value is Sampler {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !wrap(value.wrapS) || !wrap(value.wrapT)
    || !filter(value.magFilter) || !filter(value.minFilter, true)) {
    throw new TypeError('Invalid PBR texture sampler')
  }
}

// 放大时最多越界一个像素；镜像重复与夹取的边缘像素相同。
function edge(index: number, size: number, mode?: number) {
  if (index < 0) {
    return mode === 10497 ? size - 1 : 0
  }
  return index < size ? index : mode === 10497 ? 0 : size - 1
}

/** WebGL1 的重复或多级过滤要求两轴均为二次幂。按放大过滤器重采样，保留原图与采样参数。 */
export function prepareTexture(source: PbrTexture, limit: number, webgl2: boolean): PbrTexture {
  const { width, height, pixels, sampler } = source
  if (!(Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0
    && width <= limit && height <= limit && pixels instanceof Uint8Array && pixels.byteLength === 4 * width * height)) {
    throw new RangeError('Invalid PBR RGBA8 texture')
  }
  if (sampler === undefined) {
    return source
  }
  checkSampler(sampler)
  const { wrapS = 33071, wrapT = 33071, minFilter = 9729, magFilter } = sampler
  if (webgl2 || (wrapS === 33071 && wrapT === 33071 && minFilter < 9984)) {
    return source
  }
  const w = 2 ** Math.ceil(Math.log2(width))
  const h = 2 ** Math.ceil(Math.log2(height))
  if (w === width && h === height) {
    return source
  }
  if (w > limit || h > limit) {
    throw new RangeError('PBR power-of-two texture exceeds WebGL size limit')
  }
  const out = new Uint8Array(w * h * 4)
  const dx = width / w
  const dy = height / h
  let p = 0
  for (let y = 0; y < h; y++) {
    const v = (y + 0.5) * dy
    if (magFilter === 9728) {
      const row = Math.floor(v) * width
      for (let x = 0; x < w; x++) {
        const i = (row + Math.floor((x + 0.5) * dx)) * 4
        for (let c = 0; c < 4; c++) {
          out[p++] = pixels[i + c]!
        }
      }
      continue
    }
    const j = Math.floor(v - 0.5)
    const fy = v - 0.5 - j
    const top = edge(j, height, wrapT) * width * 4
    const bottom = edge(j + 1, height, wrapT) * width * 4
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) * dx - 0.5
      const i = Math.floor(u)
      const fx = u - i
      const left = edge(i, width, wrapS) * 4
      const right = edge(i + 1, width, wrapS) * 4
      for (let c = 0; c < 4; c++) {
        const a = pixels[top + left + c]! * (1 - fx) + pixels[top + right + c]! * fx
        const b = pixels[bottom + left + c]! * (1 - fx) + pixels[bottom + right + c]! * fx
        out[p++] = Math.round(a * (1 - fy) + b * fy)
      }
    }
  }
  return { width: w, height: h, pixels: out, sampler }
}
