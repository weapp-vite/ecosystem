import type { PbrMesh, PbrScene, PbrShadow, PbrVector } from '../light'
import type { DepthPass, ShadowTarget, SkinBinding } from './resources'
import { writeModel, writeViewProjection } from '../../3d/matrices'
import { restoreBuffers, savedReadBuffer } from '../cinema/surfaces'
import { checkSpot, invalidPbr, writeShadowProjection } from './geometry'
import { createLightResources, createShadowTarget, link } from './resources'
import { depthFragment, lightVertex } from './shaders'

const black: PbrVector = [0, 0, 0]
const white: PbrVector = [1, 1, 1]
const down: PbrVector = [0, -1, 0]
const samplers = ['uAlbedoMap', 'uMetalMap', 'uRoughMap', 'uNormalMap', 'uShadowMap'] as const

interface AdvancedPass extends SkinBinding {
  resources: ReturnType<typeof createLightResources>
  color: string
  center: (mesh: PbrMesh) => { x: number, y: number, z: number }
  shadow?: PbrShadow
}

interface Layer {
  index: number
  depth: number
  matrix: Float32Array
}

function nonnegative(value: number) {
  return Number.isFinite(value) && value >= 0
}

function byDepth(a: Layer, b: Layer) {
  return b.depth - a.depth || a.index - b.index
}

export function directionScale(direction: PbrVector) {
  const length = Math.hypot(...direction)
  if (!(length > 0 && Number.isFinite(length))) {
    invalidPbr('Invalid PBR light direction')
  }
  return 1 / length
}

export function checkShadowSize(gl: WebGLRenderingContext, shadowSize: number) {
  if (!Number.isInteger(shadowSize) || shadowSize < 1 || shadowSize > gl.getParameter(gl.MAX_TEXTURE_SIZE)
    || shadowSize > gl.getParameter(gl.MAX_RENDERBUFFER_SIZE)) {
    invalidPbr('Invalid PBR shadow size')
  }
}

export const analyticUniforms = ['uToSun', 'uLampInner', 'uAxisOuter', 'uSun', 'uLamp', 'uSky', 'uHorizon', 'uGround'] as const

export function bindAnalytic(
  gl: WebGLRenderingContext,
  u: Record<typeof analyticUniforms[number] | 'uEyeEnvironment', WebGLUniformLocation>,
  { directional, spot, environment, camera, shadow }: PbrScene,
) {
  const sun = directional?.direction ?? down
  const axis = spot?.direction ?? down
  const s = -directionScale(sun)
  const l = directionScale(axis)
  gl.uniform4f(u.uEyeEnvironment, ...camera.position, environment?.strength ?? (environment ? 1 : 0))
  gl.uniform4f(u.uToSun, sun[0] * s, sun[1] * s, sun[2] * s, shadow?.light === 'spot' ? 1 : 0)
  gl.uniform4f(u.uLampInner, ...spot?.position ?? black, spot ? Math.cos(checkSpot(spot)) : 1)
  gl.uniform4f(u.uAxisOuter, axis[0] * l, axis[1] * l, axis[2] * l, spot ? Math.cos(spot.angle) : 0)
  gl.uniform3f(u.uSun, ...directional?.color ?? black)
  gl.uniform3f(u.uLamp, ...spot?.color ?? black)
  gl.uniform3f(u.uSky, ...environment?.sky ?? black)
  gl.uniform3f(u.uHorizon, ...environment?.horizon ?? black)
  gl.uniform3f(u.uGround, ...environment?.ground ?? black)
}

