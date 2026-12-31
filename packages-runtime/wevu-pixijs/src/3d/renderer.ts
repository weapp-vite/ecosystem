import type { Image2D } from '../2d'
import type { SpriteFrame2D } from '../2d/spriteFrame'
import type { CanvasTarget } from '../canvas'
import type { PlaneImageSize } from './geometry'
import type { Material3D, MaterialBinding, TransparentDraw } from './material'
import type { ProjectionPickingScratch, ScreenRay } from './matrices'
import type { MeshProgram } from './program'
import type { MeshTexture } from './textures'
import type { Box3DOptions, BoxHit3D, Camera3D, CanvasRenderer3D, Mesh3D, Plane3D, Plane3DOptions, Renderer3DOptions } from './types'
import { resizeCanvas } from '../canvas'
import { sourceImageHeight, sourceImageWidth } from '../imageSize'
import { intersectBox } from './boxPicking'
import { activeContexts, watchCanvasContext } from './contextRecovery'
import { buildBoxGeometry, createBoxUVs, FLOATS_PER_VERTEX, PLANE_GEOMETRY_FLOATS, PLANE_VERTEX_FLOATS, writePlaneGeometry } from './geometry'
import { retainPrograms } from './material'
import { multiplyLeft, pickProjectedPoint, projectPoint, writeModel, writeScreenRay, writeViewProjection } from './matrices'
import { intersectScreenPlane } from './planeProjection'
import { COLOR_ATTRIBUTE, createMeshProgram, NORMAL_ATTRIBUTE, POSITION_ATTRIBUTE, sameFloats, UV_ATTRIBUTE } from './program'
import { assertTextureImage, createTextureStore } from './textures'

type GL = WebGLRenderingContext
type MeshKind = 'mesh' | 'box' | 'plane'
type MeshSetup = Omit<Plane3DOptions, 'color' | 'frame'> & Pick<Box3DOptions, 'size'> & { uvs?: Float32Array, normals?: Float32Array, dynamic?: { dirty: boolean } }

interface StaticVertices {
  vertices: Float32Array
  buffer?: WebGLBuffer
  refs: number
}

interface MeshBuffer {
  shared?: StaticVertices
  buffer?: WebGLBuffer
  vertexCount: number
  kind: MeshKind
  alphaCutoff: number
  uvs?: WebGLBuffer
  texture?: MeshTexture
  image?: Image2D
  frameImageSize?: PlaneImageSize
  material?: Material3D
  solid?: MaterialBinding
  mapped?: MaterialBinding
  normalBuffer?: WebGLBuffer
  dynamic?: { dirty: boolean }
  source?: { vertices: Float32Array, uvs?: Float32Array, normals?: Float32Array }
}

interface RendererState {
  canvas: CanvasTarget
  gl: GL
  supportsMeshAlpha: boolean
  textureFilter: number
  isLost?: () => boolean
  dropPrograms?: () => void
  program?: MeshProgram
  texturedProgram?: MeshProgram
  cutoutProgram?: MeshProgram
  textures?: ReturnType<typeof createTextureStore>
  boxUVs?: WebGLBuffer
  boxUVSource?: () => Float32Array
  boxNormals?: WebGLBuffer
  planeNormals?: WebGLBuffer
  geometry?: (vertices: Float32Array) => StaticVertices
  buffers: Map<Mesh3D, MeshBuffer>
  viewProjection: Float32Array
  cameraCache: Float64Array
  transform: Float32Array
  // CPU 求交不沿用上传到 GPU 的单精度矩阵，避免平行和裁剪边界偏移。
  rayProjection?: Float64Array
  pickRay?: ScreenRay
  planeRay?: ScreenRay
  projectedPick?: ProjectionPickingScratch
  width?: number
  height?: number
  boxVertices?: Float32Array
  planeVertices?: Float32Array
}

const empty = {}
const STRIDE = FLOATS_PER_VERTEX * Float32Array.BYTES_PER_ELEMENT
const COLOR_OFFSET = 3 * Float32Array.BYTES_PER_ELEMENT

function viewWidth(live: RendererState) {
  return live.width ?? live.canvas.width
}

function viewHeight(live: RendererState) {
  return live.height ?? live.canvas.height
}

function initializeContext(gl: GL, isLost?: () => boolean): MeshProgram {
  gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  gl.disable(gl.SCISSOR_TEST)
  gl.disable(gl.BLEND)
  gl.disable(gl.CULL_FACE)
  gl.disable(gl.STENCIL_TEST)
  gl.colorMask(true, true, true, true)
  gl.depthRange(0, 1)
  return createMeshProgram(gl, 'solid', isLost)
}

