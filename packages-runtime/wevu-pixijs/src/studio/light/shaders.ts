const coordinates = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
#define PBR_COORD highp
#else
#define PBR_COORD mediump
#endif
`

export function depthVertex(skin = '') {
  return `${coordinates}
attribute vec3 aPosition;
attribute vec2 aUV;
attribute vec4 aColor;
uniform mat4 uModel, uProjection;
varying PBR_COORD vec3 vMask;
${skin}
void main() {
  vMask = vec3(aUV, aColor.a);
  gl_Position = uProjection * (${skin ? 'skinModel()' : 'uModel'} * vec4(${skin ? 'localPosition()' : 'aPosition'}, 1.0));
}`
}

// 以 255 为基数，写 RGBA8 时恰好落在可表示的字节上。纯白保留给清屏的远端。
export const precision = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
`
// 阴影和相机深度采样同一张未预乘的基色纹理。
export const depthMain = `${coordinates}
varying PBR_COORD vec3 vMask;
uniform PBR_COORD sampler2D uAlbedoMap;
uniform vec2 uMask;
void main() {
  if (uMask.y > 0.0 && texture2D(uAlbedoMap, vMask.xy).a * vMask.z * uMask.x < uMask.y) discard;
`
export function depthFragment() {
  return `${precision}${depthMain}
#ifdef GL_FRAGMENT_PRECISION_HIGH
  vec4 digits = fract(gl_FragCoord.z * vec4(1.0, 255.0, 65025.0, 16581375.0));
  gl_FragColor = digits - vec4(digits.yzw / 255.0, 0.0);
#else
  float lo = fract(gl_FragCoord.z * 255.0);
  gl_FragColor = vec4(gl_FragCoord.z - lo / 255.0, lo, 0.0, 0.0);
#endif
}`
}

const varyings = `${coordinates}varying PBR_COORD vec3 vWorld, vNormal;
varying PBR_COORD vec4 vTangent, vLightClip, vColor, vLayer;
varying PBR_COORD vec2 vUV;
`
// TRS 可按列平方长度求逆转置；蒙皮矩阵可能含剪切，改用余子式矩阵并保留手性。
export function lightVertex(skin = '', projection = '', project = '', normal = `
  vec3 scale2 = vec3(dot(m[0], m[0]), dot(m[1], m[1]), dot(m[2], m[2]));
  vNormal = normalize(m * (aNormal / scale2));`) {
  return `
attribute vec3 aPosition, aNormal;
attribute vec2 aUV;
attribute vec4 aTangent, aColor;
uniform mat4 uModel, uProjection, uLightProjection;
uniform vec4 uLayer;
${varyings}${projection}${skin}
void main() {
  mat4 transform = ${skin ? 'skinModel()' : 'uModel'};
  vec4 world = transform * vec4(${skin ? 'localPosition()' : 'aPosition'}, 1.0);
  mat3 m = mat3(transform);
  float handed = sign(dot(m[0], cross(m[1], m[2])));
  ${normal}
  vTangent = vec4(m * aTangent.xyz, aTangent.w * handed);
  vUV = aUV;
  vColor = aColor;
  vLayer = uLayer;
  vWorld = world.xyz;
  vLightClip = uLightProjection * world;
  ${project}
  gl_Position = uProjection * world;
}`
}

export const displayColor = `
vec3 displayColor(vec3 c) {
  c = c / (1.0 + c);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}
`

// 两道天窗随粗糙度扩大，降低峰值辐射强度。
export const analyticEnvironment = `
uniform vec3 uSky, uHorizon, uGround;
vec3 environment(vec3 r, float blur) {
  float width = 0.055 + blur * 0.65;
  vec3 c = mix(uGround, uSky, smoothstep(-width, width, r.y));
  c += uHorizon * (1.0 - smoothstep(0.0, width + 0.14, abs(r.y))) * (1.0 - blur * 0.72);
  float strip = abs(abs(r.x) - 0.62);
  float panel = (1.0 - smoothstep(0.025, width + 0.025, strip)) * smoothstep(0.08, 0.32, r.y);
  return c + uSky * panel * (0.82 / width);
}
`

