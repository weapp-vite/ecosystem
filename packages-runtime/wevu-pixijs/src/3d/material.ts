import type { MeshProgram, ProgramKind } from './program'
import type { createDepthOrder } from './renderer'
import { createMeshProgram, sameFloats } from './program'

/** GLSL ES 1.00 函数。着色器负责局部顶点和表面色，渲染器负责投影、纹理裁切及预乘透明度。 */
export interface Shader3D {
  /** 提供 vec3 transformPosition(vec3 position)，省略时不改变局部顶点。 */
  readonly vertex?: string
  /** 提供 vec3 shadeColor(vec3 color)，输入已经乘过纹理的 RGB。 */
  readonly fragment?: string
  /** 顶点阶段是否读取 aNormal。 */
  readonly normals?: boolean
  /** 采样贴图透明度并输出预乘色，配合 mesh.transparent 使用。 */
  readonly textureAlpha?: boolean
}

/** 标量或与 GLSL 向量、矩阵、数组对应的连续浮点数据。 */
export type Uniform3D = number | Float32Array
export type Uniforms3D = Record<string, Uniform3D>

export interface TransparentDraw {
  mesh: number
  slot: number
  group: number
  depth: number
}

export interface MaterialBinding {
  program: MeshProgram
  apply: (values: Uniforms3D) => void
  release: () => void
  references: number
  draw?: (count: number, instances?: number, ext?: ANGLE_instanced_arrays) => void
  drawSorted?: (count: number, order: readonly TransparentDraw[], start: number, end: number) => void
}

/** 材质可以在网格间共用；只在活跃的渲染上下文持有程序。 */
export interface Material3D {
  readonly shader: Shader3D
  readonly uniforms: Uniforms3D
  /** @internal */
  readonly acquire: (gl: WebGLRenderingContext, owner: MeshProgram, kind: ProgramKind, isLost?: () => boolean) => MaterialBinding
  /** @internal */
  readonly prepareNormals?: (vertices: Float32Array, count: number) => Float32Array
  /**
   * 按调色板槽位顺序提交各实例沿相机视线的深度。
   * @internal
   */
  readonly instances?: {
    createDepthOrder: typeof createDepthOrder
    depths: (model: Float32Array, axis: Float64Array, append: (depth: number) => void) => void
  }
}

/** 复用同一着色器对象可共享已链接的程序，编译在创建网格时进行。 */
export function createShader3D(options: Shader3D): Shader3D {
  return Object.freeze({ ...options })
}

function bindUniforms(gl: WebGLRenderingContext, handle: WebGLProgram) {
  const uploads: ((values: Uniforms3D) => void)[] = []
  const count = gl.getProgramParameter(handle, gl.ACTIVE_UNIFORMS) as number
  for (let i = 0; i < count; i++) {
    const info = gl.getActiveUniform(handle, i)!
    const name = info.name.replace(/\[0\]$/, '')
    if (['uModelViewProjection', 'uModel', 'uMeshAlpha', 'uTexture', 'uAlphaCutoff', 'uBones'].includes(name)) {
      continue
    }
    const location = gl.getUniformLocation(handle, info.name)!
    const { type, size } = info
    const width = type === gl.FLOAT ? 1 : type === gl.FLOAT_VEC2 ? 2 : type === gl.FLOAT_VEC3 ? 3 : type === gl.FLOAT_VEC4 ? 4 : type === gl.FLOAT_MAT3 ? 9 : type === gl.FLOAT_MAT4 ? 16 : 0
    if (!width) {
      throw new TypeError(`Unsupported WebGL uniform: ${name}`)
    }
    // 多个材质可以共用同一个程序，快照必须属于程序而非材质。
    const length = width * size
    if (length === 1) {
      let previous: number | undefined
      uploads.push((values) => {
        const value = values[name]
        const scalar = value instanceof Float32Array && value.length === 1 ? value[0] : value
        if (typeof scalar !== 'number') {
          throw new TypeError(`Expected 1 floats for ${name}`)
        }
        if (!Object.is(previous, scalar)) {
          gl.uniform1f(location, scalar)
          previous = scalar
        }
      })
      continue
    }
    let previous: Float32Array | undefined
    uploads.push((values) => {
      const value = values[name]
      if (!(value instanceof Float32Array) || value.length !== length) {
        throw new TypeError(`Expected ${length} floats for ${name}`)
      }
      if (previous && sameFloats(previous, value)) {
        return
      }
      switch (width) {
        case 1:
          gl.uniform1fv(location, value)
          break
        case 2:
          gl.uniform2fv(location, value)
          break
        case 3:
          gl.uniform3fv(location, value)
          break
        case 4:
          gl.uniform4fv(location, value)
          break
        case 9:
          gl.uniformMatrix3fv(location, false, value)
          break
        case 16:
          gl.uniformMatrix4fv(location, false, value)
          break
      }
      previous ||= new Float32Array(length)
      previous.set(value)
    })
  }
  return (values: Uniforms3D) => {
    for (let i = 0; i < uploads.length; i++) {
      uploads[i]!(values)
    }
  }
}

