import { FAR, NEAR } from '../3d/matrices'

export const reflectionSteps = 48
export const ambientSamples = 24
export const volumeSteps = 24

// 与 CinemaTarget 共用右上为正的 UV 和线性深度；眼空间 +Z 指向镜头前方。
export function screenSpaceFragment() {
  return `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
precision highp sampler2D;
#else
precision mediump float;
precision mediump sampler2D;
#endif
varying vec2 vUV;
uniform sampler2D uColor, uDepth;
uniform vec2 uPixel;
uniform vec3 uLens, uOcclusion;
uniform vec4 uReflection, uVolume, uMedium;

float depthAt(vec2 uv) {
  vec3 d = texture2D(uDepth, uv).rgb;
  return ${FAR}.0 * (d.r + (d.g + d.b / 255.0) / 255.0);
}
vec3 unproject(vec2 uv) {
  return vec3((uv - 0.5) * uLens.xy, 1.0);
}
vec2 projectUV(vec3 point) {
  return point.xy / point.z / uLens.xy + 0.5;
}
bool inside(vec2 uv) {
  return all(lessThan(abs(uv - 0.5), vec2(0.5)));
}
// 深度断层取较平坦的一侧，避免远处背景将轮廓法线拉向相机。
vec3 tangentAt(vec3 p, vec2 uv, vec2 stepUV) {
  float a = depthAt(uv + stepUV) - p.z;
  float b = p.z - depthAt(uv - stepUV);
  float dz = abs(a) < abs(b) ? a : b;
  float other = abs(a) < abs(b) ? p.z + a : p.z - b;
  return normalize(unproject(uv) * dz + vec3(stepUV * uLens.xy * other, 0.0));
}
float ambient(vec3 p, vec2 uv, vec3 normal) {
  vec2 dir = vec2(1.0, 0.0);
  float total = 0.0;
  for (int i = 0; i < ${ambientSamples}; ++i) {
    if (float(i) >= uOcclusion.z) break;
    float radius = uOcclusion.x * (float(i) + 1.0) / uOcclusion.z;
    vec2 offset = dir * (radius / p.z) / uLens.xy;
    vec2 sampleUV = uv + floor(offset / uPixel + 0.5) * uPixel;
    if (inside(sampleUV)) {
      float z = depthAt(sampleUV);
      if (abs(z - p.z) < uOcclusion.x && z < ${FAR}.0) {
        vec3 delta = unproject(sampleUV) * z - p;
        float dist = length(delta);
        float cosine = dot(normal, delta) / max(0.0001, dist);
        total += max(0.0, cosine - 0.06) * (1.0 - smoothstep(0.0, uOcclusion.x, dist));
      }
    }
    dir = mat2(-0.737369, 0.675490, -0.675490, -0.737369) * dir;
  }
  return max(0.0, 1.0 - total * uOcclusion.y / uOcclusion.z);
}
// 从表面外侧出发，仅接受从前向后穿越的首次交点；二分后仍超出厚度则视为遮挡边缘。
vec3 reflection(vec3 p, vec3 normal, vec3 base) {
  vec3 stride = reflect(normalize(p), normal) * (uReflection.y / uReflection.w);
  vec3 previous = p + normal * (p.z * uPixel.y * 0.5);
  for (int i = 0; i < ${reflectionSteps}; ++i) {
    if (float(i) >= uReflection.w) break;
    vec3 point = previous + stride;
    if (point.z <= ${NEAR} || point.z >= ${FAR}.0) break;
    vec2 uv = projectUV(point);
    if (!inside(uv)) break;
    if (point.z >= depthAt(uv)) {
      for (int j = 0; j < 4; ++j) {
        vec3 mid = (previous + point) * 0.5;
        if (mid.z >= depthAt(projectUV(mid))) point = mid;
        else previous = mid;
      }
      uv = projectUV(point);
      if (point.z - depthAt(uv) <= uReflection.z) {
        vec2 edge = min(uv, 1.0 - uv);
        float fade = smoothstep(0.0, 0.06, min(edge.x, edge.y));
        return mix(base, texture2D(uColor, uv).rgb, fade * uReflection.x);
      }
      break;
    }
    previous = point;
  }
  return base;
}
// 体积内每个散射点沿入射光线再查深度；视野之外没有可用的遮挡信息。
float visible(vec3 point) {
  for (int j = 1; j <= 4; ++j) {
    vec3 probe = mix(point, uVolume.xyz, float(j) * 0.2);
    if (probe.z <= ${NEAR}) break;
    vec2 uv = projectUV(probe);
    if (!inside(uv)) break;
    if (depthAt(uv) < probe.z * (1.0 - uPixel.y)) return 0.0;
  }
  return 1.0;
}
// 视线与点光球求交，前端裁到近面，后端裁到首个实体。按步长积分单次散射与透射率。
float scatter(vec3 ray, float z) {
  vec3 dir = normalize(ray);
  float center = dot(dir, uVolume.xyz);
  vec3 offset = (dir * center - uVolume.xyz) / uVolume.w;
  float d2 = dot(offset, offset);
  if (d2 >= 1.0) return 0.0;
  float span = uVolume.w * sqrt(1.0 - d2);
  float start = max(center - span, ${NEAR} / dir.z);
  float end = min(center + span, z / dir.z);
  if (end <= start) return 0.0;
  float stride = (end - start) / uLens.z;
  float transmission = exp(-uMedium.w * stride);
  float weight = 1.0 - transmission;
  float sum = 0.0;
  for (int i = 0; i < ${volumeSteps}; ++i) {
    if (float(i) >= uLens.z) break;
    float t = start + stride * (float(i) + 0.5);
    float a = (t - center) / uVolume.w;
    float falloff = max(0.0, 1.0 - d2 - a * a);
    sum += visible(dir * t) * falloff * falloff * weight;
    weight *= transmission;
  }
  return sum;
}
void main() {
  vec4 color = texture2D(uColor, vUV);
  vec2 uv = (floor(vUV / uPixel) + 0.5) * uPixel;
  float z = depthAt(uv);
  vec3 ray = unproject(uv);
  if (z < ${FAR}.0 && (uReflection.x > 0.0 || uOcclusion.y > 0.0)) {
    vec3 p = ray * z;
    vec3 dx = tangentAt(p, uv, vec2(uPixel.x, 0.0));
    vec3 dy = tangentAt(p, uv, vec2(0.0, uPixel.y));
    vec3 normal = normalize(cross(dy, dx));
    if (uOcclusion.y > 0.0) color.rgb *= ambient(p, uv, normal);
    if (uReflection.x > 0.0) color.rgb = reflection(p, normal, color.rgb);
  }
  if (uMedium.w > 0.0) color.rgb += uMedium.rgb * scatter(ray, z);
  gl_FragColor = color;
}`
}
