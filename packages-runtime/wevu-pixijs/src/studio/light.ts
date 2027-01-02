import type { Camera3D, Mesh3D } from '../3d/types'
import { analyticUniforms, bindAnalytic, createLightPass } from './light/pass'
import { analyticLight, lightFragment } from './light/shaders'

export { computePbrTangents } from './light/geometry'

export type PbrVector = readonly [number, number, number]

/** 三角形列表，属性独立紧密排列；不传索引时每三个顶点为一面。 */
export interface PbrGeometry {
  /** 默认静态。原地更新后递增版本号以重传位置、法线与切线，顶点数量不变。 */
  dynamicVersion?: number
  positions: Float32Array
  normals: Float32Array
  uvs?: Float32Array
  /** 每顶点线性 RGB 或 RGBA，按数组长度区分。省略时为白色，缺少 A 时按 1 处理。 */
  colors?: Float32Array
  /** 每顶点 xyzw，w 是切线手性（±1）；省略时按需从 UV 生成。 */
  tangents?: Float32Array
  indices?: Uint16Array
}

/** 紧密排列的 RGBA8，首行对应 v=0；WebGL1 仅在重复或多级过滤需要时放大非二次幂图像。 */
export interface PbrTexture {
  width: number
  height: number
  pixels: Uint8Array
  /** WebGL 采样枚举。手动创建默认边缘夹取、双线性；glTF 默认重复、线性放大、三线性缩小。 */
  sampler?: {
    wrapS?: 33071 | 33648 | 10497
    wrapT?: 33071 | 33648 | 10497
    minFilter?: 9728 | 9729 | 9984 | 9985 | 9986 | 9987
    magFilter?: 9728 | 9729
  }
}

/** 同一上下文中由渲染目标持有的纹理。材质只借用，不上传或释放它。 */
export interface PbrTextureSource {
  readonly width: number
  readonly height: number
  sampleTexture: (gl: WebGLRenderingContext) => WebGLTexture
}

export type PbrMap = PbrTexture | PbrTextureSource

/** 金属度工作流。线性 RGB 基色乘 sRGB 贴图；金属度和粗糙度分别乘对应贴图的线性红通道。 */
export interface PbrMaterial {
  baseColor?: PbrVector
  baseColorMap?: PbrMap
  /** 非负线性 RGB 自发光，默认为黑色，不受灯光、阴影或环境遮蔽影响。 */
  emissive?: PbrVector
  /** 以 sRGB 解码后乘以自发光颜色，忽略透明度。 */
  emissiveMap?: PbrMap
  /** 线性红通道仅衰减环境光，可与 metallicRoughnessMap 共用一张 ORM 合图。 */
  occlusionMap?: PbrMap
  /** 遮蔽强度，0 表示关闭，默认为 1。 */
  occlusionStrength?: number
  /** OPAQUE 忽略透明度，MASK 在颜色、阴影和景深中一致裁切，BLEND 按网格从远到近混合且不写深度。 */
  alphaMode?: 'OPAQUE' | 'MASK' | 'BLEND'
  /** 与基色贴图和顶点色的线性 A 通道相乘，默认为 1。 */
  opacity?: number
  /** MASK 仅丢弃透明度严格小于此值的片元，默认 0.5。 */
  alphaCutoff?: number
  /** 无贴图默认为 0，有贴图默认为 1。 */
  metallic?: number
  metallicMap?: PbrMap
  /** glTF 线性合图，B 为金属度、G 为粗糙度。存在时优先于两张独立红通道贴图。 */
  metallicRoughnessMap?: PbrMap
  /** 无贴图默认为 0.5，有贴图默认为 1。 */
  roughness?: number
  roughnessMap?: PbrMap
  /** 切线空间 RGB 法线，+Y 指向 v 增大方向。 */
  normalMap?: PbrMap
  normalScale?: number
  /** 高级 PBR 的透明介质涂层强度，范围 0–1，默认 0。 */
  clearcoat?: number
  /** 涂层自身的感知粗糙度，范围 0–1，默认 0。 */
  clearcoatRoughness?: number
  /** 线性 R 和 G 分别乘以涂层强度和粗糙度，可使用同一张贴图。 */
  clearcoatMap?: PbrMap
  clearcoatRoughnessMap?: PbrMap
  /** 涂层独立的切线空间法线；缩放仅作用于 XY，默认 1。 */
  clearcoatNormalMap?: PbrMap
  clearcoatNormalScale?: number
}