function createState(canvas: CanvasTarget, scaleMode: Renderer3DOptions['scaleMode'], waitingForHost?: () => boolean): RendererState {
  const context = canvas.getContext('webgl')
  if (!context) {
    throw new Error('Canvas does not provide a WebGL1 context')
  }
  const gl = context as GL
  if (activeContexts.has(gl)) {
    throw new Error('WebGL context already has a live 3D renderer')
  }
  const attributes = gl.getContextAttributes()
  if (!attributes?.depth) {
    throw new Error('WebGL context must have a depth buffer')
  }

  const isLost = waitingForHost && (() => waitingForHost() || gl.isContextLost?.() === true)
  activeContexts.add(gl)
  try {
    return {
      canvas,
      gl,
      supportsMeshAlpha: attributes.alpha === false || attributes.premultipliedAlpha !== false,
      textureFilter: scaleMode === 'nearest' ? gl.NEAREST : gl.LINEAR,
      isLost,
      buffers: new Map(),
      viewProjection: new Float32Array(16),
      cameraCache: new Float64Array(8),
      transform: new Float32Array(16),
      program: initializeContext(gl, isLost),
    }
  }
  catch (error) {
    activeContexts.delete(gl)
    throw error
  }
}

function uploadVertices(gl: WebGLRenderingContext, vertices: Float32Array, isLost?: () => boolean, usage: GLenum = gl.STATIC_DRAW): WebGLBuffer {
  const buffer = gl.createBuffer()
  if (!buffer) {
    throw new Error('Could not create WebGL mesh buffer')
  }

  try {
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.bufferData(gl.ARRAY_BUFFER, vertices, usage)
    const error = gl.getError()
    if (error !== gl.NO_ERROR) {
      throw new Error(`Could not upload WebGL mesh vertices (0x${error.toString(16)})`)
    }
    return buffer
  }
  catch (error) {
    if (!isLost?.()) {
      gl.deleteBuffer(buffer)
    }
    throw error
  }
}

function prepareMaterial(live: RendererState, data: MeshBuffer, image?: Image2D) {
  const material = data.material
  if (!material) {
    return
  }
  if (image) {
    data.mapped ||= material.acquire(live.gl, live.program!, data.alphaCutoff > 0 ? 'cutout' : 'textured', live.isLost)
  }
  else {
    data.solid ||= material.acquire(live.gl, live.program!, 'solid', live.isLost)
  }
}

function missingUvs(): never {
  throw new Error('Mesh textures require UV coordinates')
}

function retainMeshTexture(live: RendererState, data: MeshBuffer, image: Image2D): MeshTexture {
  if (data.kind === 'box') {
    live.boxUVs ||= uploadVertices(live.gl, live.boxUVSource!(), live.isLost)
  }
  else if (data.kind === 'mesh' && !data.uvs) {
    missingUvs()
  }
  if (data.material) {
    prepareMaterial(live, data, image)
  }
  else if (data.alphaCutoff > 0) {
    live.cutoutProgram ||= createMeshProgram(live.gl, 'cutout', live.isLost)
  }
  else {
    live.texturedProgram ||= createMeshProgram(live.gl, 'textured', live.isLost)
  }
  return (live.textures ||= createTextureStore(live.gl, live.textureFilter, live.isLost)).acquire(image)
}

function replaceMeshTexture(live: RendererState, data: MeshBuffer, texture: MeshTexture | undefined): void {
  const previous = data.texture
  data.texture = texture
  if (previous) {
    live.textures!.release(previous)
  }
}

function assignTexture(live: RendererState, data: MeshBuffer, image: Image2D | undefined): void {
  if (data.texture?.image !== image) {
    if (!image) {
      prepareMaterial(live, data)
    }
    // 先上传新图片；上传失败时原有纹理仍可绘制。
    replaceMeshTexture(live, data, image && retainMeshTexture(live, data, image))
  }
}

function uploadPlaneFrame(live: RendererState, buffer: WebGLBuffer, vertices: Float32Array): void {
  const { gl } = live
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  gl.bufferSubData(gl.ARRAY_BUFFER, 0, vertices)
  const error = gl.getError()
  if (error !== gl.NO_ERROR) {
    throw new Error(`Could not change WebGL plane frame (0x${error.toString(16)})`)
  }
}

function uploadMesh(live: RendererState, data: MeshBuffer, vertices: Float32Array, uvs?: Float32Array, normals?: Float32Array): void {
  if (data.material && data.material.prepareNormals) {
    if (data.kind === 'mesh') {
      data.normalBuffer = uploadVertices(live.gl, normals ?? data.material.prepareNormals(vertices, data.vertexCount), live.isLost)
    }
    else {
      // 盒子和平面的局部法线不受颜色、图集裁剪和模型变换影响。
      const key = data.kind === 'box' ? 'boxNormals' : 'planeNormals'
      live[key] ||= uploadVertices(live.gl, data.material.prepareNormals(vertices, data.vertexCount), live.isLost)
      data.normalBuffer = live[key]
    }
  }
  if (!data.image) {
    prepareMaterial(live, data)
  }
  const shared = data.shared
  data.buffer = (shared && shared.buffer) || uploadVertices(live.gl, vertices, live.isLost, data.dynamic || data.kind === 'plane' ? live.gl.DYNAMIC_DRAW : undefined)
  if (shared) {
    shared.buffer = data.buffer
    shared.refs++
  }
  if (uvs) {
    data.uvs = uploadVertices(live.gl, uvs, live.isLost)
  }
  if (data.image) {
    assignTexture(live, data, data.image)
  }
}