export const analyticContribution = `
  if (ambient > 0.0) {
    float nv = max(dot(n, v), 0.0);
    vec3 f = fresnel(f0, nv);
    vec3 reflected = environment(reflect(-v, n), rough * rough);
    vec3 irradiance = mix(uGround, uSky, n.y * 0.5 + 0.5) + 0.14 * uHorizon;
    color += ambient * ((1.0 - f) * diffuse * irradiance + f * reflected * (1.0 - rough * 0.5));
  }
`

const spotlight = `
  vec3 toLamp = uLampInner.xyz - vWorld;
  float distance2 = max(dot(toLamp, toLamp), 0.0001);
  vec3 spot = toLamp * inversesqrt(distance2);
  float cone = smoothstep(uAxisOuter.w, uLampInner.w, -dot(uAxisOuter.xyz, spot));
`

export const analyticLight = {
  functions: `${analyticEnvironment}
uniform vec4 uToSun;
uniform vec4 uLampInner, uAxisOuter;
uniform vec3 uSun, uLamp;
`,
  body: `${spotlight}
  float light = visibility(n, mix(uToSun.xyz, spot, uToSun.w), uShadowMap, vLightClip, uSurface.zw);
  vec3 color = uSun * direct(n, v, uToSun.xyz, diffuse, f0, rough) * mix(light, 1.0, uToSun.w);
  color += uLamp * direct(n, v, spot, diffuse, f0, rough) * (cone / distance2) * mix(1.0, light, uToSun.w);
${analyticContribution}`,
}

// Cook-Torrance：GGX 分布、相关 Smith 可见性和 Schlick 菲涅耳。
export function lightFragment(lighting: { functions: string, body: string, coat?: string }) {
  return `${precision}
${varyings}
uniform PBR_COORD sampler2D uAlbedoMap, uEmissiveMap;
uniform sampler2D uMetalMap, uRoughMap, uNormalMap, uShadowMap, uOcclusionMap;
uniform vec4 uEyeEnvironment, uBaseMetal, uSurface, uEmission;
const float PI = 3.14159265;

vec3 linearColor(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
}
${displayColor}
float compareDepth(sampler2D map, vec2 uv, float z) {
  vec4 d = texture2D(map, uv);
  return step(z, d.x + (d.y + (d.z + d.w / 255.0) / 255.0) / 255.0);
}
float visibility(vec3 n, vec3 l, sampler2D map, vec4 clip, vec2 settings) {
  if (settings.y == 0.0 || clip.w <= 0.0) return 1.0;
  vec3 p = clip.xyz / clip.w * 0.5 + 0.5;
  if (any(lessThanEqual(p, vec3(0.0))) || any(greaterThanEqual(p, vec3(1.0)))) return 1.0;
  float z = p.z - settings.x * (2.0 - max(0.0, dot(n, l)));
  if (settings.y < 0.0) return compareDepth(map, p.xy, z);
  float sum = 0.0;
  for (int j = -1; j <= 1; ++j) {
    for (int i = -1; i <= 1; ++i) {
      vec2 uv = p.xy + vec2(float(i), float(j)) * settings.y;
      sum += compareDepth(map, uv, z);
    }
  }
  return sum / 9.0;
}
vec3 fresnel(vec3 f0, float cosine) {
  return f0 + (1.0 - f0) * pow(clamp(1.0 - cosine, 0.0, 1.0), 5.0);
}
vec3 direct(vec3 n, vec3 v, vec3 l, vec3 diffuse, vec3 f0, float rough) {
  float nl = max(dot(n, l), 0.0);
  if (nl <= 0.0) return vec3(0.0);
  float nv = max(dot(n, v), 0.001);
  vec3 h = l + v;
  h *= inversesqrt(max(dot(h, h), 0.0001));
  float nh = clamp(dot(n, h), 0.0, 1.0);
  float alpha = rough * rough;
  float a2 = alpha * alpha;
  float denom = (1.0 - nh * nh) + nh * nh * a2;
  float d = alpha / denom;
  float gv = nl * sqrt(nv * nv * (1.0 - a2) + a2);
  float glTerm = nv * sqrt(nl * nl * (1.0 - a2) + a2);
  vec3 f = fresnel(f0, dot(v, h));
  float specular = (nl * 0.5 / max(gv + glTerm, 0.0001)) * d * d;
  return ((1.0 - f) * diffuse * nl + f * specular) / PI;
}
${lighting.functions}
void main() {
  vec4 texel = texture2D(uAlbedoMap, vUV);
  float coverage = texel.a * vColor.a * vLayer.y;
  if (vLayer.z > 0.0 && coverage < vLayer.z) discard;
  vec3 v = normalize(uEyeEnvironment.xyz - vWorld);
  vec3 n = normalize(vNormal);
  if (dot(n, v) < 0.0) n = -n;
  if (uSurface.y != 0.0) {
    vec3 t = normalize(vTangent.xyz - n * dot(n, vTangent.xyz));
    vec3 b = cross(n, t) * sign(vTangent.w);
    vec3 detail = texture2D(uNormalMap, vUV).xyz * 2.0 - 1.0;
    n = normalize(n * detail.z + (t * detail.x + b * detail.y) * uSurface.y);
  }
  vec3 base = uBaseMetal.rgb * vColor.rgb * linearColor(texel.rgb);
  vec3 m = texture2D(uMetalMap, vUV).rgb;
  vec2 mr = vLayer.x > 0.5 ? m.bg : vec2(m.r, texture2D(uRoughMap, vUV).r);
  float metal = clamp(uBaseMetal.a * mr.x, 0.0, 1.0);
  float rough = clamp(uSurface.x * mr.y, 0.09, 1.0);
  vec3 diffuse = base * (1.0 - metal);
  vec3 f0 = mix(vec3(0.04), base, metal);
  float ambient = uEyeEnvironment.w;
  if (ambient > 0.0 && vLayer.w != 0.0) {
    float ao = vLayer.w < 0.0 ? m.r : texture2D(uOcclusionMap, vUV).r;
    ambient *= mix(1.0, ao, abs(vLayer.w));
  }
${lighting.body}
  color += uEmission.w > 0.0 ? uEmission.rgb * linearColor(texture2D(uEmissiveMap, vUV).rgb) : uEmission.rgb;
${lighting.coat ?? ''}
  gl_FragColor = vec4(displayColor(color), 1.0) * (vLayer.z < 0.0 ? coverage : 1.0);
}`
}

