import type { PbrGeometry, PbrMap, PbrMesh, PbrRenderer, PbrScene, PbrShadow, PbrSkin } from '../light'
import type { DepthPass } from './resources'
import type { AtlasLighting } from './shaders'
import { linearDepth } from '../cinema/shaders'
import { checkSpot, invalidPbr } from './geometry'
import { createMorphStreams, posedCenter } from './morph'
import { analyticUniforms, bindAnalytic, createLightPass, directionScale } from './pass'
import { createLightResources } from './resources'
import { advancedShaders } from './shaders'

export interface AdvancedPbrRenderer extends PbrRenderer {
  /** 单个网格可上传的骨骼矩阵数，受顶点 uniform 上限约束。 */
  readonly jointLimit: number
  /** 至少九个顶点属性槽时支持第二组四权重。 */
  readonly influenceLimit: 4 | 8
  /** 每个形变目标占两个顶点属性槽。上限为 4，不足两个空槽时为 0。 */
  readonly morphLimit: number
  /** 主平行光和主聚光灯之外，可同时参与照明并独立投影的灯数，最多 4。 */
  readonly extraLightLimit: number
  /** 至少 11 个片元纹理单元和 20 个片元 uniform 向量时支持涂层贴图。 */
  readonly clearcoatMaps: boolean
  /** 向当前带深度附件的目标输出线性眼空间深度，编码同 CinemaTarget.depth。 */
  renderDepth: (scene: PbrScene) => void
}

interface Streams {
  data: Float32Array[]
  buffers: WebGLBuffer[]
  count: number
}

function checkStreams(data: Float32Array[], size: number, count: number) {
  for (const stream of data) {
    if (!(stream instanceof Float32Array) || stream.length !== size) {
      invalidPbr('Expected four PBR skin components per vertex per group')
    }
  }
  for (let i = 0; i < size; i += 4) {
    let sum = 0
    for (let group = 0; group < data.length; group += 2) {
      const joints = data[group]!
      const weights = data[group + 1]!
      for (let k = i; k < i + 4; k++) {
        const joint = joints[k]!
        const weight = weights[k]!
        if (!Number.isInteger(joint) || joint < 0 || joint >= count) {
          invalidPbr('PBR skin joint index out of range')
        }
        if (!(weight >= 0)) {
          invalidPbr('Invalid PBR skin weight')
        }
        sum += weight
      }
    }
    if (!(sum > 0 && Number.isFinite(Math.fround(sum)))) {
      invalidPbr('Expected positive finite PBR skin weight sum')
    }
  }
}

export function checkShadowSettings({ bias = 0.0015, filter = 'pcf' }: Pick<PbrShadow, 'bias' | 'filter'>) {
  if (!Number.isFinite(bias) || (filter !== 'pcf' && filter !== 'hard')) {
    invalidPbr('Invalid PBR shadow settings')
  }
}

function checkShadow(shadow: PbrShadow) {
  checkShadowSettings(shadow)
  if (shadow.light !== 'directional' && shadow.light !== 'spot') {
    invalidPbr('Invalid PBR shadow settings')
  }
}

export interface ShadowAtlas {
  uniforms: string[]
  shader: AtlasLighting
  project: (scene: PbrScene, viewport: Int32Array, view: Float32Array, depth: () => DepthPass, unit: number) => void
  lights: (scene: PbrScene, uniforms: Record<string, WebGLUniformLocation>, unit: number) => void
  dispose: () => void
}