function forgetMeshGpu(data: MeshBuffer): void {
  const shared = data.shared
  if (shared && data.buffer && !--shared.refs) {
    shared.buffer = undefined
  }
  data.buffer = undefined
  data.uvs = undefined
  data.normalBuffer = undefined
  data.solid = undefined
  data.mapped = undefined
  data.texture = undefined
}

function releaseBuffer(live: RendererState, buffer?: WebGLBuffer) {
  if (buffer && !live.isLost?.()) {
    live.gl.deleteBuffer(buffer)
  }
}

function disposeMeshGpu(live: RendererState, data: MeshBuffer): void {
  data.solid?.release()
  data.mapped?.release()
  if (data.kind === 'mesh') {
    releaseBuffer(live, data.normalBuffer)
  }
  if (!data.shared || data.shared.refs === 1) {
    releaseBuffer(live, data.buffer)
  }
  releaseBuffer(live, data.uvs)
  if (data.texture) {
    live.textures!.release(data.texture)
  }
  forgetMeshGpu(data)
}

function forgetGpu(live: RendererState): void {
  live.dropPrograms = undefined
  live.program = undefined
  live.texturedProgram = undefined
  live.cutoutProgram = undefined
  live.boxUVs = undefined
  live.boxNormals = undefined
  live.planeNormals = undefined
  live.textures = undefined
  for (const data of live.buffers.values()) {
    forgetMeshGpu(data)
  }
}

function forgetInvalidGpu(live: RendererState): boolean {
  // 上下文恢复后，原来的 program 与缓冲、纹理句柄一起失效。
  // 只检查一个句柄即可识别整批资源是否仍可用。
  if (live.isLost && live.program && !live.gl.isProgram(live.program.handle)) {
    forgetGpu(live)
    return true
  }
  return false
}

function disposeGpu(live: RendererState): void {
  const { gl, program, texturedProgram, cutoutProgram, boxUVs, buffers } = live
  if (!program) {
    return
  }
  live.dropPrograms?.()
  const current = gl.getParameter(gl.CURRENT_PROGRAM)
  if (current === program.handle || (texturedProgram && current === texturedProgram.handle) || (cutoutProgram && current === cutoutProgram.handle)) {
    gl.disableVertexAttribArray(POSITION_ATTRIBUTE)
    gl.disableVertexAttribArray(COLOR_ATTRIBUTE)
    if (texturedProgram || cutoutProgram) {
      gl.disableVertexAttribArray(UV_ATTRIBUTE)
    }
    gl.useProgram(null)
  }
  for (const data of buffers.values()) {
    disposeMeshGpu(live, data)
  }
  releaseBuffer(live, live.boxNormals)
  releaseBuffer(live, live.planeNormals)
  releaseBuffer(live, boxUVs)
  for (const shader of [texturedProgram, cutoutProgram, program]) {
    if (shader && !live.isLost?.()) {
      gl.deleteProgram(shader.handle)
    }
  }
}

function meshAlpha(mesh: Mesh3D): number {
  return mesh.visible ? Math.min(1, mesh.alpha ?? 1) : 0
}

/** @internal */
export function createDepthOrder() {
  const pool: TransparentDraw[] = []
  const order: TransparentDraw[] = []
  const axis = new Float64Array(3)
  const compare = (a: TransparentDraw, b: TransparentDraw) => a.group - b.group || b.depth - a.depth || a.mesh - b.mesh || a.slot - b.slot
  let index: number
  let slot: number
  let group: number
  let count: number
  let needsSort: boolean
  function append(depth: number) {
    const entry = pool[count] ||= { mesh: 0, slot: 0, group: 0, depth: 0 }
    entry.mesh = index
    entry.slot = slot++
    entry.group = group
    entry.depth = Number.isNaN(depth) ? -Infinity : depth
    needsSort ||= count > 0 && compare(order[count - 1]!, entry) > 0
    order[count++] = entry
  }
  function sort(meshes: readonly Mesh3D[], buffers: ReadonlyMap<Mesh3D, { material?: Material3D }>, model: Float32Array, global: boolean) {
    count = group = 0
    needsSort = false
    for (index = 0; index < meshes.length; index++) {
      const mesh = meshes[index]!
      const alpha = meshAlpha(mesh)
      if (alpha > 0 && (alpha < 1 || mesh.transparent)) {
        slot = 0
        const material = buffers.get(mesh)!.material
        if (material && material.instances) {
          writeModel(model, mesh)
          material.instances.depths(model, axis, append)
        }
        else {
          // input 模式以普通半透明网格为边界，只重排连续的实例图元。
          const p = mesh.position
          group += Number(!global)
          append(axis[0]! * p[0] + axis[1]! * p[1] + axis[2]! * p[2])
          group += Number(!global)
        }
      }
    }
    order.length = count
    if (needsSort) {
      order.sort(compare)
    }
    return order
  }
  return { axis, sort }
}