// WebGL 1 采样器数组下标必须是编译期常量。附加灯用片元世界坐标投影，不再占用 varying。
function extraLighting(count: number) {
  let body = ''
  for (let i = 0; i < count; i++) {
    body += `
  if (abs(uDetails.w) > ${i}.0) {
    vec4 axis = uExtraAxis[${i}];
    vec3 ray = -axis.xyz;
    vec3 radiance = uExtraColor[${i}];
    if (axis.w >= 0.0) {
      vec4 lamp = uExtraLamp[${i}];
      vec3 delta = lamp.xyz - vWorld;
      float d2 = max(dot(delta, delta), 0.0001);
      ray = delta * inversesqrt(d2);
      radiance *= smoothstep(axis.w, lamp.w, -dot(axis.xyz, ray)) / d2;
    }
    if (uDetails.w > 0.0 && uExtraShadow[${i}].y != 0.0) {
      vec4 clip = uExtraProjection[${i}] * vec4(vWorld, 1.0);
      radiance *= visibility(n, ray, uExtraMap[${i}], clip, uExtraShadow[${i}]);
    }
    color += radiance * direct(n, v, ray, diffuse, f0, rough);
    if (coat > 0.0) sheen += radiance * direct(coatNormal, v, ray, vec3(0.0), dielectric, glossRough);
  }`
  }
  return body
}

export interface AtlasLighting {
  functions: string
  sun: string
  point: string
}

