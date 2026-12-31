import type { CinemaPass } from './cinema'
import type { PbrScene } from './light'
import { describe, expect, it, vi } from 'vitest'
import { createCinemaTarget } from './cinema'
import { createPbrMesh, createPbrRenderer } from './light'
import { createAdvancedPbrRenderer } from './light/advanced'
import { createShadowPbrRenderer } from './light/shadows'
import { createSkyMap, createSkyRenderer } from './sky'

// 只模拟外部 GL 资源和绑定。像素效果由真实 WebGL 验收，不在这里复写着色器算法。
function context(attributeLimit = 16, vectors = 16, textureUnits = 16) {
  const live = new Set<object>()
  const attachments = new Map<object, object>()
  const external = { draw: {}, read: {}, buffer: {}, texture: {}, viewport: [7, 2, 64, 48] }
  const state = { ...external }
  const inputs: object[] = []
  const writes: object[] = []
  const outputs: number[][] = []
  const uniforms = new Map<string, number[]>()
  function setVector(name: string, ...values: number[]) {
    uniforms.set(name, values)
  }
  let unit = 0
  function allocate() {
    const handle = {}
    live.add(handle)
    return handle
  }
  function release(handle: object | null) {
    if (handle && !live.delete(handle)) {
      throw new Error('Deleted a foreign or already released handle')
    }
  }
  const ignore = vi.fn()
  const driver = {
    FRAMEBUFFER: 1,
    READ_FRAMEBUFFER: 2,
    FRAMEBUFFER_BINDING: 3,
    READ_FRAMEBUFFER_BINDING: 4,
    RENDERBUFFER_BINDING: 5,
    TEXTURE_BINDING_2D: 6,
    VIEWPORT: 7,
    FRAMEBUFFER_COMPLETE: 8,
    MAX_FRAGMENT_UNIFORM_VECTORS: 9,
    MAX_VERTEX_ATTRIBS: 10,
    MAX_VERTEX_UNIFORM_VECTORS: 11,
    MAX_TEXTURE_IMAGE_UNITS: 12,
    TEXTURE0: 0,
    getParameter: (key: number) => {
      switch (key) {
        case 3: return state.draw
        case 4: return state.read
        case 5: return state.buffer
        case 6: return state.texture
        case 7: return new Int32Array(state.viewport)
        case 9: return vectors
        case 10: return attributeLimit
        case 11: return 128
        case 12: return textureUnits
        default: return 2048
      }
    },
    viewport: (...values: number[]) => { state.viewport = values },
    createTexture: allocate,
    createRenderbuffer: allocate,
    createFramebuffer: allocate,
    createBuffer: allocate,
    createProgram: allocate,
    createShader: allocate,
    deleteTexture: release,
    deleteRenderbuffer: release,
    deleteFramebuffer: release,
    deleteBuffer: release,
    deleteProgram: release,
    deleteShader: release,
    bindFramebuffer: (target: number, value: object) => {
      if (target === 1) {
        state.draw = value
      }
      state.read = value
    },
    bindRenderbuffer: (_: number, value: object) => { state.buffer = value },
    bindTexture: (_: number, value: object) => {
      inputs[unit] = value
      state.texture = value
    },
    activeTexture: (index: number) => { unit = index },
    framebufferTexture2D: (_: number, _slot: number, _target: number, value: object) => attachments.set(state.draw, value),
    getFramebufferAttachmentParameter: () => attachments.get(state.draw),
    checkFramebufferStatus: vi.fn(() => 8),
    getProgramParameter: () => true,
    getShaderParameter: () => true,
    getUniformLocation: (_: object, name: string) => name,
    drawArrays: () => {
      const destination = attachments.get(state.draw)
      if (!destination) {
        if (state.draw !== external.draw) {
          throw new Error('Wrong output framebuffer')
        }
        outputs.push(state.viewport)
      }
      else {
        if (inputs[0] === destination) {
          throw new Error('Texture feedback loop')
        }
        writes.push(destination)
      }
    },
    attachShader: ignore,
    bindAttribLocation: ignore,
    bindBuffer: ignore,
    bufferData: ignore,
    clear: ignore,
    clearColor: ignore,
    clearDepth: ignore,
    colorMask: ignore,
    compileShader: ignore,
    depthFunc: ignore,
    depthMask: ignore,
    disable: ignore,
    disableVertexAttribArray: ignore,
    enable: ignore,
    enableVertexAttribArray: ignore,
    framebufferRenderbuffer: ignore,
    linkProgram: ignore,
    pixelStorei: ignore,
    renderbufferStorage: ignore,
    shaderSource: ignore,
    texImage2D: ignore,
    texParameteri: ignore,
    uniform1i: setVector,
    uniform2f: ignore,
    uniform3f: setVector,
    uniform4f: setVector,
    uniform4fv: (name: string, values: Float32Array) => uniforms.set(name, [...values]),
    uniformMatrix4fv: ignore,
    useProgram: ignore,
    vertexAttribPointer: ignore,
    vertexAttrib4f: ignore,
  }
  return { gl: driver as unknown as WebGLRenderingContext, driver, external, state, live, writes, inputs, outputs, uniforms }
}