// 以默认程序为上下文代次：恢复后即使 gl 对象没换，也不能复用旧位置。
const cache = new WeakMap<MeshProgram, Map<Shader3D, Map<ProgramKind, MaterialBinding>>>()

/** 暂存当前代次的材质程序，不保留网格、纹理或动画实例。 */
export function retainPrograms(owner: MeshProgram) {
  const held: MaterialBinding[] = []
  cache.get(owner)?.forEach(variants => variants.forEach((binding) => {
    binding.references++
    held.push(binding)
  }))
  return () => {
    for (const binding of held) {
      binding.release()
    }
    held.length = 0
  }
}

export function faceNormals(vertices: Float32Array, count: number, normals: Float32Array = new Float32Array(count * 3)) {
  for (let i = 0; i < count * 6; i += 18) {
    const ax = vertices[i + 6]! - vertices[i]!
    const ay = vertices[i + 7]! - vertices[i + 1]!
    const az = vertices[i + 8]! - vertices[i + 2]!
    const bx = vertices[i + 12]! - vertices[i]!
    const by = vertices[i + 13]! - vertices[i + 1]!
    const bz = vertices[i + 14]! - vertices[i + 2]!
    const x = ay * bz - az * by
    const y = az * bx - ax * bz
    const z = ax * by - ay * bx
    const length = Math.hypot(x, y, z) || 1
    for (let j = i / 2; j < i / 2 + 9; j += 3) {
      normals[j] = x / length
      normals[j + 1] = y / length
      normals[j + 2] = z / length
    }
  }
  return normals
}

/** 创建共享材质。修改 uniforms 的值后，下次 render 生效，不触发重新编译。 */
export function createMaterial3D(shader: Shader3D, uniforms: Uniforms3D = {}): Material3D {
  return {
    shader,
    uniforms,
    prepareNormals: shader.normals ? faceNormals : undefined,
    acquire(gl, owner, kind, isLost) {
      let shaders = cache.get(owner)
      if (!shaders) {
        shaders = new Map()
        cache.set(owner, shaders)
      }
      const variants = shaders.get(shader) || new Map<ProgramKind, MaterialBinding>()
      const existing = variants.get(kind)
      if (existing) {
        existing.references++
        return existing
      }
      const program = createMeshProgram(gl, kind, isLost, shader)
      try {
        const binding: MaterialBinding = {
          program,
          references: 1,
          apply: bindUniforms(gl, program.handle),
          release() {
            if (--binding.references !== 0) {
              return
            }
            variants.delete(kind)
            if (!variants.size) {
              shaders.delete(shader)
            }
            if (!isLost?.()) {
              if (gl.getParameter(gl.CURRENT_PROGRAM) === program.handle) {
                gl.useProgram(null)
              }
              gl.deleteProgram(program.handle)
            }
          },
        }
        variants.set(kind, binding)
        shaders.set(shader, variants)
        return binding
      }
      catch (error) {
        if (!isLost?.()) {
          gl.deleteProgram(program.handle)
        }
        throw error
      }
    },
  }
}