/** 共用相机、材质、阴影与 GPU 资源；只替换着色器和逐物体的灯光绑定。 */
export function createLightPass<T extends string>(
  gl: WebGLRenderingContext,
  shadowSize: number,
  fragment: string,
  names: readonly T[],
  advanced?: AdvancedPass,
) {
  checkShadowSize(gl, shadowSize)
  const resources = advanced ? advanced.resources : createLightResources(gl)
  const { program, uniforms: u } = link(gl, advanced?.color ?? lightVertex(), fragment, [
    'uProjection',
    'uModel',
    'uLightProjection',
    'uEyeEnvironment',
    'uBaseMetal',
    'uSurface',
    'uLayer',
    'uEmission',
    'uEmissiveMap',
    'uOcclusionMap',
    ...names,
    ...samplers,
  ], advanced?.attributes)
  gl.useProgram(program)
  for (let i = 0; i < samplers.length; i++) {
    gl.uniform1i(u[samplers[i]!], i)
  }
  const view = new Float32Array(16)
  const axis = new Float64Array(3)
  const model = new Float32Array(16)
  const lightView = new Float32Array(16)
  let depth: DepthPass | undefined
  const targets: ShadowTarget[] = []
  let disposed = false
  let emitting = false
  let occluding = false
  const layers: Layer[] = []

  function releaseShadow(unit: number) {
    targets[unit]?.dispose()
    delete targets[unit]
  }

  function shadowDepth() {
    return depth ??= resources.createDepth(depthFragment(), advanced)
  }

  function drawShadow(scene: Omit<PbrScene, 'environment'>, viewport: Int32Array, shadow: PbrShadow, projection: Float32Array, unit: number, source: Pick<PbrScene, 'directional' | 'spot'> = scene) {
    writeShadowProjection(projection, source, shadow)
    const framebuffer = gl.getParameter(gl.FRAMEBUFFER_BINDING)
    const read = savedReadBuffer(gl)
    try {
      // 分配附件会绑定纹理，不能覆盖另一盏灯刚生成的贴图。
      if (!targets[unit]) {
        gl.activeTexture(gl.TEXTURE0 + unit)
        targets[unit] = createShadowTarget(gl, shadowSize)
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, targets[unit]!.framebuffer)
      gl.viewport(0, 0, shadowSize, shadowSize)
      gl.clearColor(1, 1, 1, 1)
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
      shadowDepth().draw(scene.meshes, projection, true, targets[unit]!.map)
    }
    finally {
      restoreBuffers(gl, framebuffer, read)
      gl.viewport(viewport[0]!, viewport[1]!, viewport[2]!, viewport[3]!)
    }
    // 深度遍可能在纹理单元 0 采样裁切贴图，不能沿用它的活动单元。
    gl.activeTexture(gl.TEXTURE0 + unit)
    gl.bindTexture(gl.TEXTURE_2D, targets[unit]!.map)
  }

  function draw(mesh: PbrMesh, matrix: Float32Array, shadow?: PbrShadow, select?: (mesh: PbrMesh, model: Float32Array) => void) {
    const { geometry, material, scale } = mesh
    if (!advanced && (mesh.skin || mesh.morph || material.clearcoat || material.clearcoatMap || material.clearcoatNormalMap || material.clearcoatRoughnessMap)) {
      invalidPbr('Skin, morph and clearcoat require advanced PBR')
    }
    const { metallicRoughnessMap: packed, metallicMap, roughnessMap, baseColorMap, normalMap } = material
    const { emissive, emissiveMap, occlusionMap, occlusionStrength = 1 } = material
    if (!geometry.uvs && (baseColorMap || normalMap || packed || roughnessMap || metallicMap || emissiveMap || occlusionMap)) {
      invalidPbr('PBR texture maps require UVs')
    }
    if (!scale[0] || !scale[1] || !scale[2]) {
      invalidPbr('PBR mesh scale cannot be zero')
    }
    if (emissive !== undefined && !(Array.isArray(emissive) && emissive.length === 3
      && nonnegative(emissive[0]) && nonnegative(emissive[1]) && nonnegative(emissive[2]))) {
      invalidPbr('Invalid PBR emissive color')
    }
    if (!nonnegative(occlusionStrength) || occlusionStrength > 1) {
      invalidPbr('Invalid PBR occlusion strength')
    }
    select?.(mesh, matrix)
    gl.uniformMatrix4fv(u.uModel, false, matrix)
    const metal = material.metallic ?? (packed || metallicMap ? 1 : 0)
    const rough = material.roughness ?? (packed || roughnessMap ? 1 : 0.5)
    const normal = normalMap ? material.normalScale ?? 1 : 0
    const texel = shadow && mesh.receiveShadow !== false ? (shadow.filter === 'hard' ? -1 : 1 / shadowSize) : 0
    gl.uniform4f(u.uBaseMetal, ...material.baseColor ?? white, metal)
    gl.uniform4f(u.uSurface, rough, normal, shadow?.bias ?? 0.0015, texel)
    const mode = material.alphaMode
    // 负强度复用合图已采样的 R。未用的采样器指回基色，避免残留的外部纹理与下一帧渲染目标形成反馈环。
    const ao = occlusionMap ? (occlusionMap === packed ? -occlusionStrength : occlusionStrength) : 0
    gl.uniform4f(u.uLayer, Number(!!packed), material.opacity ?? 1, mode === 'BLEND' ? -1 : mode === 'MASK' ? material.alphaCutoff ?? 0.5 : 0, ao)
    const emit = !!emissive && !!(emissive[0] || emissive[1] || emissive[2])
    if (emit || emitting) {
      const mapped = emit && !!emissiveMap
      if (mapped) {
        resources.bind(6, emissiveMap)
      }
      gl.uniform1i(u.uEmissiveMap, mapped ? 6 : 0)
      gl.uniform4f(u.uEmission, ...emissive ?? black, Number(mapped))
      emitting = emit
    }
    if (ao > 0 || occluding) {
      if (ao > 0) {
        resources.bind(7, occlusionMap)
      }
      gl.uniform1i(u.uOcclusionMap, ao > 0 ? 7 : 0)
      occluding = ao > 0
    }
    resources.bind(0, baseColorMap)
    resources.bind(1, packed ?? metallicMap)
    resources.bind(2, packed ? undefined : roughnessMap)
    resources.bind(3, normal ? normalMap : undefined)
    resources.draw(geometry, false, normal !== 0 || !!material.clearcoatNormalMap)
  }

  function prepare(scene: Omit<PbrScene, 'environment'>) {
    if (disposed) {
      throw new Error('PBR renderer is disposed')
    }
    const viewport = gl.getParameter(gl.VIEWPORT) as Int32Array
    writeViewProjection(view, viewport[2]! / viewport[3]!, scene.camera, axis)
    const matrix = scene.viewProjection
    if (matrix) {
      if (matrix.length !== 16) {
        invalidPbr('Expected mat4')
      }
      view.set(matrix)
    }
    gl.disable(gl.BLEND)
    gl.disable(gl.CULL_FACE)
    gl.disable(gl.SCISSOR_TEST)
    gl.disable(gl.DITHER)
    gl.enable(gl.DEPTH_TEST)
    gl.depthMask(true)
    gl.depthFunc(gl.LESS)
    gl.clearDepth(1)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    return viewport
  }

  function render<S extends Omit<PbrScene, 'environment'>>(
    scene: S,
    lights: (scene: S, view: Float32Array) => void,
    select?: (mesh: PbrMesh, model: Float32Array) => void,
    project?: (scene: S, viewport: Int32Array) => void,
  ) {
    if (!advanced && (scene.shadows || scene.extraLights?.length)) {
      invalidPbr('Multiple shadows require advanced PBR')
    }
    const viewport = prepare(scene)
    const shadow = advanced ? advanced.shadow : scene.shadow
    try {
      if (shadow) {
        drawShadow(scene, viewport, shadow, lightView, 4)
      }
      else {
        resources.bind(4)
      }
      project?.(scene, viewport)
      gl.useProgram(program)
      gl.uniformMatrix4fv(u.uProjection, false, view)
      gl.uniformMatrix4fv(u.uLightProjection, false, lightView)
      gl.clearColor(...scene.background ?? black, 1)
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
      lights(scene, view)
      let count = 0
      for (let i = 0; i < scene.meshes.length; i++) {
        const mesh = scene.meshes[i]!
        if (mesh.material.alphaMode !== 'BLEND') {
          writeModel(model, mesh)
          draw(mesh, model, shadow, select)
          continue
        }
        // 只在透明队列扩容时分配。复用模型矩阵，不保留上一个场景的网格引用。
        const item = layers[count++] ??= { index: 0, depth: 0, matrix: new Float32Array(16) }
        item.index = i
        writeModel(item.matrix, mesh)
      }
      layers.length = count
      if (!count) {
        return
      }
      if (count > 1) {
        for (const item of layers) {
          const mesh = scene.meshes[item.index]!
          const m = item.matrix
          const { x, y, z } = advanced && (mesh.skin || mesh.morph) ? advanced.center(mesh) : resources.bounds.get(mesh.geometry)
          // 用未归一化的双精度相机轴和原始平移量，避免投影矩阵舍入翻转共面层次。
          item.depth = axis[0]! * (m[0]! * x + m[4]! * y + m[8]! * z + mesh.position[0])
            + axis[1]! * (m[1]! * x + m[5]! * y + m[9]! * z + mesh.position[1])
            + axis[2]! * (m[2]! * x + m[6]! * y + m[10]! * z + mesh.position[2])
        }
        layers.sort(byDepth)
      }
      gl.enable(gl.BLEND)
      gl.blendEquation(gl.FUNC_ADD)
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      gl.depthMask(false)
      try {
        for (const item of layers) {
          draw(scene.meshes[item.index]!, item.matrix, shadow, select)
        }
      }
      finally {
        gl.depthMask(true)
        gl.disable(gl.BLEND)
      }
    }
    finally {
      resources.endPass(5 + (advanced?.attributes.length ?? 0))
    }
  }

  function dispose() {
    if (disposed) {
      return
    }
    disposed = true
    resources.dispose()
    targets.forEach(target => target.dispose())
    gl.useProgram(null)
    if (depth) {
      gl.deleteProgram(depth.program)
    }
    gl.deleteProgram(program)
  }
  return { render, resources, dispose, program, uniforms: u, prepare, view, drawShadow, releaseShadow, shadowDepth }
}