function scene(): PbrScene {
  return {
    meshes: [createPbrMesh({
      positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
    })],
    camera: { position: [0, 0, 3], target: [0, 0, 0] },
  }
}

const stack: CinemaPass[] = [
  { type: 'ssao', radius: 0.5, strength: 2 },
  { type: 'bloom', threshold: 0.5, strength: 2, radius: 5 },
  { type: 'fxaa' },
  { type: 'dof', focus: 3, range: 2, radius: 4 },
]

const gradient = { sky: [2, 1, 0], horizon: [0, 3, 1], ground: [0, 0, 1], strength: 0.5 } as const
const lights = [{ position: [0, 1, 3], color: [4, 2, 1] }] as const

it('switches a minimum-budget sky renderer between a panorama, shadowed gradient and direct light alone', () => {
  const { gl, live, inputs, outputs, uniforms } = context()
  const renderer = createSkyRenderer(gl)
  const input = scene()
  const map = createSkyMap({ width: 1, height: 1, pixels: new Float32Array([2, 1, 0]) })
  renderer.render({ ...input, lights, environment: { map } })
  const texture = inputs[5]!
  expect(outputs).toHaveLength(2)
  renderer.render({
    ...input,
    lights,
    directional: { direction: [0, -1, 0], color: [1, 2, 3] },
    shadow: { light: 'directional', center: [0, 0, 0], radius: 2 },
    environment: gradient,
  })
  expect(outputs).toHaveLength(3)
  expect(inputs[5]).not.toBe(texture)
  expect(uniforms.get('uAtlas')![0]).toBe(0)
  expect(uniforms.get('uSky')).toEqual(gradient.sky)
  expect(uniforms.get('uGround')).toEqual(gradient.ground)
  expect(uniforms.get('uHorizon')).toEqual(gradient.horizon)
  expect(uniforms.get('uEyeEnvironment')).toEqual([0, 0, 3, 0.5])
  expect(uniforms.get('uLights[0]')!.slice(4, 7)).toEqual([1, 2, 3])
  expect(uniforms.get('uLights[0]')!.slice(16, 19)).toEqual(lights[0].color)
  renderer.render({ ...input, environment: gradient })
  expect(uniforms.get('uLights[0]')!.every(value => value === 0)).toBe(true)
  renderer.render({ ...input, lights, environment: { map, background: false } })
  expect(inputs[5]).toBe(texture)
  expect(uniforms.get('uAtlas')![0]).toBe(1)
  expect(outputs).toHaveLength(5)
  renderer.render({ ...input, lights })
  expect(uniforms.get('uEyeEnvironment')).toEqual([0, 0, 3, 0])
  renderer.release(map)
  expect(live.has(texture)).toBe(false)
  renderer.dispose()
  expect(live.size).toBe(0)
})

