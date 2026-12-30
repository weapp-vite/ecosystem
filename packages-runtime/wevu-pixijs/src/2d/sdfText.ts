import type { SdfGlyph2D } from '../studio/tiles/sdf'
import { link, varying } from './effectProgram'
import { checkGL } from './effectSurface'
import { quadIndices } from './quadBuffer'
import { buildSdfAtlas } from './sdfAtlas'
import { batchCapacity } from './spriteBatch'

export interface SdfTextOptions2D {
  /** 笔画半径，单位与字形坐标相同。 */
  radius: number
  /** 每字形单位的图集采样点数，默认 8。 */
  resolution?: number
  /** 保存轮廓内外的距离范围，单位与字形坐标相同，默认 1。 */
  spread?: number
  /** 包含留白的图集像素上限，默认 4194304；每像素占 4 字节。 */
  maxPixels?: number
  /** 批次的可见字形数上限，默认 256。 */
  capacity?: number
}

export interface SdfTextStyle2D {
  /** 每字形单位对应的视口像素数。 */
  scale: number
  /** 填充色 0xRRGGBB，默认白色。 */
  color?: number
  /** 填充和描边的整体透明度，默认 1。 */
  alpha?: number
  /** 向外描边的宽度，按字形单位计，须小于 spread，默认 0。 */
  outline?: number
  /** 描边色 0xRRGGBB，默认黑色。 */
  outlineColor?: number
}

export interface SdfText2D {
  readonly atlasWidth: number
  readonly atlasHeight: number
  /** 按 Unicode 码点累计单行步进，返回像素宽度；缺字时抛错。 */
  measure: (text: string, scale: number) => number
  /** 在当前帧缓冲与视口上叠绘，原点为视口左上角，返回与 measure 相同的步进。 */
  draw: (text: string, x: number, y: number, style: SdfTextStyle2D) => number
  /** 释放程序、图集和批次缓冲，可重复调用。 */
  dispose: () => void
}

function createProgram(gl: WebGLRenderingContext) {
  const uv = varying('vec2 vUV')
  return link(gl, `
attribute vec2 aPosition;
attribute vec2 aData;
uniform vec2 uScale;
${uv}
void main(){
  gl_Position = vec4(aPosition * uScale + vec2(-1.0, 1.0), 0.0, 1.0);
  vUV = aData;
}`, `
uniform sampler2D uAtlas;
uniform vec4 uFill;
uniform vec4 uOutline;
uniform vec2 uEdge;
${uv}
void main(){
  vec2 rg = texture2D(uAtlas, vUV).rg;
  float d = dot(rg, vec2(256.0, 1.0) / 257.0) - 0.5;
  float fill = smoothstep(-uEdge.x, uEdge.x, d);
  float outer = smoothstep(-uEdge.x, uEdge.x, d + uEdge.y);
  gl_FragColor = uFill * fill + uOutline * (outer - fill);
}`)
}

function isColor(value: number) {
  return Number.isInteger(value) && value >= 0 && value <= 0xFFFFFF
}

/**
 * 为 WebGL 1/2 创建单张距离场图集，不同字号共用。绘制不清屏，不切换视口或帧缓冲；
 * 程序、顶点、纹理槽 0、混合和深度等绘制状态由本次调用设置，后续绘制需自行绑定。上下文恢复后须重建。
 */
