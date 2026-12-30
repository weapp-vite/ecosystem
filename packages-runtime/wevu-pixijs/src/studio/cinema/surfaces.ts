export interface Surface {
  framebuffer: WebGLFramebuffer
  texture: WebGLTexture
  dispose: () => void
}

// WebGL 2 允许读写绑定不同，不能只用 FRAMEBUFFER 恢复两者。
export function savedReadBuffer(gl: WebGLRenderingContext) {
  if ('READ_FRAMEBUFFER_BINDING' in gl) {
    return gl.getParameter((gl as WebGL2RenderingContext).READ_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null
  }
}

export function restoreBuffers(gl: WebGLRenderingContext, draw: WebGLFramebuffer | null, read: WebGLFramebuffer | null | undefined) {
  gl.bindFramebuffer(gl.FRAMEBUFFER, draw)
  if (read !== undefined && read !== draw) {
    gl.bindFramebuffer((gl as WebGL2RenderingContext).READ_FRAMEBUFFER, read)
  }
}

/** 调用方在整组分配或绘制结束时归还外部绑定。 */
export function createSurface(gl: WebGLRenderingContext, width: number, height: number, filter: number, buffer?: WebGLRenderbuffer): Surface {
  const framebuffer = gl.createFramebuffer()
  const texture = gl.createTexture()
  function dispose() {
    gl.deleteFramebuffer(framebuffer)
    gl.deleteTexture(texture)
  }
  try {
    if (!framebuffer || !texture) {
      throw new Error('Cannot allocate cinema surface')
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer)
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0)
    if (buffer) {
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, buffer)
    }
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      throw new Error('Incomplete cinema framebuffer')
    }
    return { framebuffer, texture, dispose }
  }
  catch (error) {
    dispose()
    throw error
  }
}

/** 两次不透明绘制依次清空并复用同一个深度测试附件。 */
export function createSurfaces(gl: WebGLRenderingContext, width: number, height: number) {
  const limit = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), gl.getParameter(gl.MAX_RENDERBUFFER_SIZE))
  if (!(Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0 && width <= limit && height <= limit)) {
    throw new RangeError('Invalid cinema target size')
  }
  const draw = gl.getParameter(gl.FRAMEBUFFER_BINDING)
  const read = savedReadBuffer(gl)
  const texture = gl.getParameter(gl.TEXTURE_BINDING_2D)
  const previous = gl.getParameter(gl.RENDERBUFFER_BINDING)
  const buffer = gl.createRenderbuffer()
  if (!buffer) {
    throw new Error('Cannot allocate cinema depth buffer')
  }
  let color: Surface | undefined
  let depth: Surface | undefined
  function dispose() {
    color?.dispose()
    depth?.dispose()
    gl.deleteRenderbuffer(buffer)
  }
  try {
    gl.bindRenderbuffer(gl.RENDERBUFFER, buffer)
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, width, height)
    color = createSurface(gl, width, height, gl.LINEAR, buffer)
    depth = createSurface(gl, width, height, gl.NEAREST, buffer)
    return { color, depth, dispose }
  }
  catch (error) {
    dispose()
    throw error
  }
  finally {
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.bindRenderbuffer(gl.RENDERBUFFER, previous)
    restoreBuffers(gl, draw, read)
  }
}
