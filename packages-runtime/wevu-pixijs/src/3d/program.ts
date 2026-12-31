import type { Shader3D } from './material'

export type ProgramKind = 'solid' | 'textured' | 'cutout'
export const NORMAL_ATTRIBUTE = 3
export const POSITION_ATTRIBUTE = 0
export const COLOR_ATTRIBUTE = 1
export const UV_ATTRIBUTE = 2

function vertexSource(textured: boolean, shader?: Shader3D) {
  return `
attribute vec3 aPosition,aColor;
uniform mat4 uModelViewProjection;
varying mediump vec3 vColor;
${textured ? 'attribute vec2 aUV; varying mediump vec2 vUV;' : ''}

${shader?.normals ? 'attribute vec3 aNormal;' : ''}
${shader?.vertex ? `uniform mat4 uModel;\n${shader.vertex}` : ''}
void main(){
vColor=aColor;
${textured ? 'vUV=aUV;' : ''}
gl_Position=uModelViewProjection*vec4(${shader?.vertex ? 'transformPosition(aPosition)' : 'aPosition'}, 1.0);
}
`
}

function fragmentSource(textured: boolean, cutout: boolean, shader?: Shader3D) {
  return `
precision mediump float;
varying mediump vec3 vColor;
uniform float uMeshAlpha;
${textured ? 'varying mediump vec2 vUV; uniform sampler2D uTexture;' : ''}
${cutout ? 'uniform float uAlphaCutoff;' : ''}
${shader?.fragment ?? ''}
void main(){
${textured ? 'vec4 texel=texture2D(uTexture,vUV);' : ''}
${cutout ? 'if(texel.a<uAlphaCutoff) discard;' : ''}
vec3 color=vColor${textured ? ' * texel.rgb' : ''};
float a=uMeshAlpha${textured && shader?.textureAlpha ? ' * texel.a' : ''};
gl_FragColor=vec4(${shader?.fragment ? 'shadeColor(color)' : 'color'} * a, a);
}
`
}

export interface MeshProgram {
  handle: WebGLProgram
  matrix: WebGLUniformLocation
  model?: WebGLUniformLocation | null
  cutoff?: WebGLUniformLocation
  alpha: WebGLUniformLocation
  matricesCurrent?: boolean
  lastAlpha?: number
  lastCutoff?: number
  lastModel?: Float32Array
  lastMatrix?: Float32Array
}

/** 比较上次提交的快照，不能按引用判断原地修改的向量或矩阵。 */
export function sameFloats(previous: Float32Array, next: Float32Array) {
  for (let i = 0; i < next.length; i++) {
    if (!Object.is(previous[i], next[i])) {
      return false
    }
  }
  return true
}

export function compileShader(gl: WebGLRenderingContext, type: number, source: string, isLost?: () => boolean): WebGLShader {
  const stage = type === gl.VERTEX_SHADER ? 'vertex' : 'fragment'
  const shader = gl.createShader(type)
  if (!shader) {
    throw new Error(`Could not create ${stage} shader`)
  }

  try {
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(shader)
      throw new Error(`Could not compile ${stage} shader${log ? `: ${log}` : ''}`)
    }
    return shader
  }
  catch (error) {
    if (!isLost?.()) {
      gl.deleteShader(shader)
    }
    throw error
  }
}

export function createMeshProgram(gl: WebGLRenderingContext, material: ProgramKind, isLost?: () => boolean, shader?: Shader3D): MeshProgram {
  const textured = material !== 'solid'
  const prefix = textured ? `#define TEXTURED\n${material === 'cutout' ? '#define CUTOUT\n' : ''}` : ''
  const vertex = compileShader(gl, gl.VERTEX_SHADER, prefix + vertexSource(textured, shader), isLost)
  let fragment: WebGLShader | null = null
  let handle: WebGLProgram | null = null
  try {
    fragment = compileShader(gl, gl.FRAGMENT_SHADER, prefix + fragmentSource(textured, material === 'cutout', shader), isLost)
    handle = gl.createProgram()
    if (!handle) {
      throw new Error('Could not create WebGL program')
    }

    gl.attachShader(handle, vertex)
    gl.attachShader(handle, fragment)
    gl.bindAttribLocation(handle, POSITION_ATTRIBUTE, 'aPosition')
    gl.bindAttribLocation(handle, COLOR_ATTRIBUTE, 'aColor')
    if (textured) {
      gl.bindAttribLocation(handle, UV_ATTRIBUTE, 'aUV')
    }
    if (shader?.normals) {
      gl.bindAttribLocation(handle, NORMAL_ATTRIBUTE, 'aNormal')
    }
    gl.linkProgram(handle)
    if (!gl.getProgramParameter(handle, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(handle)
      throw new Error(`Could not link WebGL program${log ? `: ${log}` : ''}`)
    }

    const uniform = (name: string) => gl.getUniformLocation(handle!, name)
    const matrix = uniform('uModelViewProjection')
    if (matrix === null) {
      throw new Error('Could not locate WebGL mesh transform uniform')
    }
    const alpha = uniform('uMeshAlpha')
    if (alpha === null) {
      throw new Error('Could not locate WebGL mesh alpha uniform')
    }
    const cutoff = material === 'cutout' ? uniform('uAlphaCutoff') : undefined
    if (cutoff === null) {
      throw new Error('Could not locate WebGL texture alpha cutoff uniform')
    }

    gl.detachShader(handle, vertex)
    gl.detachShader(handle, fragment)
    const model = shader?.vertex ? uniform('uModel') : undefined
    return { handle, matrix, alpha, cutoff, model }
  }
  catch (error) {
    if (handle && !isLost?.()) {
      gl.deleteProgram(handle)
    }
    throw error
  }
  finally {
    if (!isLost?.()) {
      gl.deleteShader(vertex)
    }
    if (fragment && !isLost?.()) {
      gl.deleteShader(fragment)
    }
  }
}
