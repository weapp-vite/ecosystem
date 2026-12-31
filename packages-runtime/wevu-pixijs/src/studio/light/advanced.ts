import type { PbrGeometry, PbrMesh, PbrRenderer, PbrScene, PbrShadow, PbrSkin } from '../light'
import type { DepthPass } from './resources'
import { linearDepth } from '../cinema/shaders'
import { invalidPbr } from './geometry'
import { analyticUniforms, bindAnalytic, createLightPass } from './pass'
import { createLightResources } from './resources'
import { advancedShaders } from './shaders'

export interface AdvancedPbrRenderer extends PbrRenderer {
  /** 单个网格可上传的骨骼矩阵数，受顶点 uniform 上限约束。 */
  readonly jointLimit: number
  /** 至少九个顶点属性槽时支持第二组四权重。 */
  readonly influenceLimit: 4 | 8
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

/** 解析环境、双灯独立投影、透明涂层与 GPU 蒙皮。每个渲染器最多持有两张阴影图和三个绘制程序。 */
export function createAdvancedPbrRenderer(gl: WebGLRenderingContext, shadowSize = 512): AdvancedPbrRenderer {
  const slots = gl.getParameter(gl.MAX_VERTEX_ATTRIBS) as number
  // 相机、模型、两盏灯的矩阵各四行，另为材质和对齐留两行。
  const jointLimit = Math.min(256, Math.floor((gl.getParameter(gl.MAX_VERTEX_UNIFORM_VECTORS) - 18) / 4))
  if (!(jointLimit >= 1 && slots >= 7 && gl.getParameter(gl.MAX_VARYING_VECTORS) >= 8
    && gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS) >= 8 && gl.getParameter(gl.MAX_FRAGMENT_UNIFORM_VECTORS) >= 16)) {
    invalidPbr('Insufficient WebGL limits for advanced PBR')
  }
  const eight = slots >= 9
  const attributes = ['aJoints', 'aWeights']
  if (eight) {
    attributes.push('aJoints1', 'aWeights1')
  }
  const resources = createLightResources(gl)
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

  function bind({ skin, geometry }: PbrMesh, program: WebGLProgram) {
    const buffers = skin && getStreams(geometry, skin)
    if (bound !== buffers) {
      for (let i = 0; i < attributes.length; i++) {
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

  // 只有多个混合图元需要重算当前姿态的局部包围盒中心。与顶点着色器一致，
  // 两组权重合计归一化；仅保留中心，不分配变形顶点数组或缓存动态调色板。
  const midpoint = { x: 0, y: 0, z: 0 }
  function center(geometry: PbrGeometry, skin: PbrSkin) {
    const { positions } = geometry
    const { joints, weights, joints1, weights1, matrices: m } = skin
    const count = joints1 && weights1 ? 8 : 4
    let x0 = Infinity
    let y0 = Infinity
    let z0 = Infinity
    let x1 = -Infinity
    let y1 = -Infinity
    let z1 = -Infinity
    for (let p = 0, base = 0; p < positions.length; p += 3, base += 4) {
      const x = positions[p]!
      const y = positions[p + 1]!
      const z = positions[p + 2]!
      let sum = 0
      let a = 0
      let b = 0
      let c = 0
      for (let k = 0; k < count; k++) {
        const i = base + (k & 3)
        const w = (k < 4 ? weights : weights1!)[i]!
        if (!w) {
          continue
        }
        const j = (k < 4 ? joints : joints1!)[i]! * 16
        a += w * (m[j]! * x + m[j + 4]! * y + m[j + 8]! * z + m[j + 12]!)
        b += w * (m[j + 1]! * x + m[j + 5]! * y + m[j + 9]! * z + m[j + 13]!)
        c += w * (m[j + 2]! * x + m[j + 6]! * y + m[j + 10]! * z + m[j + 14]!)
        sum += w
      }
      a /= sum
      b /= sum
      c /= sum
      x0 = Math.min(x0, a)
      x1 = Math.max(x1, a)
      y0 = Math.min(y0, b)
      y1 = Math.max(y1, b)
      z0 = Math.min(z0, c)
      z1 = Math.max(z1, c)
    }
    midpoint.x = (x0 + x1) / 2
    midpoint.y = (y0 + y1) / 2
    midpoint.z = (z0 + z1) / 2
    return midpoint
  }

  const { vertex, color, fragment } = advancedShaders(jointLimit, eight)
  const advanced = {
    vertex,
    color,
    attributes,
    resources,
    center,
    bind,
    spotView: new Float32Array(16),
    shadow: undefined as PbrShadow | undefined,
    spot: undefined as PbrShadow | undefined,
  }
  const pass = createLightPass(gl, shadowSize, fragment, [...analyticUniforms, 'uSpotMap', 'uSpotProjection', 'uCoat'], advanced)
  const { uniforms: u } = pass

  function lights(scene: PbrScene) {
    bindAnalytic(gl, u, scene)
    gl.uniform1i(u.uSpotMap, advanced.spot ? 5 : 0)
    gl.uniformMatrix4fv(u.uSpotProjection, false, advanced.spotView)
  }

  function material(mesh: PbrMesh) {
    const { clearcoat = 0, clearcoatRoughness = 0 } = mesh.material
    if (!(clearcoat >= 0 && clearcoat <= 1 && clearcoatRoughness >= 0 && clearcoatRoughness <= 1)) {
      invalidPbr('Expected PBR clearcoat and roughness in [0, 1]')
    }
    const spot = advanced.spot
    const texel = spot && mesh.receiveShadow !== false ? (spot.filter === 'hard' ? -1 : 1 / shadowSize) : 0
    gl.uniform4f(u.uCoat, clearcoat, clearcoatRoughness, spot?.bias ?? 0.0015, texel)
    bind(mesh, pass.program)
  }

  function setShadow(shadow: PbrShadow) {
    const { light, bias = 0.0015, filter = 'pcf' } = shadow
    if ((light !== 'directional' && light !== 'spot') || !Number.isFinite(bias) || (filter !== 'pcf' && filter !== 'hard')) {
      invalidPbr('Invalid PBR shadow settings')
    }
    const slot = light === 'directional' ? 'shadow' : 'spot'
    if (advanced[slot]) {
      invalidPbr(`Duplicate ${light} shadow`)
    }
    advanced[slot] = shadow
  }

  return {
    jointLimit,
    influenceLimit: eight ? 8 : 4,
    render(scene) {
      try {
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
        pass.render(scene, lights, material)
      }
      finally {
        bound = null
        lastPalette = undefined
        advanced.shadow = undefined
        advanced.spot = undefined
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
        resources.endPass(5 + attributes.length)
      }
    },
    release(source) {
      if ('positions' in source) {
        releaseStreams(source)
      }
      resources.release(source)
    },
    dispose() {
      for (const geometry of streams.keys()) {
        releaseStreams(geometry)
      }
      locations.clear()
      lastProgram = undefined
      pass.dispose()
      if (depth) {
        gl.deleteProgram(depth.program)
        depth = undefined
      }
    },
  }
}
