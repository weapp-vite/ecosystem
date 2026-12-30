import type { CanvasTarget } from '@wevu/pixijs'
import type { CanvasRenderer3D, Mesh3D, Mesh3DOptions } from '@wevu/pixijs/3d'
import { createBoxGeometry, createMeshRenderer3D, createProjection3D } from '@wevu/pixijs/3d'

/** 无深度缓冲的 WebGL 宿主：按传入顺序绘制，实体剔除背面，仅供固定相机示例使用。 */
function projectedCourse(canvas: { width: number, height: number }, gl: WebGLRenderingContext) {
  const program = gl.createProgram()
  const buffer = gl.createBuffer()
  function dispose() {
    gl.deleteProgram(program)
    gl.deleteBuffer(buffer)
  }
  if (!program || !buffer) {
    dispose()
    throw new Error('无法分配投影资源')
  }
  function attach(type: number, text: string) {
    const shader = gl.createShader(type)
    if (!shader) {
      throw new Error('无法创建投影着色器')
    }
    try {
      gl.shaderSource(shader, text)
      gl.compileShader(shader)
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        throw new Error(String(gl.getShaderInfoLog(shader)))
      }
      gl.attachShader(program!, shader)
    }
    finally {
      gl.deleteShader(shader)
    }
  }
  try {
    attach(gl.VERTEX_SHADER, 'attribute vec2 xy; attribute vec3 rgb; varying mediump vec3 v; void main(){gl_Position=vec4(xy,0.,1.);v=rgb;}')
    attach(gl.FRAGMENT_SHADER, 'precision mediump float; varying mediump vec3 v; void main(){gl_FragColor=vec4(v,1.);}')
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(String(gl.getProgramInfoLog(program)))
    }
    gl.useProgram(program)
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    for (const name of ['xy', 'rgb']) {
      const loc = gl.getAttribLocation(program, name)
      gl.enableVertexAttribArray(loc)
      gl.vertexAttribPointer(loc, name === 'xy' ? 2 : 3, gl.FLOAT, false, 20, name === 'xy' ? 0 : 8)
    }
  }
  catch (error) {
    dispose()
    throw error
  }
  let projection = createProjection3D(1, 1)
  let width = 1
  let height = 1
  const point: Mesh3D['position'] = [0, 0, 0]
  const screen = { x: 0, y: 0, scale: 0 }
  const sources = new Map<Mesh3D, { vertices: Float32Array, gloss?: { normals: Float32Array, ambient: Float32Array, direct: Float32Array, light: Float32Array, rim: Float32Array, eye: Float32Array }, sample?: () => Float32Array }>()
  const solids = new WeakSet<Mesh3D>()
  let capacity = 0
  let data = new Float32Array(0)
  const renderer: Pick<CanvasRenderer3D, 'resize' | 'createMesh' | 'unprojectToPlane' | 'render' | 'dispose'> = {
    resize(w, h, dpr = 1) {
      width = w
      height = h
      projection = createProjection3D(w, h)
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
      gl.viewport(0, 0, canvas.width, canvas.height)
    },
    unprojectToPlane: (x, y, plane, _camera, out) => projection.unprojectToPlane(x, y, plane, out),
    createMesh(vertices, options?: Mesh3DOptions) {
      const mesh: Mesh3D = {
        position: [0, 0, 0],
        scale: [1, 1, 1],
        rotation: [0, 0, 0],
        visible: true,
        dispose() {
          sources.delete(mesh)
        },
      }
      const mat = options?.material
      const normals = mat?.uniforms.uRimGloss ? mat.prepareNormals?.(vertices, vertices.length / 6) : undefined
      const u = mat?.uniforms
      const gloss = normals && u
        ? {
            normals,
            ambient: u.uAmbient as Float32Array,
            direct: u.uDirectional as Float32Array,
            light: u.uToLight as Float32Array,
            rim: u.uRimGloss as Float32Array,
            eye: u.uEyePower as Float32Array,
          }
        : undefined
      sources.set(mesh, { vertices, gloss })
      capacity += vertices.length / 6 * 5
      return mesh
    },
    render(meshes) {
      if (data.length < capacity) {
        data = new Float32Array(capacity)
      }
      let n = 0
      for (const mesh of meshes) {
        if (!mesh.visible) {
          continue
        }
        const source = sources.get(mesh)!
        const v = source.sample?.() ?? source.vertices
        const solid = solids.has(mesh)
        const cx = Math.cos(mesh.rotation[0])
        const sx = Math.sin(mesh.rotation[0])
        const cy = Math.cos(mesh.rotation[1])
        const sy = Math.sin(mesh.rotation[1])
        const c = Math.cos(mesh.rotation[2])
        const s = Math.sin(mesh.rotation[2])
        const gloss = source.gloss
        let diffuse = 1
        let rim = 0
        let shine = 0
        const alpha = mesh.alpha ?? 1
        for (let i = 0; i < v.length; i += 6) {
          const x = v[i]! * mesh.scale[0]
          const py = v[i + 1]! * mesh.scale[1]
          const pz = v[i + 2]! * mesh.scale[2]
          const y = cx * py - sx * pz
          const z = sx * py + cx * pz
          const u = x * cy + z * sy
          point[0] = mesh.position[0] + c * u - s * y
          point[1] = mesh.position[1] + s * u + c * y
          point[2] = mesh.position[2] + z * cy - x * sy
          projection.project(point, screen)
          data[n++] = screen.x * 2 / width - 1
          data[n++] = 1 - screen.y * 2 / height
          // 固定相机下按面计算半程向量和轮廓光，不在软件片元解释器中执行光照循环。
          if (gloss && i % 18 === 0) {
            const { normals: normal, light, eye } = gloss
            const j = i / 2
            const localY = cx * normal[j + 1]! - sx * normal[j + 2]!
            const localZ = sx * normal[j + 1]! + cx * normal[j + 2]!
            const localX = normal[j]! * cy + localZ * sy
            const nx = c * localX - s * localY
            const ny = s * localX + c * localY
            const nz = localZ * cy - normal[j]! * sy
            const vx = eye[0]! - point[0]
            const vy = eye[1]! - point[1]
            const vz = eye[2]! - point[2]
            const inv = 1 / Math.max(0.01, Math.hypot(vx, vy, vz))
            const hx = vx * inv + light[0]!
            const hy = vy * inv + light[1]!
            const hz = vz * inv + light[2]!
            diffuse = Math.max(0, nx * light[0]! + ny * light[1]! + nz * light[2]!)
            const half = (nx * hx + ny * hy + nz * hz) / Math.max(0.01, Math.hypot(hx, hy, hz))
            shine = diffuse > 0 ? Math.max(0, half) ** eye[3]! * gloss.rim[3]! : 0
            rim = (1 - Math.max(0, (nx * vx + ny * vy + nz * vz) * inv)) ** 2
          }
          for (let k = 0; k < 3; k++) {
            const color = v[i + 3 + k]!
            data[n++] = alpha * (gloss ? color * (gloss.ambient[k]! + gloss.direct[k]! * diffuse) + gloss.direct[k]! * shine + gloss.rim[k]! * rim : color)
          }
          if (solid && i % 18 === 12 && (data[n - 10]! - data[n - 15]!) * (data[n - 4]! - data[n - 14]!) < (data[n - 9]! - data[n - 14]!) * (data[n - 5]! - data[n - 15]!)) {
            n -= 15
          }
        }
      }
      gl.clearColor(0.07, 0.09, 0.2, 1)
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW)
      gl.drawArrays(gl.TRIANGLES, 0, n / 5)
    },
    dispose,
  }
  return {
    ...renderer,
    markSolid: (mesh: Mesh3D) => solids.add(mesh),
    bindSkin(mesh: Mesh3D, sample: () => Float32Array) {
      sources.get(mesh)!.sample = sample
    },
  }
}

/** 示例共用的着色盒几何。侧面和上下表面的亮度系数单独控制。 */
export function shadedBox(color: readonly number[], side = 0.58, top = 0.78, bottom = top) {
  const vertices = createBoxGeometry(1)
  for (let i = 0; i < vertices.length; i += 6) {
    const shade = i < 36 ? 1 : i < 144 ? side : i < 180 ? top : bottom
    for (let k = 0; k < 3; k++) {
      vertices[i + 3 + k] = color[k]! * shade
    }
  }
  return vertices
}

/** 所有示例共用深度探测、上下文恢复和建场失败释放逻辑。 */
export function mountScene<T>(node: CanvasTarget, onRestored: () => void, create: (r: ReturnType<typeof createMeshRenderer3D> | ReturnType<typeof projectedCourse>) => T) {
  const gl = node.getContext('webgl') as WebGLRenderingContext | null
  const renderer = gl?.getContextAttributes()?.depth === false ? projectedCourse(node, gl) : createMeshRenderer3D(node, { contextRecovery: { onRestored } })
  try {
    return create(renderer)
  }
  catch (reason) {
    renderer.dispose()
    throw reason
  }
}
