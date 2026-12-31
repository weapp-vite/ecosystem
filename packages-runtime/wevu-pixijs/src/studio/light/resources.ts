import type { PbrGeometry, PbrMap, PbrMesh, PbrTexture } from '../light'
import { writeModel } from '../../3d/matrices'
import { compileShader } from '../../3d/program'
import { checkGeometry, computePbrTangents, createBoundsCache } from './geometry'
import { prepareTexture } from './sampler'
import { depthVertex } from './shaders'

export interface LightProgram<T extends string> {
  program: WebGLProgram
  uniforms: Record<T, WebGLUniformLocation>
}

export interface DepthPass {
  program: WebGLProgram
  draw: (meshes: readonly PbrMesh[], view: Float32Array, shadow: boolean, attachment?: WebGLTexture) => void
}

export interface VertexStreams {
  upload: (data: Float32Array, target: number) => WebGLBuffer
  attribute: (slot: number, size: number, handle?: WebGLBuffer) => void
}

export interface SkinBinding {
  attributes: readonly string[]
  vertex: string
  bind: (mesh: PbrMesh, program: WebGLProgram) => void
}

// 颜色、相机深度与投影共用属性槽；形变和骨骼只追加在这组固定槽之后。
const baseAttributes = ['aPosition', 'aNormal', 'aUV', 'aTangent', 'aColor']

export function link<T extends string>(gl: WebGLRenderingContext, vertex: string, fragment: string, names: T[], attributes?: readonly string[]): LightProgram<T> {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertex)
  let fs: WebGLShader | null = null
  let program: WebGLProgram | null = null
  try {
    fs = compileShader(gl, gl.FRAGMENT_SHADER, fragment)
    program = gl.createProgram()
    if (!program) {
      throw new Error('Cannot create PBR shader program')
    }
    gl.attachShader(program, vs)
    gl.attachShader(program, fs)
    const base = baseAttributes.length
    for (let i = 0; i < base + (attributes?.length ?? 0); i++) {
      gl.bindAttribLocation(program, i, i < base ? baseAttributes[i]! : attributes![i - base]!)
    }
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(`Cannot link PBR shader: ${gl.getProgramInfoLog(program)}`)
    }
    const uniforms = {} as Record<T, WebGLUniformLocation>
    for (const name of names) {
      const location = gl.getUniformLocation(program, name)
      if (location === null) {
        throw new Error(`Missing PBR uniform ${name}`)
      }
      uniforms[name] = location
    }
    return { program, uniforms }
  }
  catch (error) {
    gl.deleteProgram(program)
    throw error
  }
  finally {
    gl.deleteShader(vs)
    if (fs) {
      gl.deleteShader(fs)
    }
  }
}

function texture(gl: WebGLRenderingContext, width: number, height: number, pixels: Uint8Array | null, sampler?: PbrTexture['sampler']) {
  const handle = gl.createTexture()
  if (!handle) {
    throw new Error('Cannot create PBR texture')
  }
  try {
    gl.bindTexture(gl.TEXTURE_2D, handle)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, sampler?.wrapS ?? gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, sampler?.wrapT ?? gl.CLAMP_TO_EDGE)
    const filter = pixels ? gl.LINEAR : gl.NEAREST
    const min = sampler?.minFilter ?? filter
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, min)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, sampler?.magFilter ?? filter)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
    if (min >= 9984) {
      gl.generateMipmap(gl.TEXTURE_2D)
    }
    return handle
  }
  catch (error) {
    gl.deleteTexture(handle)
    throw error
  }
}

export interface ShadowTarget {
  framebuffer: WebGLFramebuffer
  map: WebGLTexture
  dispose: () => void
}