it('rejects invalid light factors and maps without UVs and resets emissive and occlusion state on material changes', () => {
  const { gl, inputs, uniforms, live } = context()
  const renderer = createPbrRenderer(gl)
  const input = scene()
  const mesh = input.meshes[0]!
  const image = { width: 1, height: 1, pixels: new Uint8Array([128, 64, 32, 0]) }
  for (const material of [{ emissiveMap: image }, { occlusionMap: image }]) {
    mesh.material = material
    expect(() => renderer.render(input)).toThrow(/UVs/)
  }
  mesh.material = { emissive: [0, -1, 0] }
  expect(() => renderer.render(input)).toThrow(/emissive/)
  mesh.material = { occlusionStrength: NaN }
  expect(() => renderer.render(input)).toThrow(/occlusion/)
  mesh.geometry.uvs = new Float32Array(6)
  mesh.material = { emissive: [2, 0, 1], emissiveMap: image, occlusionMap: { ...image } }
  renderer.render({ ...input, environment: gradient })
  const emission = inputs[uniforms.get('uEmissiveMap')![0]!]!
  const occlusion = inputs[uniforms.get('uOcclusionMap')![0]!]!
  expect(live.has(emission)).toBe(true)
  expect(live.has(occlusion)).toBe(true)
  expect(emission).not.toBe(occlusion)
  expect(inputs.length).toBeLessThanOrEqual(8)
  mesh.material = { emissive: [0, 1, 0] }
  renderer.render(input)
  expect(uniforms.get('uEmission')!.slice(0, 3)).toEqual([0, 1, 0])
  expect(inputs[uniforms.get('uEmissiveMap')![0]!]).not.toBe(emission)
  expect(inputs[uniforms.get('uOcclusionMap')![0]!]).not.toBe(occlusion)
  mesh.material = {}
  renderer.render(input)
  expect(uniforms.get('uEmission')!.slice(0, 3)).toEqual([0, 0, 0])
  renderer.release(image)
  expect(live.has(emission)).toBe(false)
  expect(live.has(occlusion)).toBe(true)
  renderer.dispose()
  expect(live.size).toBe(0)
})

