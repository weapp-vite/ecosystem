import type { Camera3D } from '../3d/types'
import type { SkySample } from './environment'
import type { IslandProject } from './project'
import type { GroundPoint, TerrainGrid } from './terrain'
import { link } from '../2d/effectProgram'
import { writeViewProjection } from '../3d/matrices'
import { sampleIslandSky } from './environment'
import { buildPlantMesh } from './flora'
import { readIslandProject } from './project'
import { islandCamera, islandGeometry } from './scene'
import { islandFragment, islandVertex } from './shaders'

export interface IslandView {
  /** 画布或当前视口的宽高比。 */
  aspect: number
  camera?: Camera3D
  brush?: GroundPoint & { radius: number }
}

// 中间的网格复用陆地的采样点和对角线。外围一圈延伸到远平面，不把海岸线烘死到贴图里。
function seaMesh(terrain: TerrainGrid) {
  const { size, heights, cellSize } = terrain
  const n = size + 2
  const p = new Float32Array(n * n * 3)
  const indices = new Uint16Array(6 * (n - 1) ** 2)
  const coordinate = (i: number) => i === 0 ? -800 : i === n - 1 ? 800 : (i - (n - 1) / 2) * cellSize
  let cursor = 0
  for (let z = 0; z < n; z++) {
    for (let x = 0; x < n; x++) {
      const i = z * n + x
      p[i * 3] = coordinate(x)
      p[i * 3 + 1] = x === 0 || z === 0 || x === n - 1 || z === n - 1 ? -20 : heights[(z - 1) * size + x - 1]!
      p[i * 3 + 2] = coordinate(z)
      if (x + 1 < n && z + 1 < n) {
        indices[cursor++] = i
        indices[cursor++] = i + n
        indices[cursor++] = i + 1
        indices[cursor++] = i + 1
        indices[cursor++] = i + n
        indices[cursor++] = i + n + 1
      }
    }
  }
  return { positions: p, indices }
}

