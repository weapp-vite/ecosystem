import type { Texture2D } from '../effects'
import type { ShaderFilter2D } from './customFilter'
import type { ClipRect2D } from './index'
import { createTextureFilter } from './customFilter'

/** 坐标原点均为左上角。保留参数引用，可逐帧修改；更改第二张图或参数后须省略 dirty 全量重绘。 */
export interface CompositeOptions2D {
  /** 第二张图映射到的局部矩形，单位为主输入像素，默认铺满主输入。允许伸到画面外。 */
  rect?: ClipRect2D
  /** 第二张图内的整数像素选区，默认整图；线性采样不会串到相邻图块。 */
  frame?: ClipRect2D
  /** 将局部矩形变换到主输入的可逆仿射矩阵，顺序同 Canvas 的 [a, b, c, d, tx, ty]。 */
  transform?: readonly [number, number, number, number, number, number] | Float32Array
}

export interface MaskFilterOptions2D extends CompositeOptions2D {
  /** 默认取透明度。亮度使用预乘 RGB 的 Rec.709 权重，透明黑不透光。 */
  channel?: 'alpha' | 'luminance'
  /** 反转覆盖率，包括矩形外原本为零的区域。 */
  invert?: boolean
}

export type BlendMode2D = 'multiply' | 'screen' | 'overlay' | 'darken' | 'lighten' | 'difference'

export interface BlendFilterOptions2D extends CompositeOptions2D {
  /** 创建时选定混合模式。主输入是底图，第二张图是上层。 */
  readonly mode: BlendMode2D
  /** 上层不透明度，范围 0–1，默认 1。 */
  opacity?: number
}

const sampling = `
uniform sampler2D uOther;
uniform mat3 uInverse;
uniform vec4 uFrame;
uniform vec2 uHalfTexel;
vec4 layerAt(){
  vec2 p = (uInverse * vec3(vUV, 1.0)).xy;
  if (p.x < 0.0 || p.y < 0.0 || p.x >= 1.0 || p.y >= 1.0) return vec4(0.0);
  vec2 offset = clamp(p * uFrame.zw, uHalfTexel, uFrame.zw - uHalfTexel);
  return texture2D(uOther, uFrame.xy + offset);
}
`
const identity = [1, 0, 0, 1, 0, 0] as const

function composite(texture: Texture2D, options: CompositeOptions2D, fragment: string, uniforms: ShaderFilter2D['uniforms'], update: () => void) {
  const inverse = new Float32Array(9)
  inverse[8] = 1
  const frame = new Float32Array(4)
  const half = new Float32Array(2)
  uniforms.uInverse = inverse
  uniforms.uFrame = frame
  uniforms.uHalfTexel = half

  function prepare(width: number, height: number, tw: number, th: number) {
    const rect = options.rect
    const x = rect?.x ?? 0
    const y = rect?.y ?? 0
    const w = rect ? rect.width : width
    const h = rect ? rect.height : height
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
      throw new RangeError('Expected a finite positive composite rectangle')
    }
    const m = options.transform ?? identity
    const a = m[0]!
    const b = m[1]!
    const c = m[2]!
    const d = m[3]!
    const tx = m[4]!
    const ty = m[5]!
    const det = a * d - b * c
    if (m.length !== 6 || !Number.isFinite(det) || !det || !m.every(Number.isFinite)) {
      throw new RangeError('Expected an invertible 2D transform')
    }
    // 把主输入 UV 直接变换为局部矩形内的归一化坐标，避免片元着色器做矩阵求逆。
    inverse[0] = d * width / det / w
    inverse[1] = -b * width / det / h
    inverse[3] = -c * height / det / w
    inverse[4] = a * height / det / h
    inverse[6] = ((c * ty - d * tx) / det - x) / w
    inverse[7] = ((b * tx - a * ty) / det - y) / h

    const crop = options.frame
    const fx = crop?.x ?? 0
    const fy = crop?.y ?? 0
    const fw = crop ? crop.width : tw
    const fh = crop ? crop.height : th
    if (!Number.isInteger(fx) || !Number.isInteger(fy) || !Number.isInteger(fw) || !Number.isInteger(fh)
      || fx < 0 || fy < 0 || fw <= 0 || fh <= 0 || fx + fw > tw || fy + fh > th) {
      throw new RangeError('Composite frame exceeds texture bounds')
    }
    frame[0] = fx / tw
    frame[1] = fy / th
    frame[2] = fw / tw
    frame[3] = fh / th
    half[0] = 0.5 / tw
    half[1] = 0.5 / th
    update()
  }
  prepare(1, 1, texture.width, texture.height)
  return createTextureFilter(texture, sampling + fragment, uniforms, prepare)
}

/** 创建单遍 GPU 遮罩。纹理来自当前场景的 texture 或当前管线，归原创建者管理。 */
export function createMaskFilter2D(texture: Texture2D, options: MaskFilterOptions2D = {}): ShaderFilter2D {
  const weights = new Float32Array(4)
  const uniforms = { uWeights: weights, uInvert: 0 }
  return composite(texture, options, `
uniform vec4 uWeights;
uniform float uInvert;
vec4 shadeColor(vec4 src){
  float coverage = dot(layerAt(), uWeights);
  return src * mix(coverage, 1.0 - coverage, uInvert);
}`, uniforms, () => {
    const channel = options.channel ?? 'alpha'
    if (channel !== 'alpha' && channel !== 'luminance') {
      throw new RangeError('Unknown mask channel')
    }
    const luma = channel === 'luminance'
    weights[0] = luma ? 0.2126 : 0
    weights[1] = luma ? 0.7152 : 0
    weights[2] = luma ? 0.0722 : 0
    weights[3] = luma ? 0 : 1
    uniforms.uInvert = options.invert ? 1 : 0
  })
}

// 仅在两层交叠部分使用混合函数。将两层透明度乘入表达式，无需反预乘或处理除零。
const overlap = {
  multiply: 'base.rgb * top.rgb',
  screen: 'bottomPart + topPart - base.rgb * top.rgb',
  overlay: `mix(2.0 * base.rgb * top.rgb,
    vec3(base.a * top.a) - 2.0 * (base.a - base.rgb) * (top.a - top.rgb),
    step(vec3(0.5 * base.a), base.rgb))`,
  darken: 'min(bottomPart, topPart)',
  lighten: 'max(bottomPart, topPart)',
  difference: 'abs(bottomPart - topPart)',
}

/** 将第二张图以指定模式叠加到主输入上，保留未交叠部分。输入输出均为预乘 RGBA。 */
export function createBlendFilter2D(texture: Texture2D, options: BlendFilterOptions2D): ShaderFilter2D {
  if (!Object.prototype.hasOwnProperty.call(overlap, options.mode)) {
    throw new RangeError('Unknown layer blend mode')
  }
  const uniforms = { uOpacity: 1 }
  return composite(texture, options, `
uniform float uOpacity;
vec4 shadeColor(vec4 base){
  vec4 top = layerAt() * uOpacity;
  vec3 bottomPart = base.rgb * top.a;
  vec3 topPart = top.rgb * base.a;
  vec3 mixed = ${overlap[options.mode]};
  return vec4(base.rgb * (1.0 - top.a) + top.rgb * (1.0 - base.a) + mixed,
              base.a + top.a * (1.0 - base.a));
}`, uniforms, () => {
    const opacity = options.opacity ?? 1
    if (!Number.isFinite(opacity) || opacity < 0 || opacity > 1) {
      throw new RangeError('Expected layer opacity in [0, 1]')
    }
    uniforms.uOpacity = opacity
  })
}