export function createSdfText2D(gl: WebGLRenderingContext | WebGL2RenderingContext, glyphs: Readonly<Record<string, SdfGlyph2D>>, options: SdfTextOptions2D): SdfText2D {
  const { radius, resolution = 8, spread = 1, maxPixels = 4194304 } = options
  // WebGL 2 将 0xffff 解释为图元重启索引。
  const capacity = Math.min(16383, batchCapacity(options))
  const { width, height, metrics, pixels } = buildSdfAtlas(glyphs, radius, resolution, spread, maxPixels, gl.getParameter(gl.MAX_TEXTURE_SIZE))
  const vertices = new Float32Array(capacity * 16)
  const program = createProgram(gl)
  let texture: WebGLTexture | null = null
  let vbo: WebGLBuffer | null = null
  let ibo: WebGLBuffer | null = null
  let disposed = false
  function dispose() {
    if (!disposed) {
      disposed = true
      metrics.clear()
      gl.deleteTexture(texture)
      gl.deleteBuffer(ibo)
      gl.deleteBuffer(vbo)
      gl.deleteProgram(program)
    }
  }

  function measure(text: string, scale: number) {
    if (disposed) {
      throw new Error('SDF text renderer is disposed')
    }
    if (!(scale > 0 && Number.isFinite(scale))) {
      throw new RangeError('Invalid SDF text scale')
    }
    let advance = 0
    for (const key of text) {
      const glyph = metrics.get(key)
      if (!glyph) {
        throw new RangeError(`Missing SDF glyph: ${key}`)
      }
      advance += glyph.advance
    }
    const width = advance * scale
    if (!Number.isFinite(width)) {
      throw new RangeError('SDF text advance overflow')
    }
    return width
  }

  let prefix = vertices
  function flush(count: number) {
    const length = count * 16
    if (count !== capacity && prefix.length !== length) {
      prefix = vertices.subarray(0, length)
    }
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, count === capacity ? vertices : prefix)
    gl.drawElements(gl.TRIANGLES, count * 6, gl.UNSIGNED_SHORT, 0)
  }

  function drawGlyphs(text: string, x: number, y: number, scale: number) {
    let count = 0
    let pen = 0
    for (const key of text) {
      const glyph = metrics.get(key)!
      if (glyph.u1) {
        let i = count * 16
        for (let corner = 0; corner < 4; corner++) {
          const right = corner === 1 || corner === 2
          const bottom = corner >= 2
          vertices[i++] = x + (pen + (right ? glyph.right : glyph.left)) * scale
          vertices[i++] = y + (bottom ? glyph.bottom : glyph.top) * scale
          vertices[i++] = right ? glyph.u1 : glyph.u0
          vertices[i++] = bottom ? glyph.v1 : glyph.v0
        }
        if (++count === capacity) {
          flush(count)
          count = 0
        }
      }
      pen += glyph.advance
    }
    if (count) {
      flush(count)
    }
  }

  function setColor(location: WebGLUniformLocation, rgb: number, alpha: number) {
    const factor = alpha / 255
    gl.uniform4f(location, (rgb >> 16) * factor, ((rgb >> 8) & 255) * factor, (rgb & 255) * factor, alpha)
  }

  try {
    texture = gl.createTexture()
    vbo = gl.createBuffer()
    ibo = gl.createBuffer()
    if (!texture || !vbo || !ibo) {
      throw new Error('Cannot allocate SDF text resources')
    }
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
    gl.bufferData(gl.ARRAY_BUFFER, vertices.byteLength, gl.DYNAMIC_DRAW)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo)
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, quadIndices(capacity), gl.STATIC_DRAW)
    const viewportScale = gl.getUniformLocation(program, 'uScale')
    const fill = gl.getUniformLocation(program, 'uFill')
    const border = gl.getUniformLocation(program, 'uOutline')
    const edge = gl.getUniformLocation(program, 'uEdge')
    checkGL(gl, 'SDF atlas setup')
    if (viewportScale === null || fill === null || border === null || edge === null) {
      throw new Error('Cannot locate SDF text uniforms')
    }

    return {
      atlasWidth: width,
      atlasHeight: height,
      measure,
      draw(text, x, y, { scale, color = 0xFFFFFF, alpha = 1, outline = 0, outlineColor = 0 }) {
        if (!Number.isFinite(x) || !Number.isFinite(y) || !isColor(color) || !isColor(outlineColor)
          || !(alpha >= 0 && alpha <= 1 && outline >= 0 && outline < spread)) {
          throw new RangeError('Invalid SDF text coordinates or style')
        }
        // 先检查整行，避免在跨批次时才发现缺字，留下半行内容。
        const advance = measure(text, scale)
        if (!alpha || !text) {
          return advance
        }
        const viewport = gl.getParameter(gl.VIEWPORT) as Int32Array
        if (!viewport || !(viewport[2] > 0 && viewport[3] > 0)) {
          throw new Error('SDF text requires a non-empty WebGL viewport')
        }
        gl.useProgram(program)
        try {
          gl.uniform2f(viewportScale, 2 / viewport[2], -2 / viewport[3])
          setColor(fill, color, alpha)
          setColor(border, outlineColor, alpha)
          // 一像素的平滑带，缩小时不越过图集保存的最远距离。
          const offset = outline / (2 * spread)
          gl.uniform2f(edge, Math.min(0.5 - offset, 0.25 / (spread * scale)), offset)
          gl.activeTexture(gl.TEXTURE0)
          gl.bindTexture(gl.TEXTURE_2D, texture)
          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo)
          gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
          gl.enableVertexAttribArray(0)
          gl.enableVertexAttribArray(1)
          gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0)
          gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8)
          gl.disable(gl.DEPTH_TEST)
          gl.disable(gl.CULL_FACE)
          gl.disable(gl.STENCIL_TEST)
          gl.colorMask(true, true, true, true)
          gl.enable(gl.BLEND)
          gl.blendEquation(gl.FUNC_ADD)
          gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
          drawGlyphs(text, x, y, scale)
          checkGL(gl, 'SDF text draw')
          return advance
        }
        finally {
          gl.disableVertexAttribArray(0)
          gl.disableVertexAttribArray(1)
          gl.useProgram(null)
        }
      },
      dispose,
    }
  }
  catch (error) {
    dispose()
    throw error
  }
}