/** 在含深度缓冲的当前视口绘制完整世界。绝对秒数驱动环境；变更资源时原位更新 GPU 缓冲。 */
export function createIslandRenderer(gl: WebGLRenderingContext) {
  const program = link(gl, islandVertex, islandFragment)
  const uv = gl.getAttribLocation(program, 'aUV')
  const slots = [0, 1, uv]
  const u = {
    uMode: gl.getUniformLocation(program, 'uMode'),
    uView: gl.getUniformLocation(program, 'uView'),
    uLight: gl.getUniformLocation(program, 'uLight'),
    uClimate: gl.getUniformLocation(program, 'uClimate'),
    uSea: gl.getUniformLocation(program, 'uSea'),
    uWind: gl.getUniformLocation(program, 'uWind'),
    uEye: gl.getUniformLocation(program, 'uEye'),
    uBrush: gl.getUniformLocation(program, 'uBrush'),
  }
  const buffers: WebGLBuffer[] = []
  let disposed = false
  let previous: IslandProject | undefined
  let sky: SkySample | undefined
  let visible = 0
  const matrix = new Float32Array(16)
  const native = gl as WebGL2RenderingContext
  const divisor = typeof native.vertexAttribDivisor === 'function' ? native : null
  const ext = divisor ? null : gl.getExtension('ANGLE_instanced_arrays')

  function dispose() {
    if (!disposed) {
      disposed = true
      for (const buffer of buffers) {
        gl.deleteBuffer(buffer)
      }
      gl.deleteProgram(program)
      previous = undefined
    }
  }
  function allocate() {
    const handle = gl.createBuffer()
    if (!handle) {
      throw new Error('Cannot allocate island buffers')
    }
    buffers.push(handle)
    return handle
  }
  function upload(handle: WebGLBuffer, data: Float32Array | Uint16Array, target: number = gl.ARRAY_BUFFER) {
    gl.bindBuffer(target, handle)
    gl.bufferData(target, data, gl.STATIC_DRAW)
  }
  function attribute(index: number, buffer: WebGLBuffer, size: number) {
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.vertexAttribPointer(index, size, gl.FLOAT, false, 0, 0)
  }
  function batch(mode: number, size = 0) {
    const pos = allocate()
    const normal = size ? allocate() : pos
    const data = size ? allocate() : pos
    const elements = allocate()
    let count = 0
    return {
      update(mesh: { positions: Float32Array, indices: Uint16Array, normals?: Float32Array }, values?: Float32Array) {
        count = mesh.indices.length
        if (!count) {
          return
        }
        upload(pos, mesh.positions)
        if (mesh.normals && values) {
          upload(normal, mesh.normals)
          upload(data, values)
        }
        upload(elements, mesh.indices, gl.ELEMENT_ARRAY_BUFFER)
      },
      draw(pass = mode) {
        if (!count) {
          return
        }
        gl.uniform1f(u.uMode, pass)
        attribute(0, pos, 3)
        attribute(1, normal, 3)
        attribute(uv, data, size || 3)
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, elements)
        gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_SHORT, 0)
      },
    }
  }
  try {
    const screen = batch(-1)
    screen.update({ positions: new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), indices: new Uint16Array([0, 1, 2]) })
    const ground = batch(0, 1)
    const trees = batch(1, 4)
    const sea = batch(2)
    function render(source: IslandProject, seconds: number, view: IslandView) {
      if (disposed || !(Number.isFinite(view.aspect) && view.aspect > 0)) {
        throw new Error('Invalid island renderer or aspect')
      }
      const project = readIslandProject(source)
      const { terrain, plants, climate, water } = project
      const camera = view.camera ?? islandCamera(project)
      if (!camera.position) {
        throw new TypeError('Island camera requires a position')
      }
      const [x, y, z] = camera.position
      writeViewProjection(matrix, view.aspect, camera)
      sky = sampleIslandSky(climate, water, seconds, sky)
      const dirty = previous?.terrain !== terrain
      if (dirty) {
        const mesh = islandGeometry(terrain)
        ground.update(mesh, mesh.paint)
        sea.update(seaMesh(terrain))
      }
      if (dirty || previous?.plants !== plants || previous?.water.level !== water.level) {
        const mesh = buildPlantMesh(terrain, plants, water.level)
        visible = mesh.count
        trees.update(mesh, mesh.colors)
      }
      previous = project
      gl.useProgram(program)
      gl.disable(gl.CULL_FACE)
      gl.disable(gl.BLEND)
      gl.disable(gl.SCISSOR_TEST)
      gl.enable(gl.DEPTH_TEST)
      gl.depthFunc(gl.LEQUAL)
      gl.depthMask(true)
      gl.clearDepth(1)
      gl.clear(gl.DEPTH_BUFFER_BIT)
      for (const i of slots) {
        if (divisor) {
          divisor.vertexAttribDivisor(i, 0)
        }
        else {
          ext?.vertexAttribDivisorANGLE(i, 0)
        }
        gl.enableVertexAttribArray(i)
      }
      gl.uniformMatrix4fv(u.uView, false, matrix)
      gl.uniform3f(u.uEye, x, y, z)
      gl.uniform4f(u.uLight, ...sky.sun, sky.daylight)
      gl.uniform4f(u.uClimate, sky.dusk, sky.cloud, sky.fog, sky.rain)
      gl.uniform4f(u.uWind, seconds, sky.wind, view.aspect, sky.snow)
      gl.uniform4f(u.uSea, water.level, sky.amplitude, sky.phase, Math.max(4, Math.hypot(x, y, z)))
      const cursor = view.brush
      gl.uniform4f(u.uBrush, cursor?.x ?? 0, cursor?.z ?? 0, cursor?.radius ?? 0, 0)
      screen.draw()
      ground.draw()
      trees.draw()
      sea.draw()
      if (sky.snow || sky.rain) {
        gl.disable(gl.DEPTH_TEST)
        gl.enable(gl.BLEND)
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
        screen.draw(3)
        gl.disable(gl.BLEND)
        gl.enable(gl.DEPTH_TEST)
      }
      for (const i of slots) {
        gl.disableVertexAttribArray(i)
      }
      return visible
    }
    return { render, dispose }
  }
  catch (error) {
    dispose()
    throw error
  }
}