/** 高级 PBR 的网格局部蒙皮。每顶点四个骨骼索引和非负权重，可追加第二组；属性更新后须释放几何缓存。 */
export interface PbrSkin {
  joints: Float32Array
  weights: Float32Array
  joints1?: Float32Array
  weights1?: Float32Array
  /** 每根骨骼一个列主序 4×4 矩阵，每帧可原地更新；蒙皮后才应用网格的 TRS。 */
  matrices: Float32Array
}

/** 与原始顶点一一对应的局部 XYZ 增量，至少提供一种属性。 */
export interface PbrMorphTarget {
  positions?: Float32Array
  normals?: Float32Array
}

/** 目标为静态属性，更新后须释放几何缓存。权重可原地修改，不归一化，先形变再蒙皮。 */
export interface PbrMorph {
  targets: readonly PbrMorphTarget[]
  weights: number[] | Float32Array
}

/** 变换可原地修改，欧拉角为弧度。缩放不得为零。 */
export interface PbrMesh extends Pick<Mesh3D, 'position' | 'rotation' | 'scale'> {
  geometry: PbrGeometry
  material: PbrMaterial
  skin?: PbrSkin
  morph?: PbrMorph
  castShadow?: boolean
  receiveShadow?: boolean
}

/** 方向为光的传播方向；颜色是线性 RGB 辐射强度，可以大于一。 */
export interface PbrDirectionalLight {
  color: PbrVector
  direction: PbrVector
}

/** 聚光灯按距离平方衰减。内外半锥角均为弧度，0 ≤ 内角 < 外角 < π/2。 */
export interface PbrSpotLight extends PbrDirectionalLight {
  position: PbrVector
  angle: number
  innerAngle?: number
}

/** 解析天空、条形天窗、地平线和地面反射；颜色均为线性 RGB。 */
export interface PbrEnvironment {
  sky: PbrVector
  horizon: PbrVector
  ground: PbrVector
  strength?: number
}

/** 平行光使用光空间立方体；聚光灯沿灯轴裁切。bias 为归一化深度偏移，默认 3×3 PCF。 */
export type PbrShadow = { bias?: number, filter?: 'hard' | 'pcf' } & (
  | { light: 'directional', center: PbrVector, radius: number }
  | { light: 'spot', near?: number, far?: number }
)

/** 高级 PBR 的附加灯，每盏可独立投影。提供位置与锥角时为聚光灯。 */
export type PbrExtraLight
  = | (PbrDirectionalLight & { position?: never, shadow?: Extract<PbrShadow, { light: 'directional' }> })
    | (PbrSpotLight & { shadow?: Extract<PbrShadow, { light: 'spot' }> })

export interface PbrScene {
  meshes: readonly PbrMesh[]
  /** 垂直视角 60°，近远平面为 0.1 和 1000。 */
  camera: Required<Camera3D>
  /** 可选列主序世界到裁剪矩阵；灯光和透明排序仍使用 camera 的位置和方向。 */
  viewProjection?: Float32Array
  directional?: PbrDirectionalLight
  spot?: PbrSpotLight
  environment?: PbrEnvironment
  shadow?: PbrShadow
  /** 高级 PBR 可同时为平行光和聚光灯投影；每灯至多一项，与 shadow 互斥。 */
  shadows?: readonly PbrShadow[]
  /** 不计入主灯的 shadows；超出渲染器 extraLightLimit 时拒绝整帧。 */
  extraLights?: readonly PbrExtraLight[]
  /** 清屏色用显示空间 RGB，范围 0 到 1。 */
  background?: PbrVector
}

export interface PbrRenderer {
  /** 清空并绘制到当前绑定的带深度附件的目标。 */
  render: (scene: PbrScene) => void
  /** 释放缓存的几何或像素贴图；外部纹理的生命周期始终由其所有者控制。 */
  release: (source: PbrMap | PbrGeometry) => void
  /** 释放全部 GPU 资源，不销毁外部上下文。 */
  dispose: () => void
}

/** 几何与材质可在多个实例之间共享；默认投射和接收阴影。 */
export function createPbrMesh(geometry: PbrGeometry, material: PbrMaterial = {}): PbrMesh {
  return { geometry, material, position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }
}

/** WebGL1 独占绘制状态；阴影通道结束或失败时均归还帧缓冲、深度缓冲及视口。 */
export function createPbrRenderer(gl: WebGLRenderingContext, shadowSize = 512): PbrRenderer {
  const { render, uniforms, resources, dispose } = createLightPass(gl, shadowSize, lightFragment(analyticLight), analyticUniforms)
  const lights = (scene: PbrScene) => bindAnalytic(gl, uniforms, scene)
  return { render: scene => render(scene, lights), release: resources.release, dispose }
}
