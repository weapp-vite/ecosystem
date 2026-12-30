import type { Material3D, Uniforms3D } from './material'
import { createMaterial3D, createShader3D } from './material'

type Vector3 = readonly [number, number, number]

/** 世界空间点光源，半径外无贡献。颜色用线性 RGB 强度表示。 */
export interface PointLight3D {
  position: Vector3
  color: Vector3
  radius: number
}

/** 省略的光源不发光，方向指光线传播方向。 */
export interface Lighting3D {
  ambient?: Vector3
  directional?: { direction: Vector3, color: Vector3 }
  points?: readonly PointLight3D[]
}

export interface LitMaterial3D extends Material3D {
  /** 替换所有光源，不重新编译程序。 */
  setLights: (lights: Lighting3D) => void
}

const MAX_POINTS = 4
let lambert: Material3D['shader'] | undefined
let polished: Material3D['shader'] | undefined

/** 非均匀缩放的模型矩阵列相互正交，用列长平方求逆转置，无需 WebGL2 或额外矩阵。 */
function lightingShader(gloss: boolean) {
  return createShader3D({
    normals: true,
    vertex: `
varying mediump vec3 vNormal,vWorld;
vec3 transformPosition(vec3 p) {
  mat3 b = mat3(uModel);
  vec3 d = vec3(dot(b[0], b[0]), dot(b[1], b[1]), dot(b[2], b[2]));
  vec3 n = b * (aNormal / max(d, vec3(1e-20)));
  vNormal = n * inversesqrt(max(dot(n, n), 1e-20));
  vWorld = (uModel * vec4(p, 1.0)).xyz;
  return p;
}`,
    fragment: `
varying mediump vec3 vNormal,vWorld;
uniform vec3 uAmbient,uToLight,uDirectional;
uniform float uCount;
uniform vec4 uPoints[${MAX_POINTS}];
uniform vec3 uColors[${MAX_POINTS}];
${gloss
  ? `uniform vec4 uEyePower,uRimGloss;`
  : ''}
vec3 shadeColor(vec3 color) {
  vec3 n = gl_FrontFacing ? vNormal : -vNormal;
  n *= inversesqrt(max(dot(n, n), 0.0001));
  vec3 light = uAmbient + uDirectional * max(dot(n, uToLight), 0.0);
  for (int i = 0; i < ${MAX_POINTS}; ++i) {
    if (float(i) >= uCount) break;
    vec3 delta = (uPoints[i].xyz - vWorld) / uPoints[i].w;
    float d2 = dot(delta, delta);
    if (d2 < 1.0) {
      float diffuse = max(dot(n, delta), 0.0) * inversesqrt(max(d2, 0.0001));
      light += uColors[i] * diffuse * (1.0 - d2);
    }
  }
  ${gloss
    ? `vec3 v = uEyePower.xyz - vWorld;
  v *= inversesqrt(max(dot(v,v), 0.0001));
  vec3 h = v + uToLight;
  h *= inversesqrt(max(dot(h,h), 0.0001));
  float shine = dot(n,uToLight) > 0.0 ? pow(clamp(dot(n,h),0.0,1.0),uEyePower.w) : 0.0;
  float edge = 1.0 - clamp(dot(n,v),0.0,1.0);
  return color * light + uDirectional * (shine * uRimGloss.w) + uRimGloss.rgb * edge * edge;`
    : 'return color * light;'}
}`,
  })
}
function lit(lights: Lighting3D, shader: Material3D['shader'], extra: Uniforms3D): LitMaterial3D {
  const uAmbient = new Float32Array(3)
  const uToLight = new Float32Array(3)
  const uDirectional = new Float32Array(3)
  const uPoints = new Float32Array(MAX_POINTS * 4)
  const uColors = new Float32Array(MAX_POINTS * 3)
  const uniforms = { ...extra, uAmbient, uToLight, uDirectional, uPoints, uColors, uCount: 0 }
  function setLights({ ambient, directional, points }: Lighting3D) {
    const count = points?.length ?? 0
    if (count > MAX_POINTS) {
      throw new RangeError(`Expected at most ${MAX_POINTS} point lights`)
    }
    const length = directional ? Math.hypot(...directional.direction) : 1
    if (!Number.isFinite(length) || length === 0) {
      throw new RangeError('Directional light requires a finite nonzero direction')
    }
    for (let i = 0; i < count; i++) {
      const radius = Math.fround(points![i]!.radius)
      if (!(radius > 0 && Number.isFinite(radius))) {
        throw new RangeError('Point light radius must be positive and finite')
      }
    }
    for (let axis = 0; axis < 3; axis++) {
      uAmbient[axis] = ambient?.[axis] ?? 0
      uToLight[axis] = directional ? -directional.direction[axis]! / length : 0
      uDirectional[axis] = directional?.color[axis] ?? 0
    }
    uniforms.uCount = count
    for (let i = 0; i < count; i++) {
      const point = points![i]!
      uPoints.set(point.position, i * 4)
      uPoints[i * 4 + 3] = point.radius
      uColors.set(point.color, i * 3)
    }
  }
  setLights(lights)
  return { ...createMaterial3D(shader, uniforms), setLights }
}

/** 创建可共用的双面 Lambert 材质；每组最多四个点光源。 */
export function createLitMaterial3D(lights: Lighting3D): LitMaterial3D {
  return lit(lights, lambert ??= lightingShader(false), {})
}

/** 平行光 Blinn–Phong 高光与视角边缘光。eye 为世界坐标，移动相机时可原地更新前三个分量。 */
export function createGlossMaterial3D(lights: Lighting3D, options: { eye?: Vector3, power?: number, strength?: number, rim?: Vector3 } = {}) {
  const { eye = [0, 0, 5], power = 24, strength = 0.7, rim = [0, 0, 0] } = options
  if (!(power >= 1 && power <= 128 && strength >= 0 && Number.isFinite(Math.fround(strength))) || !eye.every(n => Number.isFinite(Math.fround(n))) || !rim.every(n => n >= 0 && Number.isFinite(Math.fround(n)))) {
    throw new RangeError('Invalid gloss parameters')
  }
  const uEyePower = new Float32Array([...eye, power])
  const uRimGloss = new Float32Array([...rim, strength])
  return { ...lit(lights, polished ??= lightingShader(true), { uEyePower, uRimGloss }), eye: uEyePower.subarray(0, 3) }
}
