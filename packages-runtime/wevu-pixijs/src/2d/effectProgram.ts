import type { PipelineSprite2D } from '../effects'
import type { SpriteRegion } from './spriteBatch'
import { attach, quadIndices } from './quadBuffer'
import { writeQuad } from './spriteBatch'

const precision = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
`

export function link(gl: WebGLRenderingContext, vertex: string, fragment: string) {
  const program = gl.createProgram()
  if (!program) {
    throw new Error('Cannot create WebGL effects program')
  }
  try {
    attach(gl, program, gl.VERTEX_SHADER, vertex)
    attach(gl, program, gl.FRAGMENT_SHADER, precision + fragment)
    gl.bindAttribLocation(program, 0, 'aPosition')
    gl.bindAttribLocation(program, 1, 'aData')
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(`Cannot link effects program: ${gl.getProgramInfoLog(program)}`)
    }
    return program
  }
  catch (error) {
    gl.deleteProgram(program)
    throw error
  }
}

export function varying(declaration: string) {
  return `
#ifdef GL_FRAGMENT_PRECISION_HIGH
varying highp ${declaration};
#else
varying mediump ${declaration};
#endif
`
}

// 槽位和透明度在顶点高精度下解包；不扩大原有 20 B 顶点，也不在片元动态索引采样器数组。
const vertex = `
attribute vec2 aPosition;
attribute vec3 aData;
uniform vec2 uScale;
${varying('vec4 vData')}
void main(){
  float slot = floor(aData.z * 0.5);
  vData = vec4(aData.xy, aData.z - slot * 2.0, slot);
  gl_Position = vec4(aPosition * uScale + vec2(-1.0, -sign(uScale.y)), 0.0, 1.0);
}`

function makeBatchProgram(gl: WebGLRenderingContext, slots: number) {
  let samplers = ''
  let sample = ''
  for (let i = 0; i < slots; i++) {
    samplers += `uniform sampler2D uPage${i};\n`
    const read = `color = texture2D(uPage${i}, vData.xy);`
    sample += i + 1 === slots ? read : `if(vData.w < ${i}.5) { ${read} } else `
  }
  return link(gl, vertex, `${samplers}
${varying('vec4 vData')}
void main(){
  vec4 color;
  ${sample}
  gl_FragColor = color * vData.z;
}`)
}

export function batchProgram(gl: WebGLRenderingContext, requested: number) {
  let slots = Math.min(requested, gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS))
  if (!(slots >= 1)) {
    throw new Error('No fragment texture units available')
  }
  let program: WebGLProgram
  for (;;) {
    try {
      program = makeBatchProgram(gl, slots)
      break
    }
    catch (error) {
      if (slots <= 1 || gl.isContextLost?.()) {
        throw error
      }
      slots = Math.floor(slots / 2)
    }
  }
  return { program, slots }
}

export function createDrawList(gl: WebGLRenderingContext, capacity: number, requested: number) {
  const { program, slots } = batchProgram(gl, requested)
  const vertices = new Float32Array(capacity * 20)
  const pages: WebGLTexture[] = []
  const samplers = Array.from({ length: slots }, (_, i) => gl.getUniformLocation(program, `uPage${i}`))
  const scale = gl.getUniformLocation(program, 'uScale')
  const vbo = gl.createBuffer()
  const ibo = gl.createBuffer()
  function dispose() {
    gl.deleteProgram(program)
    gl.deleteBuffer(vbo)
    gl.deleteBuffer(ibo)
    pages.length = 0
  }
  if (!vbo || !ibo) {
    dispose()
    throw new Error('Cannot allocate effects buffers')
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
  gl.bufferData(gl.ARRAY_BUFFER, vertices.byteLength, gl.DYNAMIC_DRAW)
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo)
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, quadIndices(capacity), gl.STATIC_DRAW)
  let count = 0
  let calls = 0
  let prefix = vertices
  let assigned = 0
  function flush() {
    if (!count) {
      return
    }
    for (let i = 0; i < pages.length; i++) {
      gl.activeTexture(gl.TEXTURE0 + i)
      gl.bindTexture(gl.TEXTURE_2D, pages[i]!)
    }
    // 未用的采样器也必须指向完整且不与输出附件冲突的纹理。
    for (let i = assigned; i < pages.length; i++) {
      gl.uniform1i(samplers[i]!, i)
    }
    for (let i = pages.length; i < assigned; i++) {
      gl.uniform1i(samplers[i]!, 0)
      gl.activeTexture(gl.TEXTURE0 + i)
      gl.bindTexture(gl.TEXTURE_2D, null)
    }
    assigned = pages.length
    if (prefix.length !== count * 20) {
      prefix = count === capacity ? vertices : vertices.subarray(0, count * 20)
    }
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, prefix)
    gl.drawElements(gl.TRIANGLES, count * 6, gl.UNSIGNED_SHORT, 0)
    calls++
    count = pages.length = 0
  }
  return {
    program,
    slots,
    dispose,
    begin(width: number, height: number, offscreen: boolean) {
      calls = count = pages.length = 0
      gl.useProgram(program)
      gl.uniform2f(scale, 2 / width, (offscreen ? 2 : -2) / height)
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo)
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
      gl.enableVertexAttribArray(0)
      gl.enableVertexAttribArray(1)
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 20, 0)
      gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 20, 8)
      gl.enable(gl.BLEND)
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      gl.clear(gl.COLOR_BUFFER_BIT)
    },
    push(sprite: PipelineSprite2D, rect: SpriteRegion, page: WebGLTexture) {
      let slot = pages.indexOf(page)
      if (count === capacity || (slot < 0 && pages.length === slots)) {
        flush()
        slot = -1
      }
      if (slot < 0) {
        slot = pages.push(page) - 1
      }
      writeQuad(vertices, count++ * 20, sprite, rect, slot * 2 + Math.min(1, sprite.alpha))
    },
    end() {
      flush()
      return calls
    },
  }
}
