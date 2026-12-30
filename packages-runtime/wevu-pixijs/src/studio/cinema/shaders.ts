import { FAR } from '../../3d/matrices'
import { depthMain } from '../light/shaders'

const precision = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
precision highp sampler2D;
#else
precision mediump float;
precision mediump sampler2D;
#endif
`

// 透视投影下 clip.w 即正向眼空间距离；用 255 进制拆分，避免远平面附近非线性 Z 的精度损失。
export const linearDepth = `${precision}${depthMain}
  float d = min(1.0, 1.0 / (${FAR}.0 * gl_FragCoord.w));
  float g = fract(d * 255.0);
  float b = fract(g * 255.0);
  gl_FragColor = vec4(d - g / 255.0, g - b / 255.0, b, 1.0);
}`

const uv = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
varying highp vec2 vUV;
#else
varying mediump vec2 vUV;
#endif
`
export const screenVertex = `${uv}
attribute vec2 aPosition;
void main() {
  vUV = aPosition * 0.5 + 0.5;
  gl_Position = vec4(aPosition, 0.0, 1.0);
}`

const screen = `${precision}${uv}
uniform sampler2D uColor, uAux;
uniform vec2 uPixel;
uniform vec3 uParams;
float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
float depthAt(vec2 p) {
  vec3 d = texture2D(uAux, p).rgb;
  return ${FAR}.0 * (d.r + (d.g + d.b / 255.0) / 255.0);
}
`

// 半分辨率横向提取亮部；纵向卷积时直接合成全分辨率原图。
function bloom(horizontal: boolean) {
  return `${screen}
void main() {
  vec2 strideUV = ${horizontal ? 'vec2(uPixel.x, 0.0)' : 'vec2(0.0, uPixel.y)'} * (uParams.x * 0.25);
  vec3 sum = vec3(0.0);
  for (int i = -4; i <= 4; ++i) {
    float k = float(i);
    vec3 c = texture2D(${horizontal ? 'uColor' : 'uAux'}, vUV + k * strideUV).rgb;
    ${horizontal ? 'c *= smoothstep(uParams.y, uParams.y + 0.1, luma(c));' : ''}
    sum += c * exp(-k * k * 0.125);
  }
  vec3 glow = sum / 4.89803;
  ${horizontal ? '' : 'glow = texture2D(uColor, vUV).rgb + glow * uParams.y;'}
  gl_FragColor = vec4(glow, 1.0);
}`
}

// 根据四角亮度沿边缘搜索；跨出局部亮度范围时回退到较短的采样线。
const fxaa = `${screen}
void main() {
  vec4 center = texture2D(uColor, vUV);
  float a = luma(texture2D(uColor, vUV - uPixel).rgb);
  float b = luma(texture2D(uColor, vUV + vec2(uPixel.x, -uPixel.y)).rgb);
  float c = luma(texture2D(uColor, vUV + vec2(-uPixel.x, uPixel.y)).rgb);
  float d = luma(texture2D(uColor, vUV + uPixel).rgb);
  float mid = luma(center.rgb);
  float lo = min(mid, min(min(a,b), min(c,d)));
  float hi = max(mid, max(max(a,b), max(c,d)));
  if (hi - lo < max(0.03125, hi * 0.125)) {
    gl_FragColor = center;
    return;
  }
  vec2 dir = vec2(c + d - a - b, a + c - b - d);
  float reduce = max((a + b + c + d) * 0.03125, 0.0078125);
  dir = clamp(dir / (min(abs(dir.x), abs(dir.y)) + reduce), -8.0, 8.0) * uPixel;
  vec3 inner = 0.5 * (texture2D(uColor, vUV - dir / 6.0).rgb + texture2D(uColor, vUV + dir / 6.0).rgb);
  vec3 outer = 0.5 * inner + 0.25 * (texture2D(uColor, vUV - dir * 0.5).rgb + texture2D(uColor, vUV + dir * 0.5).rgb);
  float value = luma(outer);
  gl_FragColor = vec4(value < lo || value > hi ? inner : outer, 1.0);
}`

// 黄金角圆盘。前景清晰的像素不应被背景模糊核拖出轮廓。
const disk = `
const mat2 turn = mat2(-0.737369, 0.675490, -0.675490, -0.737369);
`
const dof = `${screen}${disk}
float blur(float z) {
  return smoothstep(0.0, uParams.y, abs(z - uParams.x));
}
void main() {
  float z = depthAt(vUV);
  float radius = blur(z) * uParams.z;
  vec3 sum = texture2D(uColor, vUV).rgb;
  float weight = 1.0;
  if (radius > 0.4) {
    vec2 dir = vec2(radius, 0.0);
    for (int i = 0; i < 20; ++i) {
      float r = sqrt((float(i) + 0.5) / 20.0);
      vec2 p = vUV + dir * uPixel * r;
      float other = depthAt(p);
      float w = other < z ? smoothstep(0.0, r, blur(other)) : 1.0;
      sum += texture2D(uColor, p).rgb * w;
      weight += w;
      dir = turn * dir;
    }
  }
  gl_FragColor = vec4(sum / weight, 1.0);
}`

// 用深度反投影视空间位置；取跳变较小的一侧推导法线，按半球夹角和三维距离衰减。
const ssao = `${screen}${disk}
vec3 offsetAt(vec2 offset, vec2 ray, vec2 scale, float z) {
  float other = depthAt(vUV + offset);
  return vec3(ray * (other - z) + offset * scale * other, z - other);
}
vec3 tangentAt(vec2 stepUV, vec2 ray, vec2 scale, float z) {
  vec3 a = offsetAt(stepUV, ray, scale, z);
  vec3 b = -offsetAt(-stepUV, ray, scale, z);
  return normalize(abs(a.z) < abs(b.z) ? a : b);
}
void main() {
  float z = depthAt(vUV);
  vec4 color = texture2D(uColor, vUV);
  if (z >= ${FAR}.0) {
    gl_FragColor = color;
    return;
  }
  vec2 scale = vec2(uPixel.y / uPixel.x, 1.0) * uParams.z;
  vec2 ray = (vUV - 0.5) * scale;
  vec3 dx = tangentAt(vec2(uPixel.x, 0.0), ray, scale, z);
  vec3 dy = tangentAt(vec2(0.0, uPixel.y), ray, scale, z);
  vec3 normal = normalize(cross(dx, dy));
  vec2 dir = vec2(uParams.x / z, 0.0);
  float sum = 0.0;
  for (int i = 0; i < 16; ++i) {
    vec2 offset = dir * ((float(i) + 1.0) / 16.0) / scale;
    offset = floor(offset / uPixel + 0.5) * uPixel;
    offset = clamp(vUV + offset, uPixel * 0.5, 1.0 - uPixel * 0.5) - vUV;
    vec3 delta = offsetAt(offset, ray, scale, z);
    float dist = length(delta);
    float horizon = max(0.0, dot(normal, delta) / max(dist, 0.0001) - 0.08);
    sum += horizon * (1.0 - smoothstep(0.0, uParams.x, dist));
    dir = turn * dir;
  }
  gl_FragColor = vec4(color.rgb * max(0.0, 1.0 - sum * uParams.y / 16.0), 1.0);
}`

export const fragments = {
  copy: `${screen}void main() { gl_FragColor = texture2D(uColor, vUV); }`,
  bright: bloom(true),
  bloom: bloom(false),
  fxaa,
  dof,
  ssao,
}