export function createAdvancedPass(gl: WebGLRenderingContext, shadowSize: number, atlas?: ShadowAtlas): AdvancedPbrRenderer {
  const slots = gl.getParameter(gl.MAX_VERTEX_ATTRIBS) as number
  const units = gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS) as number
  const vectors = gl.getParameter(gl.MAX_FRAGMENT_UNIFORM_VECTORS) as number
  // 相机、模型、两盏灯的矩阵各四行，另为材质和形变权重留两行。
  const jointLimit = Math.min(256, Math.floor((gl.getParameter(gl.MAX_VERTEX_UNIFORM_VECTORS) - 18) / 4))
  if (!(jointLimit >= 1 && slots >= 7 && gl.getParameter(gl.MAX_VARYING_VECTORS) >= 8
    && units >= 8 && vectors >= 16)) {
    invalidPbr('Insufficient WebGL limits for advanced PBR')
  }
  const eight = slots >= 9
  const attributes = ['aJoints', 'aWeights']
  if (eight) {
    attributes.push('aJoints1', 'aWeights1')
  }
  const resources = createLightResources(gl)
  const skinSlots = attributes.length
  const morphLimit = Math.min(4, Math.floor((slots - 5 - skinSlots) / 2))
  const morphs = createMorphStreams(gl, resources, 5 + skinSlots, morphLimit)
  const morphLocations = new Map<WebGLProgram, WebGLUniformLocation>()
  // 图集独占一个采样器、四个级联矩阵和灯光参数，普通路径不为它预留资源。
  const available = vectors - (atlas ? 26 : 0)
  const atlasUnits = atlas ? 1 : 0
  if (atlas && (units < 9 || available < 20)) {
    invalidPbr('PBR shadow atlas requires 9 texture units and 46 fragment uniform vectors')
  }
  const clearcoatMaps = units >= 11 + atlasUnits && available >= 20
  const atlasUnit = clearcoatMaps ? 11 : 8
  const firstUnit = atlasUnit + atlasUnits
  // 每盏灯一张阴影图、四列投影矩阵、四行灯光参数，另留一行采样器。
  const extraLightLimit = Math.max(0, Math.min(4, units - firstUnit, Math.floor((available - 20) / 9)))
  const streams = new Map<PbrGeometry, Streams>()
  const locations = new Map<WebGLProgram, WebGLUniformLocation>()
  let depth: DepthPass | undefined
  let lastPalette: Float32Array | undefined
  let lastProgram: WebGLProgram | undefined
  // null 为尚未绑定，undefined 为本遍已切换到静态顶点。
  let bound: WebGLBuffer[] | null | undefined = null

  function releaseStreams(geometry: PbrGeometry) {
    const entry = streams.get(geometry)
    if (entry) {
      for (const buffer of entry.buffers) {
        gl.deleteBuffer(buffer)
      }
      streams.delete(geometry)
    }
  }

  // 同一几何只驻留一套属性。实例可共享属性、使用不同调色板，也可替换整套绑定。
  function getStreams(geometry: PbrGeometry, { joints, weights, joints1, weights1, matrices }: PbrSkin) {
    const count = matrices.length / 16
    if (!(matrices instanceof Float32Array) || !Number.isInteger(count) || !count || count > jointLimit) {
      invalidPbr(`Expected 1 to ${jointLimit} PBR skin matrices`)
    }
    const cached = streams.get(geometry)
    if (cached && cached.count === count && cached.data[0] === joints && cached.data[1] === weights
      && cached.data[2] === joints1 && cached.data[3] === weights1) {
      return cached.buffers
    }
    const data = [joints, weights]
    if (joints1 || weights1) {
      if (!eight) {
        invalidPbr('Eight PBR skin influences require nine vertex attributes')
      }
      if (!joints1 || !weights1) {
        invalidPbr('Expected both PBR joints1 and weights1')
      }
      data.push(joints1, weights1)
    }
    checkStreams(data, geometry.positions.length / 3 * 4, count)
    const buffers: WebGLBuffer[] = []
    try {
      for (const values of data) {
        buffers.push(resources.upload(values, gl.ARRAY_BUFFER))
      }
    }
    catch (error) {
      for (const buffer of buffers) {
        gl.deleteBuffer(buffer)
      }
      throw error
    }
    releaseStreams(geometry)
    streams.set(geometry, { data, buffers, count })
    return buffers
  }

  function bind(mesh: PbrMesh, program: WebGLProgram) {
    const { skin, geometry, morph } = mesh
    morphs.bind(mesh)
    if (morph) {
      let location = morphLocations.get(program)
      if (!location) {
        location = gl.getUniformLocation(program, 'uMorph') ?? invalidPbr('Missing PBR morph weights')
        morphLocations.set(program, location)
      }
      const w = morph.weights
      gl.uniform4f(location, w[0]!, w[1] ?? 0, w[2] ?? 0, w[3] ?? 0)
    }
    const buffers = skin && getStreams(geometry, skin)
    if (bound !== buffers) {
      for (let i = 0; i < skinSlots; i++) {
        const buffer = buffers?.[i]
        resources.attribute(5 + i, 4, buffer)
        if (!buffer) {
          gl.vertexAttrib4f(5 + i, i === 1 ? -1 : 0, 0, 0, 0)
        }
      }
      bound = buffers
    }
    if (!skin || (lastPalette === skin.matrices && lastProgram === program)) {
      return
    }
    let location = locations.get(program)
    if (!location) {
      location = gl.getUniformLocation(program, 'uBones[0]') ?? invalidPbr('Missing PBR skin palette')
      locations.set(program, location)
    }
    gl.uniformMatrix4fv(location, false, skin.matrices)
    lastPalette = skin.matrices
    lastProgram = program
  }

  const midpoint = { x: 0, y: 0, z: 0 }
  const { vertex, color, fragment } = advancedShaders(jointLimit, eight, morphLimit, attributes, clearcoatMaps, extraLightLimit, atlas?.shader)
  const advanced = {
    vertex,
    color,
    attributes,
    resources,
    center: (mesh: PbrMesh) => posedCenter(mesh, midpoint),
    bind,
    spotView: new Float32Array(16),
    shadow: undefined as PbrShadow | undefined,
    spot: undefined as PbrShadow | undefined,
  }
  const optional: string[] = atlas?.uniforms ?? []
  if (clearcoatMaps || extraLightLimit) {
    optional.push('uDetails')
  }
  if (clearcoatMaps) {
    optional.push('uCoatMap', 'uGlossMap', 'uCoatNormal')
  }
  const extra = Array.from({ length: extraLightLimit }, (_, i) => {
    const map = `uExtraMap[${i}]`
    const axis = `uExtraAxis[${i}]`
    const lamp = `uExtraLamp[${i}]`
    const color = `uExtraColor[${i}]`
    const settings = `uExtraShadow[${i}]`
    const projection = `uExtraProjection[${i}]`
    optional.push(map, axis, lamp, color, settings, projection)
    return { map, axis, lamp, color, settings, projection, view: new Float32Array(16) }
  })
  const pass = createLightPass(gl, shadowSize, fragment, [...analyticUniforms, 'uSpotMap', 'uSpotProjection', 'uCoat', ...optional], advanced)
  const { uniforms: u } = pass
  const source: Pick<PbrScene, 'directional' | 'spot'> = {}
  let count = 0
  let previousCount = 0

  function project(scene: PbrScene, viewport: Int32Array) {
    atlas?.project(scene, viewport, pass.view, pass.shadowDepth, atlasUnit)
    if (!advanced.shadow) {
      pass.releaseShadow(4)
    }
    if (advanced.spot) {
      pass.drawShadow(scene, viewport, advanced.spot, advanced.spotView, 5)
    }
    else {
      pass.releaseShadow(5)
    }
    // 错误中断时也记住已使用的最大范围；下一次成功绘制会回收超出的附件和采样器绑定。
    previousCount = Math.max(previousCount, count)
    for (let i = 0; i < previousCount; i++) {
      const light = scene.extraLights?.[i]
      if (!light?.shadow) {
        pass.releaseShadow(firstUnit + i)
        continue
      }
      if (light.position) {
        source.spot = light
      }
      else {
        source.directional = light
      }
      pass.drawShadow(scene, viewport, light.shadow, extra[i]!.view, firstUnit + i, source)
    }
  }

  function lights(scene: PbrScene) {
    bindAnalytic(gl, u, scene)
    atlas?.lights(scene, u, atlasUnit)
    gl.uniform1i(u.uSpotMap, advanced.spot ? 5 : 0)
    gl.uniformMatrix4fv(u.uSpotProjection, false, advanced.spotView)
    for (let i = 0; i < previousCount; i++) {
      const slot = extra[i]!
      const light = scene.extraLights?.[i]
      const shadow = light?.shadow
      gl.uniform1i(u[slot.map]!, shadow ? firstUnit + i : 0)
      if (!light) {
        continue
      }
      const d = light.direction
      const s = directionScale(d)
      gl.uniform4f(u[slot.axis]!, d[0] * s, d[1] * s, d[2] * s, light.position ? Math.cos(light.angle) : -1)
      if (light.position) {
        gl.uniform4f(u[slot.lamp]!, ...light.position, Math.cos(checkSpot(light)))
      }
      gl.uniform3f(u[slot.color]!, ...light.color)
      gl.uniform2f(u[slot.settings]!, shadow?.bias ?? 0.0015, shadow ? (shadow.filter === 'hard' ? -1 : 1 / shadowSize) : 0)
      if (shadow) {
        gl.uniformMatrix4fv(u[slot.projection]!, false, slot.view)
      }
    }
    previousCount = count
  }

  function map(location: WebGLUniformLocation, unit: number, texture?: PbrMap) {
    if (texture) {
      resources.bind(unit, texture)
    }
    gl.uniform1i(location, texture ? unit : 0)
  }

  function material(mesh: PbrMesh) {
    const { clearcoat = 0, clearcoatRoughness = 0, clearcoatMap, clearcoatRoughnessMap, clearcoatNormalMap, clearcoatNormalScale = 1 } = mesh.material
    if (!(clearcoat >= 0 && clearcoat <= 1 && clearcoatRoughness >= 0 && clearcoatRoughness <= 1 && Number.isFinite(clearcoatNormalScale))) {
      invalidPbr('Expected PBR clearcoat and roughness in [0, 1] and finite normal scale')
    }
    if ((clearcoatMap || clearcoatRoughnessMap || clearcoatNormalMap) && (!clearcoatMaps || !mesh.geometry.uvs)) {
      invalidPbr('PBR clearcoat maps require UVs, 11 texture units and 20 fragment uniform vectors')
    }
    if (clearcoatMaps) {
      map(u.uCoatMap!, 8, clearcoatMap)
      map(u.uGlossMap!, 9, clearcoatRoughnessMap)
      map(u.uCoatNormal!, 10, clearcoatNormalMap)
    }
    const receive = mesh.receiveShadow !== false
    if (atlas) {
      gl.uniform1i(u.uReceiveAtlas!, Number(receive))
    }
    if (clearcoatMaps || extraLightLimit) {
      gl.uniform4f(u.uDetails!, Number(!!clearcoatMap), Number(!!clearcoatRoughnessMap), clearcoatNormalMap ? clearcoatNormalScale : 0, receive ? count : -count)
    }
    const spot = advanced.spot
    const texel = spot && receive ? (spot.filter === 'hard' ? -1 : 1 / shadowSize) : 0
    gl.uniform4f(u.uCoat, clearcoat, clearcoatRoughness, spot?.bias ?? 0.0015, texel)
    bind(mesh, pass.program)
  }

  function setShadow(shadow: PbrShadow) {
    checkShadow(shadow)
    const { light } = shadow
    const slot = light === 'directional' ? 'shadow' : 'spot'
    if (advanced[slot]) {
      invalidPbr(`Duplicate ${light} shadow`)
    }
    advanced[slot] = shadow
  }

  return {
    jointLimit,
    morphLimit,
    extraLightLimit,
    clearcoatMaps,
    influenceLimit: eight ? 8 : 4,
    render(scene) {
      try {
        count = scene.extraLights?.length ?? 0
        if (count > extraLightLimit) {
          invalidPbr(`Expected at most ${extraLightLimit} extra PBR lights`)
        }
        for (let i = 0; i < count; i++) {
          const light = scene.extraLights![i]!
          if (light.shadow) {
            checkShadow(light.shadow)
            if ((light.shadow.light === 'spot') !== !!light.position) {
              invalidPbr('Mismatched PBR shadow light')
            }
          }
        }
        if (scene.shadows) {
          if (scene.shadow) {
            invalidPbr('PBR shadow and shadows are mutually exclusive')
          }
          for (const shadow of scene.shadows) {
            setShadow(shadow)
          }
        }
        else if (scene.shadow) {
          setShadow(scene.shadow)
        }
        pass.render(scene, lights, material, project)
      }
      finally {
        bound = null
        lastPalette = undefined
        morphs.reset()
        advanced.shadow = undefined
        advanced.spot = undefined
        source.directional = source.spot = undefined
      }
    },
    renderDepth(scene) {
      pass.prepare(scene)
      depth ??= resources.createDepth(linearDepth, advanced)
      gl.clearColor(1, 0, 0, 1)
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
      try {
        depth.draw(scene.meshes, pass.view, false)
      }
      finally {
        bound = null
        lastPalette = undefined
        morphs.reset()
        resources.endPass(5 + attributes.length)
      }
    },
    release(source) {
      if ('positions' in source) {
        releaseStreams(source)
        morphs.release(source)
      }
      resources.release(source)
    },
    dispose() {
      for (const geometry of streams.keys()) {
        releaseStreams(geometry)
      }
      locations.clear()
      morphLocations.clear()
      morphs.dispose()
      lastProgram = undefined
      atlas?.dispose()
      pass.dispose()
      if (depth) {
        gl.deleteProgram(depth.program)
        depth = undefined
      }
    },
  }
}

/** 解析环境、多灯独立投影、透明涂层与 GPU 形变蒙皮。每盏灯按需占用一张阴影图。 */
export function createAdvancedPbrRenderer(gl: WebGLRenderingContext, shadowSize = 512): AdvancedPbrRenderer {
  return createAdvancedPass(gl, shadowSize)
}