function uploadTransform({ gl, transform, viewProjection }: RendererState, program: MeshProgram, mesh: Mesh3D, single: boolean) {
  writeModel(transform, mesh)
  // 多网格通常每次都变换，直接提交；回到单网格时不能再沿用先前的快照。
  const reuse = single && program.matricesCurrent
  program.matricesCurrent = false
  if (program.model && (!reuse || !sameFloats(program.lastModel!, transform))) {
    gl.uniformMatrix4fv(program.model, false, transform)
    if (single) {
      (program.lastModel ||= new Float32Array(16)).set(transform)
    }
  }
  multiplyLeft(transform, viewProjection)
  if (!reuse || !sameFloats(program.lastMatrix!, transform)) {
    gl.uniformMatrix4fv(program.matrix, false, transform)
    if (single) {
      (program.lastMatrix ||= new Float32Array(16)).set(transform)
    }
  }
  program.matricesCurrent = single
}

function drawMeshPass(live: RendererState, meshes: readonly Mesh3D[], transparent: boolean, order?: readonly TransparentDraw[]): void {
  const { gl, buffers, program, texturedProgram, cutoutProgram, boxUVs } = live
  let boundProgram: MeshProgram | undefined
  let boundMaterial: Material3D | undefined
  let uvEnabled = false
  let normalEnabled = false
  let boundTexture: WebGLTexture | undefined
  const single = meshes.length === 1
  for (let i = 0, count = (order || meshes).length; i < count; i++) {
    const mesh = meshes[order ? order[i]!.mesh : i]!
    const alpha = meshAlpha(mesh)
    if (!(alpha > 0) || (alpha < 1 || !!mesh.transparent) !== transparent) {
      continue
    }
    const data = buffers.get(mesh)!
    const { buffer, vertexCount, uvs, texture, alphaCutoff, kind, material } = data
    const binding = texture ? data.mapped : data.solid
    const nextProgram = binding ? binding.program : texture ? (alphaCutoff > 0 ? cutoutProgram! : texturedProgram!) : program!
    if (boundProgram !== nextProgram) {
      gl.useProgram(nextProgram.handle)
      if (texture && !uvEnabled) {
        gl.enableVertexAttribArray(UV_ATTRIBUTE)
        uvEnabled = true
      }
      else if (!texture && uvEnabled) {
        gl.disableVertexAttribArray(UV_ATTRIBUTE)
        uvEnabled = false
      }
      boundProgram = nextProgram
      boundMaterial = undefined
    }
    if (binding && material !== boundMaterial && !(order && binding.drawSorted)) {
      binding.apply(material!.uniforms)
      boundMaterial = material
    }
    const dynamic = data.dynamic
    const dirty = dynamic && dynamic.dirty
    if (data.normalBuffer) {
      if (!normalEnabled) {
        gl.enableVertexAttribArray(NORMAL_ATTRIBUTE)
        normalEnabled = true
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, data.normalBuffer)
      if (dirty && data.source!.normals) {
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, data.source!.normals)
      }
      gl.vertexAttribPointer(NORMAL_ATTRIBUTE, 3, gl.FLOAT, false, 0, 0)
    }
    else if (normalEnabled) {
      gl.disableVertexAttribArray(NORMAL_ATTRIBUTE)
      normalEnabled = false
    }
    if (alpha !== nextProgram.lastAlpha) {
      gl.uniform1f(nextProgram.alpha, alpha)
      nextProgram.lastAlpha = alpha
    }
    if (texture) {
      if (nextProgram.cutoff && alphaCutoff !== nextProgram.lastCutoff) {
        gl.uniform1f(nextProgram.cutoff, alphaCutoff)
        nextProgram.lastCutoff = alphaCutoff
      }
      if (boundTexture !== texture.handle) {
        gl.activeTexture(gl.TEXTURE0)
        gl.bindTexture(gl.TEXTURE_2D, texture.handle)
        boundTexture = texture.handle
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, kind === 'plane' ? buffer! : (uvs ?? boxUVs!))
      const uvOffset = kind === 'plane' ? PLANE_VERTEX_FLOATS * Float32Array.BYTES_PER_ELEMENT : 0
      gl.vertexAttribPointer(UV_ATTRIBUTE, 2, gl.FLOAT, false, 0, uvOffset)
    }
    uploadTransform(live, nextProgram, mesh, single)
    if (kind !== 'plane' || !texture) {
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer!)
    }
    if (dirty) {
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, data.source!.vertices)
      dynamic.dirty = false
    }
    gl.vertexAttribPointer(POSITION_ATTRIBUTE, 3, gl.FLOAT, false, STRIDE, 0)
    gl.vertexAttribPointer(COLOR_ATTRIBUTE, 3, gl.FLOAT, false, STRIDE, COLOR_OFFSET)
    if (order && binding && binding.drawSorted) {
      const start = i
      while (i + 1 < count && order[i + 1]!.mesh === order[start]!.mesh) {
        i++
      }
      binding.drawSorted(vertexCount, order, start, i + 1)
      boundMaterial = undefined
    }
    else if (binding && binding.draw) {
      binding.draw(vertexCount)
    }
    else {
      gl.drawArrays(gl.TRIANGLES, 0, vertexCount)
    }
  }
  if (uvEnabled) {
    gl.disableVertexAttribArray(UV_ATTRIBUTE)
  }
  if (normalEnabled) {
    gl.disableVertexAttribArray(NORMAL_ATTRIBUTE)
  }
}

