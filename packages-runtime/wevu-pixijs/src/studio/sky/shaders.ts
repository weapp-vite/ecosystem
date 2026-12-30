import { analyticContribution, analyticEnvironment, displayColor, precision } from '../light/shaders'
import { filterHeight, filterWidth, roughSteps } from './map'

// 一个采样器容纳背景、反射和辐照度。纬度限在像素中心，避免相邻层跨行混色。
const panorama = `
uniform sampler2D uPanorama;
uniform vec4 uAtlas;
vec2 angles(vec3 d) {
  float azimuth = dot(d.xz, d.xz) > 0.0 ? atan(d.z, d.x) : 0.0;
  return vec2(fract(0.5 + azimuth * 0.159154943 + uAtlas.z), acos(clamp(d.y, -1.0, 1.0)) * 0.318309886);
}
vec3 radiance(vec2 uv, float level) {
  vec2 filtered = min(uAtlas.xy, vec2(${filterWidth}.0, ${filterHeight}.0));
  vec2 size = level == 0.0 ? uAtlas.xy : filtered;
  float y = level == 0.0 ? 0.0 : uAtlas.y + (level - 1.0) * filtered.y;
  vec2 atlas = vec2(uAtlas.x + 2.0, uAtlas.y + ${roughSteps + 1}.0 * filtered.y);
  vec2 p = vec2(1.0 + uv.x * size.x, y + clamp(uv.y * size.y, 0.5, size.y - 0.5));
  vec3 c = texture2D(uPanorama, p / atlas).rgb;
  return c * c * uAtlas.w;
}`

// 从投影视图矩阵前三行和第四行还原世界空间视线，不把相机平移带入远景。
export const skyVertex = `
attribute vec3 aPosition;
uniform mat4 uProjection;
varying mediump vec3 vRay;
void main() {
  vec3 right = vec3(uProjection[0].x, uProjection[1].x, uProjection[2].x);
  vec3 up = vec3(uProjection[0].y, uProjection[1].y, uProjection[2].y);
  vec3 forward = vec3(uProjection[0].w, uProjection[1].w, uProjection[2].w);
  vRay = forward + right * (aPosition.x / dot(right, right)) + up * (aPosition.y / dot(up, up));
  gl_Position = vec4(aPosition.xy, 0.0, 1.0);
}`

export const skyFragment = `${precision}
varying mediump vec3 vRay;
${displayColor}
${panorama}
void main() {
  gl_FragColor = vec4(displayColor(radiance(angles(normalize(vRay)), 0.0)), 1.0);
}`

export function imageLighting(limit: number) {
  return {
    functions: `${analyticEnvironment}${panorama}
uniform vec4 uLights[${limit * 3}];
// Split-sum GGX environment BRDF fit.
vec3 environmentBRDF(vec3 f0, float rough, float nv) {
  vec4 r = rough * vec4(-1.0, -0.0275, -0.572, 0.022) + vec4(1.0, 0.0425, 1.04, -0.04);
  float a = min(r.x * r.x, exp2(-9.28 * nv)) * r.x + r.y;
  vec2 ab = vec2(-1.04, 1.04) * a + r.zw;
  return max(vec3(0.0), f0 * ab.x + ab.y);
}`,
    body: `
  vec3 color = vec3(0.0);
  for (int i = 0; i < ${limit}; ++i) {
    vec4 lamp = uLights[3 * i];
    if (lamp.w == 0.0) break;
    vec4 energy = uLights[3 * i + 1];
    vec4 axis = uLights[3 * i + 2];
    vec3 l = -axis.xyz;
    float attenuation = 1.0;
    if (lamp.w > 1.0) {
      vec3 delta = lamp.xyz - vWorld;
      float distance2 = max(dot(delta, delta), 0.0001);
      l = delta * inversesqrt(distance2);
      attenuation = 1.0 / distance2;
      if (lamp.w > 2.0) attenuation *= smoothstep(axis.w, energy.w, -dot(axis.xyz, l));
    }
    if (i == 0) attenuation *= visibility(n, l, uShadowMap, vLightClip, uSurface.zw);
    color += energy.rgb * direct(n, v, l, diffuse, f0, rough) * attenuation;
  }
  if (uAtlas.x == 0.0) {
    ${analyticContribution}
  } else if (ambient > 0.0) {
    float nv = clamp(dot(n, v), 0.0, 1.0);
    float lod = rough * ${roughSteps}.0;
    vec2 uv = angles(reflect(-v, n));
    vec3 reflection = mix(radiance(uv, floor(lod)), radiance(uv, ceil(lod)), fract(lod));
    vec3 diffuseLight = radiance(angles(n), ${roughSteps + 1}.0);
    vec3 specular = environmentBRDF(f0, rough, nv);
    color += ambient * (diffuse * (1.0 - specular) * diffuseLight + specular * reflection);
  }`,
  }
}