/** 只供图集渲染器注入，普通高级材质不包含级联矩阵或点光采样器。 */
export function shadowLighting(): AtlasLighting {
  return {
    functions: `
uniform sampler2D uAtlasMap;
uniform bool uReceiveAtlas;
uniform vec4 uAtlas, uSplitEnd, uSplitStart, uPoint, uPointShadow;
uniform vec3 uPointColor;
uniform vec2 uCascadeShadow;
uniform mat4 uCascadeClip[4];

float atlasVisibility(float tile, vec3 p, float nl, vec2 settings) {
  vec2 origin = vec2(mod(tile, uAtlas.x), floor(tile / uAtlas.x));
  float z = p.z - settings.x * (2.0 - max(0.0, nl));
  if (settings.y < 0.0) return compareDepth(uAtlasMap, (origin + p.xy) / uAtlas.xy, z);
  float sum = 0.0;
  for (int j = -1; j <= 1; ++j) {
    for (int i = -1; i <= 1; ++i) {
      vec2 uv = p.xy + vec2(float(i), float(j)) * uAtlas.z;
      sum += compareDepth(uAtlasMap, (origin + uv) / uAtlas.xy, z);
    }
  }
  return sum / 9.0;
}
float cascadedSun(vec3 n) {
  if (!uReceiveAtlas) return 1.0;
  float depth = 1.0 / gl_FragCoord.w;
  float weight = 1.0;
  float light = 1.0;
  for (int i = 0; i < 4; ++i) {
    if (depth < uSplitEnd[i]) {
      float fade = smoothstep(uSplitStart[i], uSplitEnd[i], depth);
      vec3 p = (uCascadeClip[i] * vec4(vWorld, 1.0)).xyz * 0.5 + 0.5;
      float lit = atlasVisibility(float(i), p, dot(n, uToSun.xyz), uCascadeShadow);
      light -= weight * (1.0 - fade) * (1.0 - lit);
      if (fade == 0.0) break;
      weight = fade;
    }
  }
  return light;
}
float pointVisibility(vec3 delta, float nl) {
  vec3 a = abs(delta);
  float axis;
  float face;
  vec2 uv;
  if (a.x >= max(a.y, a.z)) {
    axis = delta.x;
    face = 0.0;
    uv = delta.yz;
  } else if (a.y >= a.z) {
    axis = delta.y;
    face = 2.0;
    uv = delta.zx;
  } else {
    axis = delta.z;
    face = 4.0;
    uv = delta.xy;
  }
  float d = abs(axis);
  float near = uPointShadow.x;
  float far = uPointShadow.y;
  if (d <= near || d >= far) return 1.0;
  float z = (1.0 - near / d) * (far / (far - near));
  uv = uv * (0.5 - 2.0 * uAtlas.z) / d + 0.5;
  return atlasVisibility(uAtlas.w + face + (axis < 0.0 ? 1.0 : 0.0), vec3(uv, z), nl, uPointShadow.zw);
}
`,
    sun: 'uSplitEnd.x > 0.0 ? cascadedSun(n) : ',
    point: `
  if (uPoint.w > 0.0) {
    vec3 delta = vWorld - uPoint.xyz;
    float d2 = max(dot(delta, delta), 0.0001);
    vec3 ray = -delta * inversesqrt(d2);
    vec3 radiance = uPointColor / d2;
    if (uReceiveAtlas && uPoint.w > 1.0) radiance *= pointVisibility(delta, dot(n, ray));
    color += radiance * direct(n, v, ray, diffuse, f0, rough);
    if (coat > 0.0) sheen += radiance * direct(coatNormal, v, ray, vec3(0.0), dielectric, glossRough);
  }`,
  }
}