export type MeshRenderer3D = Pick<CanvasRenderer3D, 'resize' | 'render' | 'dispose' | 'createMesh' | 'unprojectToPlane' | 'needsContextRecovery'>

function createCore(canvas: CanvasTarget, options: Renderer3DOptions = empty, globalSort?: typeof createDepthOrder) {
  const recovery = !!options.contextRecovery
  let transparentOrder: ReturnType<typeof createDepthOrder> | undefined
  let waitingForHost = false
  let state: RendererState | undefined = createState(canvas, options.scaleMode, recovery ? () => waitingForHost : undefined)
  let detachRecovery: (() => void) | undefined

  function requireLive(): RendererState {
    if (!state) {
      throw new Error('3D renderer has been disposed')
    }
    return state
  }

  function observeContextLoss(live: RendererState): boolean {
    if (!live.isLost?.()) {
      return false
    }
    if (live.program) {
      forgetGpu(live)
    }
    return true
  }

  function isTextureContextLost(live: RendererState): boolean {
    return recovery ? observeContextLoss(live) : live.gl.isContextLost?.() === true
  }

  function isContextReady(live: RendererState, checkProgram = !detachRecovery): boolean {
    if (observeContextLoss(live)) {
      return false
    }
    if (checkProgram) {
      forgetInvalidGpu(live)
    }
    return true
  }

  function restoreGpu(live: RendererState, meshes: readonly Mesh3D[]): boolean {
    try {
      live.program ||= initializeContext(live.gl, live.isLost)
      // 尚未请求绘制的网格保留其 CPU 数据，不阻塞当前场景。
      for (const mesh of meshes) {
        if (meshAlpha(mesh) > 0) {
          const data = live.buffers.get(mesh)!
          if (!data.buffer) {
            const source = data.source!
            uploadMesh(live, data, source.vertices, source.uvs, source.normals)
          }
        }
      }
      return !observeContextLoss(live)
    }
    catch (error) {
      const lost = live.isLost?.()
      try {
        if (!lost) {
          disposeGpu(live)
        }
      }
      finally {
        forgetGpu(live)
      }
      if (!lost) {
        throw error
      }
      return false
    }
  }

  function releaseMesh(mesh: Mesh3D): void {
    const data = state?.buffers.get(mesh)
    if (state && data) {
      const canReleaseGpu = isContextReady(state, true) && state.program !== undefined
      state.buffers.delete(mesh)
      if (canReleaseGpu) {
        disposeMeshGpu(state, data)
      }
      data.source = undefined
      data.image = undefined
      data.material = undefined
    }
  }

  function registerMesh(live: RendererState, kind: MeshKind, vertices: Float32Array, options: MeshSetup, frameImageSize?: PlaneImageSize): Mesh3D {
    const { buffers } = live
    const { position, rotation }: MeshSetup = kind === 'mesh' ? empty : options
    const size = kind === 'box' ? options.size : undefined
    const uvs = kind === 'mesh' ? options.uvs : undefined
    const { alphaCutoff = 0, material, dynamic, texture, alpha } = options
    if (!Number.isFinite(alphaCutoff) || alphaCutoff < 0 || alphaCutoff > 1) {
      throw new RangeError('Mesh alphaCutoff must be between 0 and 1')
    }
    const data: MeshBuffer = {
      vertexCount: (kind === 'plane' ? PLANE_VERTEX_FLOATS : vertices.length) / FLOATS_PER_VERTEX,
      kind,
      alphaCutoff,
      image: texture,
      material,
      dynamic,
      frameImageSize,
    }
    if (data.image) {
      assertTextureImage(data.image)
    }
    const normals = kind === 'mesh' ? options.normals : undefined
    if (normals && normals.length !== data.vertexCount * 3) {
      throw new RangeError('Mesh normals must contain one XYZ triple per vertex')
    }
    if (dynamic) {
      data.source = { vertices, normals, uvs }
    }
    else if (recovery) {
      if (kind === 'mesh' && live.geometry) {
        data.shared = live.geometry(vertices)
      }
      data.source = { vertices: data.shared ? data.shared.vertices : vertices.slice(), uvs: uvs && uvs.slice(), normals: normals && normals.slice() }
    }
    const mesh: Mesh3D = {
      position: position ? [...position] : [0, 0, 0],
      rotation: rotation ? [...rotation] : [0, 0, 0],
      scale: size ? [...size] : kind === 'plane' ? [options.width ?? 1, options.height ?? 1, 1] : [1, 1, 1],
      visible: true,
      get texture() {
        return data.image
      },
      set texture(image) {
        const current = requireLive()
        if (!current.buffers.has(mesh)) {
          throw new Error('Mesh has been disposed')
        }
        if (image && kind === 'mesh' && !data.uvs && !data.source?.uvs) {
          missingUvs()
        }
        if (image && image !== data.image) {
          assertTextureImage(image)
          const size = data.frameImageSize
          if (size && (size[0] !== sourceImageWidth(image) || size[1] !== sourceImageHeight(image))) {
            throw new RangeError('A replacement plane atlas must have the same source dimensions')
          }
        }
        if (isContextReady(current) && current.program && data.buffer) {
          try {
            assignTexture(current, data, image)
          }
          catch (error) {
            if (!current.isLost?.()) {
              throw error
            }
            forgetGpu(current)
          }
        }
        data.image = image
      },
      dispose: () => releaseMesh(mesh),
    }
    if (alpha !== undefined) {
      mesh.alpha = alpha
    }
    try {
      if (isContextReady(live) && live.program) {
        uploadMesh(live, data, vertices, uvs, normals)
      }
    }
    catch (error) {
      if (!live.isLost?.()) {
        disposeMeshGpu(live, data)
        throw error
      }
      forgetGpu(live)
      forgetMeshGpu(data)
    }
    buffers.set(mesh, data)
    return mesh
  }

  const renderer: MeshRenderer3D = {
    get needsContextRecovery() {
      const live = requireLive()
      return !!recovery && isContextReady(live) && !live.program
    },
    resize(width, height, pixelRatio) {
      const live = requireLive()
      resizeCanvas(live.canvas, width, height, pixelRatio)
      live.width = width
      live.height = height
    },
    createMesh(vertices, options = empty) {
      const live = requireLive()
      if (vertices.length === 0 || vertices.length % (3 * FLOATS_PER_VERTEX) !== 0) {
        throw new RangeError('Mesh vertices must contain complete XYZRGB triangles (18 floats each)')
      }

      const uvs = options.uvs
      if (!uvs && options.texture) {
        missingUvs()
      }
      if (!uvs && options.alphaCutoff !== undefined) {
        throw new Error('Mesh alphaCutoff requires UV coordinates')
      }
      if (uvs && uvs.length !== vertices.length / FLOATS_PER_VERTEX * 2) {
        throw new RangeError('Mesh UVs must contain one UV pair per vertex')
      }
      return registerMesh(live, 'mesh', vertices, options)
    },
    unprojectToPlane(x, y, plane, camera, out) {
      const live = requireLive()
      const width = viewWidth(live)
      const height = viewHeight(live)
      if (!(width > 0 && height > 0) || !Number.isFinite(x) || !Number.isFinite(y)) {
        return null
      }
      const projection = live.rayProjection ??= new Float64Array(16)
      const ray = live.planeRay = writeScreenRay(live.planeRay, projection, width, height, x, y, camera)
      return intersectScreenPlane(ray, plane, out)
    },
    render(meshes, camera) {
      const live = requireLive()
      const { gl, buffers, viewProjection } = live
      const lost = recovery && !isContextReady(live)
      if (!lost && live.dropPrograms) {
        live.dropPrograms()
        live.dropPrograms = undefined
      }
      let hasOpaque = false
      let transparentCount = 0
      let instanceSort: typeof createDepthOrder | undefined
      let needsUpload = !live.program
      // Reject invalid mesh lists before clearing the framebuffer or drawing anything.
      for (let i = 0, count = meshes.length; i < count; i++) {
        const mesh = meshes[i]!
        const data = buffers.get(mesh)
        if (!data) {
          throw new Error('Mesh does not belong to this renderer or has been disposed')
        }
        const alpha = meshAlpha(mesh)
        if (alpha > 0) {
          if (alpha === 1 && !mesh.transparent) {
            hasOpaque = true
          }
          else {
            transparentCount++
            if (data.material && data.material.instances) {
              instanceSort = data.material.instances.createDepthOrder
            }
          }
          needsUpload ||= !!recovery && !data.buffer
        }
      }
      if (transparentCount > 0 && !live.supportsMeshAlpha) {
        throw new Error('Translucent meshes require a premultiplied WebGL canvas when its alpha channel is enabled')
      }
      const hasVisibleMesh = hasOpaque || transparentCount > 0

      if (recovery && (lost || (needsUpload && !restoreGpu(live, meshes)))) {
        const width = viewWidth(live)
        const height = viewHeight(live)
        if (hasVisibleMesh && width > 0 && height > 0) {
          writeViewProjection(viewProjection, width / height, camera, undefined, live.cameraCache)
        }
        return
      }
      const { drawingBufferWidth: width, drawingBufferHeight: height } = gl
      const hasDraws = hasVisibleMesh && width > 0 && height > 0
      const sort = instanceSort || (transparentCount > 1 && globalSort)
      const depthOrder = hasDraws && sort ? (transparentOrder ||= sort()) : undefined
      if (hasDraws) {
        writeViewProjection(viewProjection, (viewWidth(live)) / (viewHeight(live)), camera, depthOrder?.axis, live.cameraCache)
      }
      gl.viewport(0, 0, width, height)
      gl.depthMask(true)
      gl.clearDepth(1)
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
      if (!hasDraws) {
        return
      }

      gl.enable(gl.DEPTH_TEST)
      gl.depthFunc(gl.LESS)
      gl.enableVertexAttribArray(POSITION_ATTRIBUTE)
      gl.enableVertexAttribArray(COLOR_ATTRIBUTE)
      if (hasOpaque) {
        drawMeshPass(live, meshes, false)
      }
      if (transparentCount > 0) {
        const order = depthOrder && depthOrder.sort(meshes, buffers, live.transform, !!globalSort)
        try {
          gl.enable(gl.BLEND)
          gl.blendEquation(gl.FUNC_ADD)
          gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
          gl.depthMask(false)
          drawMeshPass(live, meshes, true, order)
        }
        finally {
          gl.depthMask(true)
          gl.disable(gl.BLEND)
        }
      }
    },
    dispose() {
      if (!state) {
        return
      }
      const live = state
      state = undefined
      transparentOrder = undefined
      const detach = detachRecovery
      detachRecovery = undefined
      try {
        detach?.()
      }
      finally {
        try {
          if (!live.isLost?.() && !forgetInvalidGpu(live)) {
            disposeGpu(live)
          }
        }
        finally {
          forgetGpu(live)
          for (const data of live.buffers.values()) {
            data.source = undefined
            data.image = undefined
            data.material = undefined
          }
          live.buffers.clear()
          activeContexts.delete(live.gl)
        }
      }
    },
  }
  if (recovery) {
    const lifecycle = typeof options.contextRecovery === 'object' ? options.contextRecovery : undefined
    const onLost = () => {
      if (state) {
        waitingForHost = true
        forgetGpu(state)
      }
    }
    const onRestored = () => {
      if (state) {
        waitingForHost = false
        forgetInvalidGpu(state)
        lifecycle?.onRestored?.()
      }
    }
    try {
      detachRecovery = lifecycle?.subscribe
        ? lifecycle.subscribe(onLost, onRestored)
        : watchCanvasContext(canvas, onLost, onRestored)
    }
    catch (error) {
      try {
        renderer.dispose()
      }
      catch {
        // 保留订阅失败的原始异常。
      }
      throw error
    }
  }
  return { renderer, requireLive, isContextReady, isTextureContextLost, registerMesh, recovery }
}