describe('advanced PBR', () => {
  const sun = { light: 'directional', radius: 2, center: [0, 0, 0], bias: 0.002 } as const
  const lamp = { light: 'spot', near: 0.5, far: 5, filter: 'hard', bias: 0.004 } as const
  const directional = { direction: [0, 0, -1], color: [1, 0, 0] } as const
  const spot = { ...directional, position: [0, 0, 2], color: [0, 1, 0], angle: 0.7 } as const

  it('keeps two distinct shadow attachments through reordered light selections, then drops both on unlit frames', () => {
    const { gl, live, writes, inputs, uniforms, state, external } = context()
    const renderer = createAdvancedPbrRenderer(gl, 32)
    const input = { ...scene(), directional, spot, environment: gradient }
    const mesh = input.meshes[0]!
    mesh.material = { clearcoat: 0.7, clearcoatRoughness: 0.2 }
    renderer.render({ ...input, shadows: [lamp, sun] })
    const map = (name: string) => inputs[uniforms.get(name)![0]!]
    const sunlight = map('uShadowMap')
    const lamplight = map('uSpotMap')
    expect(lamplight).not.toBe(sunlight)
    expect(writes).toContain(sunlight)
    expect(writes).toContain(lamplight)
    expect(state.draw).toBe(external.draw)
    expect(state.read).toBe(external.read)
    expect(state.viewport).toEqual(external.viewport)
    expect(uniforms.get('uSky')).toEqual(gradient.sky)
    expect(() => renderer.render({ ...input, shadows: [sun, sun] })).toThrow(/Duplicate/)
    expect(() => renderer.render({ ...input, shadow: lamp, shadows: [sun] })).toThrow(/mutually exclusive/)
    writes.length = 0
    renderer.render({ ...input, shadows: [sun, lamp] })
    expect(map('uShadowMap')).toBe(sunlight)
    expect(map('uSpotMap')).toBe(lamplight)
    writes.length = 0
    renderer.render({ ...input, shadow: lamp })
    expect(writes).toContain(lamplight)
    expect(writes).not.toContain(sunlight)
    expect(map('uShadowMap')).not.toBe(sunlight)
    renderer.render(scene())
    expect(map('uSpotMap')).not.toBe(lamplight)
    renderer.dispose()
    expect(live.size).toBe(0)
  })

  it('releases shared skin streams with their geometry and restores the caller target after invalid skin in a shadow pass', () => {
    const { gl, live, state, external } = context()
    const renderer = createAdvancedPbrRenderer(gl)
    const input = scene()
    const mesh = input.meshes[0]!
    const staticMesh = createPbrMesh(mesh.geometry)
    input.meshes = [staticMesh, mesh]
    input.directional = directional
    input.shadow = sun
    renderer.render(input)
    renderer.renderDepth(input)
    const baseline = live.size
    const matrices = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
    const joints1 = new Float32Array(12)
    mesh.skin = { joints: new Float32Array(12), weights: new Float32Array(12), matrices, joints1, weights1: new Float32Array(12).fill(0.25) }
    joints1[11] = 1
    expect(() => renderer.render(input)).toThrow(/joint index/)
    expect(state.draw).toBe(external.draw)
    expect(state.read).toBe(external.read)
    expect(state.viewport).toEqual(external.viewport)
    joints1[11] = 0
    renderer.render(input)
    const active = live.size
    expect(active).toBeGreaterThan(baseline)
    matrices[12] = 0.75
    renderer.renderDepth(input)
    renderer.render(input)
    expect(live.size).toBe(active)
    renderer.release(mesh.geometry)
    mesh.skin = undefined
    renderer.render(input)
    expect(live.size).toBe(baseline)
    renderer.dispose()
    expect(live.size).toBe(0)
  })

  it('rejects excessive palettes, missing influences and unsupported meshes instead of drawing the bind pose', () => {
    const { gl, live } = context(8)
    const renderer = createAdvancedPbrRenderer(gl)
    const input = scene()
    const mesh = input.meshes[0]!
    const joints = new Float32Array(12)
    const weights = new Float32Array(12).fill(0.25)
    const matrices = new Float32Array(16)
    mesh.skin = { joints, weights, matrices, joints1: joints, weights1: weights }
    expect(() => renderer.render(input)).toThrow(/nine vertex attributes/)
    mesh.skin = { joints, weights, matrices: new Float32Array(28 * 16) }
    expect(() => renderer.renderDepth(input)).toThrow(/matrices/)
    mesh.skin = { joints, weights: new Float32Array(12), matrices }
    expect(() => renderer.render(input)).toThrow(/weight sum/)
    renderer.dispose()
    const target = createCinemaTarget(gl, 64, 48)
    expect(() => target.capture(input)).toThrow(/advanced PBR/)
    target.dispose()
    expect(live.size).toBe(0)
  })
})