/** 三种通道使用同一局部形变和蒙皮。静态网格的首权重属性设为负哨兵。 */
export function advancedShaders(limit: number, eight: boolean, morphs: number, attributes: string[], maps: boolean, extra: number, atlas?: AtlasLighting) {
  let deltas = morphs ? 'uniform vec4 uMorph;' : ''
  let position = 'aPosition'
  let normal = 'aNormal'
  for (let i = 0; i < morphs; i++) {
    const p = `aMove${i}`
    const n = `aBend${i}`
    attributes.push(p, n)
    deltas += `attribute vec3 ${p}, ${n};`
    position += `+${p}*uMorph[${i}]`
    normal += `+${n}*uMorph[${i}]`
  }
  const vertex = `
${deltas}
vec3 localPosition() { return ${position}; }
attribute vec4 aJoints, aWeights;
${eight ? 'attribute vec4 aJoints1, aWeights1;' : ''}
uniform mat4 uBones[${limit}];
mat4 blendBones(vec4 joints, vec4 weights) {
  return uBones[int(joints.x)] * weights.x + uBones[int(joints.y)] * weights.y
    + uBones[int(joints.z)] * weights.z + uBones[int(joints.w)] * weights.w;
}
mat4 skinModel() {
  if (aWeights.x < 0.0) return uModel;
  mat4 skin = blendBones(aJoints, aWeights);
  ${eight ? 'skin += blendBones(aJoints1, aWeights1);' : ''}
  float total = dot(${eight ? 'aWeights + aWeights1' : 'aWeights'}, vec4(1.0));
  return uModel * (skin / total);
}`
  const spotClip = 'varying PBR_COORD vec4 vSpotClip;'
  const color = lightVertex(vertex, `${spotClip}uniform mat4 uSpotProjection;`, 'vSpotClip = uSpotProjection * world;', `
  mat3 cofactor = mat3(cross(m[1], m[2]), cross(m[2], m[0]), cross(m[0], m[1]));
  vec3 localNormal = ${normal};
  vNormal = normalize(handed == 0.0 ? mat3(uModel) * localNormal : handed * (cofactor * localNormal));`)
  // 涂层法线从几何法线独立构建，不能把它叠加到基材法线贴图上。
  const fragment = lightFragment({
    functions: `${analyticLight.functions}${spotClip}
uniform sampler2D uSpotMap;
uniform vec4 uCoat;
${atlas?.functions ?? ''}
${maps || extra ? 'uniform vec4 uDetails;' : ''}
${maps ? 'uniform sampler2D uCoatMap, uGlossMap, uCoatNormal;' : ''}
${extra
  ? `
uniform sampler2D uExtraMap[${extra}];
uniform vec4 uExtraAxis[${extra}], uExtraLamp[${extra}];
uniform vec3 uExtraColor[${extra}];
uniform vec2 uExtraShadow[${extra}];
uniform mat4 uExtraProjection[${extra}];`
  : ''}`,
    body: `${spotlight}
  vec3 sunlight = uSun * (${atlas?.sun ?? ''}visibility(n, uToSun.xyz, uShadowMap, vLightClip, uSurface.zw));
  vec3 lamplight = uLamp * (cone / distance2) * visibility(n, spot, uSpotMap, vSpotClip, uCoat.zw);
  vec3 color = sunlight * direct(n, v, uToSun.xyz, diffuse, f0, rough)
    + lamplight * direct(n, v, spot, diffuse, f0, rough);
${analyticContribution}
  float coat = uCoat.x;
  float glossRough = uCoat.y;
  vec3 dielectric = vec3(0.04);
  vec3 sheen = vec3(0.0);
  vec3 coatNormal = normalize(vNormal);
  if (dot(coatNormal, v) < 0.0) coatNormal = -coatNormal;
  ${maps
    ? `
  if (uDetails.x > 0.0) coat *= texture2D(uCoatMap, vUV).r;
  if (uDetails.y > 0.0) glossRough *= texture2D(uGlossMap, vUV).g;
  if (uDetails.z != 0.0) {
    vec3 t = normalize(vTangent.xyz - coatNormal * dot(coatNormal, vTangent.xyz));
    vec3 b = cross(coatNormal, t) * sign(vTangent.w);
    vec3 detail = texture2D(uCoatNormal, vUV).xyz * 2.0 - 1.0;
    coatNormal = normalize(coatNormal * detail.z + (t * detail.x + b * detail.y) * uDetails.z);
  }`
    : ''}
  if (coat > 0.0) {
    glossRough = max(0.09, glossRough);
    sheen = sunlight * direct(coatNormal, v, uToSun.xyz, vec3(0.0), dielectric, glossRough)
      + lamplight * direct(coatNormal, v, spot, vec3(0.0), dielectric, glossRough);
  }
${atlas?.point ?? ''}${extraLighting(extra)}`,
    coat: `
  if (coat > 0.0) {
    float reflectance = fresnel(dielectric, dot(coatNormal, v)).r;
    if (ambient > 0.0) {
      sheen += ambient * reflectance * environment(reflect(-v, coatNormal), glossRough * glossRough) * (1.0 - glossRough * 0.5);
    }
    color = color * (1.0 - coat * reflectance) + coat * sheen;
  }`,
  })
  return { vertex, color, fragment }
}