/** 阴影贴图与普通材质分开管理，分配失败时也要归还外部绑定。 */
export function createShadowTarget(gl: WebGLRenderingContext, size: number, height = size): ShadowTarget {
  const previous = gl.getParameter(gl.RENDERBUFFER_BINDING)
  const target = gl.getParameter(gl.FRAMEBUFFER_BINDING)
  const map = texture(gl, size, height, null)
  let buffer: WebGLRenderbuffer | null = null
  let framebuffer: WebGLFramebuffer | null = null
  function dispose() {
    gl.deleteFramebuffer(framebuffer)
    gl.deleteRenderbuffer(buffer)
    gl.deleteTexture(map)
  }
  try {
    buffer = gl.createRenderbuffer()
    framebuffer = gl.createFramebuffer()
    if (!buffer || !framebuffer) {
      throw new Error('Cannot allocate PBR shadow framebuffer')
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer)
    gl.bindRenderbuffer(gl.RENDERBUFFER, buffer)
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, size, height)
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, buffer)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, map, 0)
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      throw new Error('Incomplete PBR shadow framebuffer')
    }
    return { framebuffer, map, dispose }
  }
  catch (error) {
    dispose()
    throw error
  }
  finally {
    gl.bindRenderbuffer(gl.RENDERBUFFER, previous)
    gl.bindFramebuffer(gl.FRAMEBUFFER, target)
  }
}

interface Buffers {
  version: number | undefined
  length: number
  position: WebGLBuffer
  normal?: WebGLBuffer
  uv?: WebGLBuffer
  tangent?: WebGLBuffer
  color?: WebGLBuffer
  index?: WebGLBuffer
}

const streams = ['position', 'normal', 'uv', 'tangent', 'color', 'index'] as const
const white: PbrTexture = { width: 1, height: 1, pixels: new Uint8Array([255, 255, 255, 255]) }