describe('PBR shadow atlas', () => {
  const directional = { direction: [1, -1, 0], color: [1, 1, 1] } as const
  const point = { position: [1, 2, 3], color: [4, 5, 6], shadow: { near: 0.1, far: 10 } } as const
  const cascades = { splits: [3, 6, 12, 24] }

  it('rejects unsupported hardware, invalid splits and oversized layouts before drawing a partial frame', () => {
    expect(() => createShadowPbrRenderer(context(16, 45).gl)).toThrow(/uniform/)
    expect(() => createShadowPbrRenderer(context(16, 64, 8).gl)).toThrow(/texture units/)
    const { gl, outputs, writes, live } = context(16, 64)
    const renderer = createShadowPbrRenderer(gl, 600)
    const input = { ...scene(), directional }
    for (const splits of [[3], [3, 2], [3, 3 + 1e-9], [3, 1001], [1, 2, 3, 4, 5]]) {
      expect(() => renderer.render({ ...input, cascades: { splits } })).toThrow(/cascade/)
    }
    expect(() => renderer.render({ ...input, cascades, point })).toThrow(/size limit/)
    expect(() => renderer.render({ ...input, point: { ...point, shadow: { near: 1, far: 1 } } })).toThrow(/near/)
    expect(outputs).toHaveLength(0)
    expect(writes).toHaveLength(0)
    renderer.render({ ...input, point })
    expect(outputs).toHaveLength(1)
    renderer.dispose()
    expect(live.size).toBe(0)
  })

  it('recovers from sampling its own mask attachment, reuses one atlas and releases it when disabled', () => {
    const { gl, live, external, state, writes, outputs, inputs } = context(16, 64)
    const renderer = createShadowPbrRenderer(gl, 128)
    const input = { ...scene(), directional, cascades, point }
    const actor = input.meshes[0]!
    actor.geometry.uvs = new Float32Array(6)
    actor.material = {
      alphaMode: 'MASK',
      baseColorMap: {
        width: 1,
        height: 1,
        sampleTexture: gl => gl.getFramebufferAttachmentParameter(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.FRAMEBUFFER_ATTACHMENT_OBJECT_NAME),
      },
    }
    expect(() => renderer.render(input)).toThrow(/feedback/)
    expect(state.draw).toBe(external.draw)
    expect(state.read).toBe(external.read)
    expect(state.viewport).toEqual(external.viewport)
    expect(outputs).toHaveLength(0)
    actor.material = {}
    renderer.render(input)
    const texture = writes[0]!
    expect(inputs).toContain(texture)
    renderer.render(input)
    expect(new Set(writes).size).toBe(1)
    expect(live.has(texture)).toBe(true)
    renderer.render(scene())
    expect(live.has(texture)).toBe(false)
    renderer.render(input)
    renderer.dispose()
    expect(live.size).toBe(0)
  })
})