/** 仅绘制自定义网格，半透明按传入顺序绘制，保留反投影和上下文恢复。 */
export function createMeshRenderer3D(canvas: CanvasTarget, options?: Omit<Renderer3DOptions, 'transparentSort'> & { transparentSort?: 'input' }): MeshRenderer3D {
  return createCore(canvas, options).renderer
}

/** 在支持深度缓冲的画布上创建同步 WebGL1 渲染器。 */
export function createRenderer3D(canvas: CanvasTarget, options?: Renderer3DOptions): CanvasRenderer3D {
  const { renderer, requireLive, isContextReady, isTextureContextLost, registerMesh, recovery } = createCore(canvas, options, options?.transparentSort === 'back-to-front' ? createDepthOrder : undefined)
  if (recovery) {
    // 复用未改写的静态输入。平面裁帧和动态蒙皮不经过这里。
    const snapshots = new WeakMap<Float32Array, StaticVertices>()
    requireLive().geometry = (vertices) => {
      let entry = snapshots.get(vertices)
      if (!entry || entry.vertices.length !== vertices.length || !sameFloats(entry.vertices, vertices)) {
        entry = { vertices: vertices.slice(), refs: 0 }
        snapshots.set(vertices, entry)
      }
      return entry
    }
  }
  function setPlaneFrame(plane: Plane3D, color: number | undefined, frame: SpriteFrame2D | undefined, texture: Image2D | null | undefined) {
    const live = requireLive()
    const data = live.buffers.get(plane)
    if (!data) {
      throw new Error('Mesh has been disposed')
    }
    const image = texture === null ? undefined : texture ?? data.image
    const imageChanged = image !== data.image
    const vertices = frame || data.frameImageSize ? live.planeVertices! : undefined
    if (!vertices && !imageChanged) {
      return
    }
    if (imageChanged && image) {
      assertTextureImage(image)
    }
    const frameImageSize = vertices && writePlaneGeometry(vertices, color, image, frame, data.frameImageSize)
    if (isContextReady(live) && data.buffer) {
      let next: MeshTexture | undefined
      try {
        // 验证和上传新图片成功后才更新几何；同一图集不重复上传。
        if (imageChanged && image) {
          next = retainMeshTexture(live, data, image)
        }
        else if (imageChanged) {
          prepareMaterial(live, data)
        }
        if (vertices) {
          uploadPlaneFrame(live, data.buffer, vertices)
        }
      }
      catch (error) {
        if (!live.isLost?.()) {
          if (next) {
            live.textures!.release(next)
          }
          throw error
        }
        forgetGpu(live)
      }
      if (imageChanged && data.buffer) {
        replaceMeshTexture(live, data, next)
      }
    }
    data.image = image
    data.frameImageSize = frameImageSize
    if (vertices) {
      data.source?.vertices.set(vertices)
    }
  }

  const extras: Omit<CanvasRenderer3D, keyof MeshRenderer3D> = {
    retainMaterialPrograms() {
      const live = requireLive()
      if (isContextReady(live) && live.program) {
        live.dropPrograms ??= retainPrograms(live.program)
      }
    },
    createBox(options = {}) {
      const live = requireLive()
      live.boxUVSource = createBoxUVs
      live.boxVertices = buildBoxGeometry(0.5, options.color, options.faceShade, live.boxVertices)
      return registerMesh(live, 'box', live.boxVertices, options)
    },
    createPlane(options = {}) {
      const live = requireLive()
      const width = Math.fround(options.width ?? 1)
      const height = Math.fround(options.height ?? 1)
      if (!(width > 0 && height > 0 && Number.isFinite(width) && Number.isFinite(height))) {
        throw new RangeError('Plane width and height must be positive, finite Float32 values')
      }
      const vertices = live.planeVertices ??= new Float32Array(PLANE_GEOMETRY_FLOATS)
      const color = options.color
      const frameImageSize = writePlaneGeometry(vertices, color, options.texture, options.frame)
      const plane = registerMesh(live, 'plane', vertices, options, frameImageSize) as Plane3D
      plane.setFrame = (frame, texture) => setPlaneFrame(plane, color, frame, texture)
      return plane
    },
    updateTexture(image) {
      const live = requireLive()
      if (!live.textures || !isContextReady(live) || (!recovery && isTextureContextLost(live))) {
        return false
      }
      try {
        return (live.textures?.update(image) ?? false) && !isTextureContextLost(live)
      }
      catch (error) {
        if (!isTextureContextLost(live)) {
          throw error
        }
        // 启用恢复时从网格保留的源图重新上传最新像素。
        return false
      }
    },
    project(point, camera, out) {
      const live = requireLive()
      const width = viewWidth(live)
      const height = viewHeight(live)
      return width > 0 && height > 0 ? projectPoint(live.viewProjection, width, height, point, camera, out, live.cameraCache) : null
    },
    pickProjected(x, y, candidates, pointOf, options) {
      const live = requireLive()
      const width = viewWidth(live)
      const height = viewHeight(live)
      const radius = options?.radius ?? Infinity
      if (!(width > 0 && height > 0 && radius > 0) || !candidates.length || !Number.isFinite(x) || !Number.isFinite(y)) {
        return undefined
      }
      // 抽取锚点时允许调用其他拾取或投影；不让嵌套查询覆盖当前矩阵。
      const scratch = live.projectedPick ?? { matrix: new Float32Array(16), screen: { x: 0, y: 0 } }
      live.projectedPick = undefined
      try {
        return pickProjectedPoint(scratch, width, height, x, y, candidates, pointOf, radius, options?.camera, options?.radiusOf)
      }
      finally {
        live.projectedPick = scratch
      }
    },
    pickBox<T extends Mesh3D>(x: number, y: number, boxes: readonly T[], camera?: Camera3D, out?: BoxHit3D) {
      const live = requireLive()
      const { buffers, transform } = live
      const width = viewWidth(live)
      const height = viewHeight(live)
      if (!boxes.length || !(x >= 0 && x < width && y >= 0 && y < height)) {
        return undefined
      }
      let ray: ScreenRay | undefined
      let closest = Infinity
      let result: T | undefined
      for (const mesh of boxes) {
        if (buffers.get(mesh)?.kind !== 'box' || !(meshAlpha(mesh) > 0)) {
          continue
        }
        if (!ray) {
          const projection = live.rayProjection ??= new Float64Array(16)
          ray = live.pickRay = writeScreenRay(live.pickRay, projection, width, height, x, y, camera)
          closest = ray.far
        }
        const depth = intersectBox(ray, mesh, transform, closest)
        if (depth < closest) {
          closest = depth
          result = mesh
        }
      }
      if (out && result && ray) {
        // 先读取射线；调用方的 out 访问器可能在同一个渲染器上再次拾取。
        const worldX = ray.x + closest * ray.dx
        const worldY = ray.y + closest * ray.dy
        const worldZ = ray.z + closest * ray.dz
        const { point } = out
        point[0] = worldX
        point[1] = worldY
        point[2] = worldZ
        out.depth = closest
      }
      return result
    },
  }
  return Object.assign(renderer, extras)
}