export function createLightResources(gl: WebGLRenderingContext) {
  const textures = new Map<PbrTexture, WebGLTexture>()
  const buffers = new Map<PbrGeometry, Buffers>()
  const bounds = createBoundsCache()
  const limit = gl.getParameter(gl.MAX_TEXTURE_SIZE)
  const webgl2 = 'texStorage2D' in gl

  function bind(unit: number, source: PbrMap = white, attachment?: WebGLTexture) {
    gl.activeTexture(gl.TEXTURE0 + unit)
    if ('sampleTexture' in source) {
      const map = source.sampleTexture(gl)
      if (attachment && map === attachment) {
        throw new RangeError('PBR shadow feedback')
      }
      gl.bindTexture(gl.TEXTURE_2D, map)
      return
    }
    const handle = textures.get(source)
    if (handle) {
      gl.bindTexture(gl.TEXTURE_2D, handle)
      return
    }
    const { width, height, pixels, sampler } = prepareTexture(source, limit, webgl2)
    textures.set(source, texture(gl, width, height, pixels, sampler))
  }

  function upload(data: Float32Array | Uint16Array, target: number) {
    const handle = gl.createBuffer()
    if (!handle) {
      throw new Error('Cannot allocate PBR geometry')
    }
    try {
      gl.bindBuffer(target, handle)
      gl.bufferData(target, data, gl.STATIC_DRAW)
      return handle
    }
    catch (error) {
      gl.deleteBuffer(handle)
      throw error
    }
  }

  function attribute(slot: number, size: number, handle?: WebGLBuffer) {
    if (handle) {
      gl.bindBuffer(gl.ARRAY_BUFFER, handle)
      gl.vertexAttribPointer(slot, size, gl.FLOAT, false, 0, 0)
      gl.enableVertexAttribArray(slot)
    }
    else {
      gl.disableVertexAttribArray(slot)
    }
  }

  function refresh(handle: WebGLBuffer, values: Float32Array) {
    gl.bindBuffer(gl.ARRAY_BUFFER, handle)
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, values)
  }

  function draw(geometry: PbrGeometry, depth: boolean, normalMap: boolean, mask = false) {
    const { dynamicVersion, positions } = geometry
    let entry = buffers.get(geometry)
    if (!entry) {
      checkGeometry(geometry)
      entry = { position: upload(positions, gl.ARRAY_BUFFER), version: dynamicVersion, length: positions.length }
      buffers.set(geometry, entry)
    }
    else if (entry.version !== dynamicVersion) {
      if (entry.length !== positions.length || geometry.normals.length !== entry.length) {
        throw new RangeError('Release PBR geometry before changing topology')
      }
      // 阴影、深度和主绘制共用缓冲。同一姿态只传输已用的动态属性一次。
      refresh(entry.position, positions)
      if (entry.normal) {
        refresh(entry.normal, geometry.normals)
      }
      if (entry.tangent) {
        refresh(entry.tangent, geometry.tangents ?? computePbrTangents(geometry))
      }
      entry.version = dynamicVersion
    }
    attribute(0, 3, entry.position)
    if ((!depth || mask) && geometry.uvs) {
      entry.uv ??= upload(geometry.uvs, gl.ARRAY_BUFFER)
    }
    attribute(2, 2, depth && !mask ? undefined : entry.uv)
    const { colors } = geometry
    const rgba = colors && colors.length !== geometry.positions.length
    if (colors && (!depth || (mask && rgba))) {
      entry.color ??= upload(colors, gl.ARRAY_BUFFER)
      attribute(4, rgba ? 4 : 3, entry.color)
    }
    else {
      gl.disableVertexAttribArray(4)
      if (!depth || mask) {
        gl.vertexAttrib4f(4, 1, 1, 1, 1)
      }
    }
    if (depth) {
      gl.disableVertexAttribArray(1)
      gl.disableVertexAttribArray(3)
    }
    else {
      entry.normal ??= upload(geometry.normals, gl.ARRAY_BUFFER)
      if (normalMap) {
        entry.tangent ??= upload(geometry.tangents ?? computePbrTangents(geometry), gl.ARRAY_BUFFER)
      }
      attribute(1, 3, entry.normal)
      attribute(3, 4, normalMap ? entry.tangent : undefined)
    }
    if (geometry.indices) {
      entry.index ??= upload(geometry.indices, gl.ELEMENT_ARRAY_BUFFER)
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, entry.index)
      gl.drawElements(gl.TRIANGLES, geometry.indices.length, gl.UNSIGNED_SHORT, 0)
    }
    else {
      gl.drawArrays(gl.TRIANGLES, 0, geometry.positions.length / 3)
    }
  }

  function release(source: PbrMap | PbrGeometry) {
    if ('sampleTexture' in source) {
      return
    }
    if ('pixels' in source) {
      const map = textures.get(source)
      if (map) {
        gl.deleteTexture(map)
        textures.delete(source)
      }
    }
    else {
      bounds.release(source)
      const entry = buffers.get(source)
      if (entry) {
        for (const key of streams) {
          const handle = entry[key]
          if (handle) {
            gl.deleteBuffer(handle)
          }
        }
        buffers.delete(source)
      }
    }
  }
  function dispose() {
    for (const key of textures.keys()) {
      release(key)
    }
    for (const key of buffers.keys()) {
      release(key)
    }
  }
  function createDepth(fragment: string, skin?: SkinBinding): DepthPass {
    const { program, uniforms: u } = link(gl, depthVertex(skin?.vertex), fragment, ['uProjection', 'uModel', 'uMask'], skin?.attributes)
    const model = new Float32Array(16)
    return {
      program,
      draw(meshes: readonly PbrMesh[], view: Float32Array, shadow: boolean, attachment?: WebGLTexture) {
        gl.useProgram(program)
        gl.uniformMatrix4fv(u.uProjection, false, view)
        // 采样器默认指向单元 0。先解除上一次颜色通道的绑定，避免反馈环。
        bind(0)
        for (const mesh of meshes) {
          const m = mesh.material
          if (m.alphaMode === 'BLEND' || (shadow && mesh.castShadow === false)) {
            continue
          }
          const mask = m.alphaMode === 'MASK'
          if (mask) {
            bind(0, m.baseColorMap, attachment)
          }
          gl.uniform2f(u.uMask, m.opacity ?? 1, mask ? m.alphaCutoff ?? 0.5 : 0)
          writeModel(model, mesh)
          gl.uniformMatrix4fv(u.uModel, false, model)
          skin?.bind(mesh, program)
          draw(mesh.geometry, true, false, mask)
        }
      },
    }
  }
  // 删除仍启用的顶点缓冲后，后续使用其他程序（即使不读该属性）也可能绘制失败。
  function endPass(count = 5) {
    for (let i = 0; i < count; i++) {
      gl.disableVertexAttribArray(i)
    }
  }
  return { bind, draw, createDepth, bounds, release, dispose, endPass, upload, attribute }
}
