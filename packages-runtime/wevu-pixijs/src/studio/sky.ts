import type { PbrDirectionalLight, PbrEnvironment, PbrMesh, PbrRenderer, PbrScene, PbrSpotLight, PbrVector } from './light'
import type { LightProgram } from './light/resources'
import type { SkyMap } from './sky/map'
import { createLightPass } from './light/pass'
import { link } from './light/resources'
import { lightFragment } from './light/shaders'
import { createLightList } from './sky/lights'
import { imageLighting, skyFragment, skyVertex } from './sky/shaders'

export { createSkyMap } from './sky/map'
export type { SkyMap, SkyPanorama } from './sky/map'

/** 各向同性点光源，线性 RGB 强度按距离平方衰减。 */
export interface PbrPointLight {
  position: PbrVector
  color: PbrVector
}

/** 仅指定位置为点光源，仅指定方向为平行光；聚光灯还需提供锥角。 */
export type SkyLight
  = | (PbrPointLight & { direction?: never, angle?: never })
    | (PbrDirectionalLight & { position?: never, angle?: never })
    | PbrSpotLight

export interface SkyEnvironment {
  map: SkyMap
  /** 绕世界 +Y 轴旋转的弧度，同时影响背景、反射和漫反射。 */
  rotation?: number
  /** 环境照明强度，默认 1，不改变背景曝光。 */
  strength?: number
  /** 默认绘制全天背景；设为 false 则只照亮场景，背景使用清屏色。 */
  background?: boolean
}

export interface SkyScene extends Omit<PbrScene, 'environment'> {
  /** 解析环境与全景均可叠加直接光；解析环境保留场景清屏色。 */
  environment?: SkyEnvironment | PbrEnvironment
  /** 与 directional、spot 一同按每个网格的估算照度择优；指定投影灯时始终保留该灯。 */
  lights?: readonly SkyLight[]
}

export interface SkyRenderer extends Omit<PbrRenderer, 'render'> {
  /** 受设备片元 uniform 预算约束的逐网格灯光数量上限。 */
  readonly lightLimit: number
  render: (scene: SkyScene) => void
}

export interface SkyRendererOptions {
  /** 每个网格同时计算的直接光数量，默认 6，可设 1 至 8。 */
  maxLights?: number
  shadowSize?: number
}

/** WebGL1 多灯照明。沿用 PBR 网格、相机、实时阴影、当前帧缓冲和视口。 */
export function createSkyRenderer(gl: WebGLRenderingContext, { maxLights = 6, shadowSize = 512 }: SkyRendererOptions = {}): SkyRenderer {
  if (!Number.isInteger(maxLights) || maxLights < 1 || maxLights > 8) {
    throw new RangeError('Expected 1 to 8 lights per mesh')
  }
  // 相机、材质、图集和解析色共八个向量；按 GLSL ES 标量打包为八个采样器预留两行。
  const available = Math.floor((gl.getParameter(gl.MAX_FRAGMENT_UNIFORM_VECTORS) - 10) / 3)
  const lightLimit = Math.min(maxLights, available)
  if (!(lightLimit >= 1)) {
    throw new RangeError('Insufficient fragment uniforms for sky lighting')
  }
  const list = createLightList(lightLimit)
  const pass = createLightPass(gl, shadowSize, lightFragment(imageLighting(lightLimit)), [
    'uSky',
    'uGround',
    'uHorizon',
    'uAtlas',
    'uPanorama',
    'uLights[0]',
  ])
  const { resources, uniforms: u } = pass
  gl.uniform1i(u.uPanorama, 5)
  const positions = new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0])
  const triangle = { positions, normals: positions }
  let sky: LightProgram<'uProjection' | 'uAtlas' | 'uPanorama'> | undefined
  let shared = false

  function prepare(scene: SkyScene, view: Float32Array) {
    const env = scene.environment
    const panorama = env && 'map' in env ? env : undefined
    const strength = env?.strength ?? 1
    const turns = ((panorama?.rotation ?? 0) / (2 * Math.PI)) % 1
    if (!(strength >= 0 && Number.isFinite(strength) && Number.isFinite(turns))) {
      throw new RangeError('Invalid sky rotation or strength')
    }
    const lights = list.prepare(scene)
    shared = !!lights
    if (lights) {
      gl.uniform4fv(u['uLights[0]'], lights)
    }
    resources.bind(5, panorama?.map)
    gl.uniform4f(u.uEyeEnvironment, ...scene.camera.position, env ? strength : 0)
    if (panorama) {
      const { map } = panorama
      gl.uniform4f(u.uAtlas, map.width - 2, map.sourceHeight, turns, map.peak)
      if (panorama.background !== false) {
        sky ??= link(gl, skyVertex, skyFragment, ['uProjection', 'uAtlas', 'uPanorama'])
        gl.useProgram(sky.program)
        gl.uniform1i(sky.uniforms.uPanorama, 5)
        gl.uniformMatrix4fv(sky.uniforms.uProjection, false, view)
        gl.uniform4f(sky.uniforms.uAtlas, map.width - 2, map.sourceHeight, turns, map.peak)
        gl.depthMask(false)
        try {
          resources.draw(triangle, true, false)
        }
        finally {
          gl.depthMask(true)
          gl.useProgram(pass.program)
        }
      }
    }
    else if (env && 'sky' in env) {
      gl.uniform4f(u.uAtlas, 0, 0, 0, 0)
      gl.uniform3f(u.uSky, ...env.sky)
      gl.uniform3f(u.uHorizon, ...env.horizon)
      gl.uniform3f(u.uGround, ...env.ground)
    }
  }

  function select(mesh: PbrMesh, model: Float32Array) {
    if (!shared) {
      gl.uniform4fv(u['uLights[0]'], list.select(mesh, model))
    }
  }
  return {
    lightLimit,
    render: scene => pass.render(scene, prepare, select),
    release(source) {
      if ('positions' in source) {
        list.release(source)
      }
      resources.release(source)
    },
    dispose() {
      pass.dispose()
      if (sky) {
        gl.deleteProgram(sky.program)
        sky = undefined
      }
    },
  }
}