describe('cinema target', () => {
  it('samples emission and shared ORM only in the color pass, never for masked shadows or camera depth', () => {
    const { gl, live, inputs, writes } = context()
    const target = createCinemaTarget(gl, 63, 41)
    const input = scene()
    const mesh = input.meshes[0]!
    const orm = { width: 1, height: 1, sampleTexture: vi.fn(() => ({})) }
    const light = { width: 1, height: 1, sampleTexture: vi.fn(() => ({})) }
    mesh.geometry.uvs = new Float32Array(6)
    mesh.material = {
      alphaMode: 'MASK',
      metallicRoughnessMap: orm,
      occlusionMap: orm,
      emissive: [1, 0, 0],
      emissiveMap: light,
    }
    target.capture({
      ...input,
      environment: gradient,
      directional: { direction: [0, -1, 0], color: [1, 2, 3] },
      shadow: { light: 'directional', center: [0, 0, 0], radius: 2 },
    })
    expect(writes).toHaveLength(3)
    expect(writes).toContain(target.depth)
    expect(writes).toContain(target.color)
    expect(orm.sampleTexture).toHaveBeenCalledTimes(1)
    expect(light.sampleTexture).toHaveBeenCalledTimes(1)
    expect(inputs.length).toBeLessThanOrEqual(8)
    mesh.material = { emissiveMap: light, occlusionMap: orm, occlusionStrength: 0 }
    target.capture({ ...input, environment: gradient })
    expect(orm.sampleTexture).toHaveBeenCalledTimes(1)
    expect(light.sampleTexture).toHaveBeenCalledTimes(1)
    target.dispose()
    expect(live.size).toBe(0)
  })

  it('rolls back both attachments without losing separate WebGL2 read and draw bindings', () => {
    const { gl, driver, state, external, live } = context()
    driver.checkFramebufferStatus.mockReturnValueOnce(8).mockReturnValueOnce(0)
    expect(() => createCinemaTarget(gl, 63, 41)).toThrow(/Incomplete/)
    expect(live.size).toBe(0)
    expect(state.draw).toBe(external.draw)
    expect(state.read).toBe(external.read)
    expect(state.buffer).toBe(external.buffer)
    expect(state.texture).toBe(external.texture)
  })

  it('recovers from an incomplete temporary buffer on WebGL1 without invalidating the captured image', () => {
    const { gl, driver, live, state, external, inputs, outputs } = context()
    Reflect.deleteProperty(driver, 'READ_FRAMEBUFFER_BINDING')
    const target = createCinemaTarget(gl, 63, 41)
    target.capture(scene())
    target.present([])
    outputs.length = 0
    const before = live.size
    driver.checkFramebufferStatus.mockReturnValueOnce(0)
    expect(() => target.present(stack)).toThrow(/Incomplete/)
    expect(state.draw).toBe(external.draw)
    expect(state.viewport).toEqual(external.viewport)
    expect(live.size).toBe(before)
    target.present([])
    expect(inputs[0]).toBe(target.color)
    expect(outputs).toEqual([external.viewport])
    target.dispose()
    expect(live.size).toBe(0)
  })

  it('keeps both source textures intact through repeated compositions and outputs to the original viewport', () => {
    const { gl, live, state, external, inputs, writes, outputs } = context()
    const target = createCinemaTarget(gl, 63, 41)
    expect(() => target.present([])).toThrow(/Capture/)
    target.capture(scene())
    expect(writes).toContain(target.color)
    expect(writes).toContain(target.depth)
    expect(target.color).not.toBe(target.depth)
    writes.length = 0
    target.present(stack)
    expect(inputs[1]).toBe(target.depth)
    const count = live.size
    target.present(stack)
    expect(live.size).toBe(count)
    target.present([])
    expect(inputs[0]).toBe(target.color)
    expect(writes).not.toContain(target.color)
    expect(writes).not.toContain(target.depth)
    expect(outputs).toEqual([external.viewport, external.viewport, external.viewport])
    expect(state.read).toBe(external.read)
    target.dispose()
    target.dispose()
    expect(live.size).toBe(0)
    expect(() => target.capture(scene())).toThrow(/disposed/)
    expect(() => target.present(stack)).toThrow(/disposed/)
  })

  it('reuses the lighting cache across environment changes and retires it after failed captures', () => {
    const { gl, live, state, external, inputs, writes } = context()
    const target = createCinemaTarget(gl, 63, 41)
    const { meshes, camera } = scene()
    const map = createSkyMap({ width: 1, height: 1, pixels: new Float32Array([2, 1, 0]) })
    target.capture({ meshes, camera, lights, environment: { map } })
    const texture = inputs[5]!
    expect(writes.filter(output => output === target.color)).toHaveLength(2)
    expect(writes.filter(output => output === target.depth)).toHaveLength(1)
    target.present(stack)
    const count = live.size
    writes.length = 0
    target.capture({ meshes, camera, lights, environment: gradient })
    expect(writes.filter(output => output === target.color)).toHaveLength(1)
    expect(writes.filter(output => output === target.depth)).toHaveLength(1)
    target.capture({ meshes, camera, environment: gradient })
    target.capture({ meshes, camera, lights })
    target.capture({ meshes, camera, lights, environment: { map } })
    expect(inputs[5]).toBe(texture)
    expect(live.size).toBe(count)
    expect(() => target.capture({ meshes, camera, lights: [{ position: [0, 0, 1], color: [NaN, 1, 1] }] })).toThrow()
    expect(() => target.present([])).toThrow(/Capture/)
    expect(state.draw).toBe(external.draw)
    expect(state.viewport).toEqual(external.viewport)
    target.release(meshes[0]!.geometry)
    target.capture({ meshes, camera, lights })
    target.present([])
    target.dispose()
    expect(live.size).toBe(0)
  })

  it('restores the destination after a partial pass failure and refuses stale frames after a failed capture', () => {
    const { gl, live, state, external, outputs } = context()
    const target = createCinemaTarget(gl, 63, 41)
    const input = scene()
    target.capture(input)
    expect(() => target.present([...stack, { type: 'dof', focus: 3, range: 0, radius: 4 }])).toThrow(/range/)
    expect(state.draw).toBe(external.draw)
    expect(state.read).toBe(external.read)
    expect(state.viewport).toEqual(external.viewport)
    expect(outputs).toEqual([])
    target.present([])
    input.meshes[0]!.scale[1] = 0
    expect(() => target.capture(input)).toThrow(/scale/)
    expect(state.draw).toBe(external.draw)
    expect(state.viewport).toEqual(external.viewport)
    expect(() => target.present(stack)).toThrow(/Capture/)
    target.dispose()
    expect(live.size).toBe(0)
  })
})
