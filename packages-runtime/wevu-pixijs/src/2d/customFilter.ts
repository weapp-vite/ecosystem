import type { Texture2D } from '../effects'

/** float 使用数值；向量、列主序矩阵及其数组使用连续的浮点数据。 */
export type Uniform2D = number | Float32Array

export interface ShaderFilterOptions2D {
  /**
   * 可信的 GLSL ES 1.00 声明和 vec4 shadeColor(vec4 src) 函数，输入、返回均为预乘 RGBA。
   * 内置 vUV（左上角为原点）、uInputSize、uTexel（单像素 UV 步长）、uSource 和越界返回透明的 tap(vec2 uv)。
   * 不要重定义上述符号、uY 或 main，也不要用 discard 留下旧像素。
   */
  readonly fragment: string
  /** 与片元中声明的 float、vec2–4、mat2–4 及其数组对应。保留引用，可逐帧原位更新。 */
  readonly uniforms?: Record<string, Uniform2D>
  /** 每轴最大采样偏移，单位为输入像素。只读 src 时填 0；省略时按任意位置采样，保守地重绘全图。 */
  readonly padding?: number
}

export interface ShaderFilter2D {
  readonly type: 'shader'
  readonly fragment: string
  readonly uniforms: Record<string, Uniform2D>
  readonly padding: number
  /** @internal */
  readonly setup: typeof setup
  /** @internal */
  readonly texture?: Texture2D
  /** @internal */
  readonly prepare?: (width: number, height: number, otherWidth: number, otherHeight: number) => void
}

interface ShaderPass {
  program: WebGLProgram
  uploads: ((filter: ShaderFilter2D) => void)[]
  y: WebGLUniformLocation | null
  texel: WebGLUniformLocation | null
  size: WebGLUniformLocation | null
  used: number
}

export interface ShaderCache {
  bind: (filter: ShaderFilter2D, width: number, height: number, y: number) => void
  dispose: () => void
}

function bindUniforms(gl: WebGLRenderingContext, program: WebGLProgram) {
  const uploads: ShaderPass['uploads'] = []
  const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) as number
  for (let i = 0; i < count; i++) {
    const { name: key, type, size } = gl.getActiveUniform(program, i)!
    if (key === 'uSource' || key === 'uY' || key === 'uTexel' || key === 'uInputSize') {
      continue
    }
    const name = key.replace(/\[0\]$/, '')
    const location = gl.getUniformLocation(program, key)
    if (key === 'uOther' && type === gl.SAMPLER_2D) {
      gl.useProgram(program)
      gl.uniform1i(location, 1)
      uploads.push((filter) => {
        if (!filter.texture) {
          throw new TypeError('Missing second filter texture')
        }
      })
      continue
    }
    const width = type === gl.FLOAT ? 1 : type === gl.FLOAT_VEC2 ? 2 : type === gl.FLOAT_VEC3 ? 3 : type === gl.FLOAT_VEC4 || type === gl.FLOAT_MAT2 ? 4 : type === gl.FLOAT_MAT3 ? 9 : type === gl.FLOAT_MAT4 ? 16 : 0
    if (!width) {
      throw new TypeError(`Unsupported filter uniform: ${name}`)
    }
    const length = width * size
    const array = size > 1 || key !== name
    uploads.push((filter) => {
      const value = filter.uniforms[name]
      if (typeof value === 'number' && !array && length === 1 && Number.isFinite(value)) {
        gl.uniform1f(location, value)
        return
      }
      // 编译器可裁掉数组未使用的尾部，WebGL 上传时忽略超出活跃范围的元素。
      if (!(value instanceof Float32Array) || (array ? value.length < length || value.length % width !== 0 : value.length !== length)) {
        throw new TypeError(`Expected ${length} floats for filter uniform ${name}`)
      }
      for (let j = 0; j < length; j++) {
        if (!Number.isFinite(value[j])) {
          throw new RangeError(`Expected finite filter uniform ${name}`)
        }
      }
      switch (type) {
        case gl.FLOAT:
          gl.uniform1fv(location, value)
          break
        case gl.FLOAT_VEC2:
          gl.uniform2fv(location, value)
          break
        case gl.FLOAT_VEC3:
          gl.uniform3fv(location, value)
          break
        case gl.FLOAT_VEC4:
          gl.uniform4fv(location, value)
          break
        case gl.FLOAT_MAT2:
          gl.uniformMatrix2fv(location, false, value)
          break
        case gl.FLOAT_MAT3:
          gl.uniformMatrix3fv(location, false, value)
          break
        case gl.FLOAT_MAT4:
          gl.uniformMatrix4fv(location, false, value)
          break
      }
    })
  }
  return uploads
}

function setup(gl: WebGLRenderingContext, compile: (fragment: string) => WebGLProgram): ShaderCache {
  function create(fragment: string) {
    const program = compile(`
uniform vec2 uInputSize;
uniform vec2 uTexel;
${fragment}
void main(){ gl_FragColor = shadeColor(texture2D(uSource, vUV)); }
`)
    try {
      const uploads = bindUniforms(gl, program)
      const y = gl.getUniformLocation(program, 'uY')
      const texel = gl.getUniformLocation(program, 'uTexel')
      const size = gl.getUniformLocation(program, 'uInputSize')
      return { program, uploads, y, texel, size, used: 0 }
    }
    catch (error) {
      gl.deleteProgram(program)
      throw error
    }
  }
  // 同一管线按源码共享程序，不保留滤镜或用户参数；上下文失效时缓存随管线后端一起丢弃。
  const programs = new Map<string, ShaderPass>()
  let clock = 0
  return {
    bind(filter: ShaderFilter2D, width: number, height: number, y: number) {
      const key = filter.fragment
      let pass = programs.get(key)
      if (!pass) {
        pass = create(key)
        if (programs.size === 16) {
          let oldest = Infinity
          let victim = ''
          for (const [source, item] of programs) {
            if (item.used < oldest) {
              oldest = item.used
              victim = source
            }
          }
          gl.deleteProgram(programs.get(victim)!.program)
          programs.delete(victim)
        }
        programs.set(key, pass)
      }
      pass.used = ++clock
      gl.useProgram(pass.program)
      gl.uniform1f(pass.y, y)
      if (pass.size) {
        gl.uniform2f(pass.size, width, height)
      }
      if (pass.texel) {
        gl.uniform2f(pass.texel, 1 / width, 1 / height)
      }
      for (const upload of pass.uploads) {
        upload(filter)
      }
    },
    dispose() {
      programs.forEach(pass => gl.deleteProgram(pass.program))
      programs.clear()
    },
  }
}

// 双输入合成只读取当前位置的主图，不扩大主图脏区。
export function createTextureFilter(texture: Texture2D, fragment: string, uniforms: ShaderFilter2D['uniforms'], prepare: NonNullable<ShaderFilter2D['prepare']>): ShaderFilter2D {
  return Object.freeze({ type: 'shader', texture, fragment, uniforms, prepare, padding: 0, setup })
}

/** 创建可与内置滤镜混排的单遍滤镜。首次绘制时链接；修改 uniform 后应省略 dirty 全量重绘。 */
export function createShaderFilter2D({ fragment, uniforms = {}, padding }: ShaderFilterOptions2D): ShaderFilter2D {
  if (padding !== undefined && (!Number.isFinite(padding) || padding < 0)) {
    throw new RangeError('Expected a nonnegative finite filter padding')
  }
  return Object.freeze({ type: 'shader', fragment, uniforms, padding: padding === undefined ? Infinity : Math.ceil(padding), setup })
}
