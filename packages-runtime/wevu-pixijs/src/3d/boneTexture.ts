// 每个矩阵占四个连续像素。列数整除骨架宽度，尾批无需补齐或重排。
const reader = `
uniform highp sampler2D uBones;
uniform vec2 uBoneRow;
vec4 bCol(float i){vec2 s=uBoneRow;return texture2D(uBones,(vec2(mod(i,s.x),floor(i/s.x))+.5)/s);}
mat4 bone(float i){i*=4.;return mat4(bCol(i),bCol(i+1.),bCol(i+2.),bCol(i+3.));}`

interface Palette {
  owner: object
  references: number
  capacity: number
  row: Float32Array
  offsets?: WebGLBuffer
  pages: { texture: WebGLTexture, revision: number }[]
}

// 矩阵流区分角色组和骨架，默认程序区分同一画布恢复前后的 GPU 代次。
const palettes = new WeakMap<object, Palette>()

function allocate(gl: WebGLRenderingContext, [width, height]: Float32Array) {
  const texture = gl.createTexture()
  if (!texture) {
    return
  }
  const target = gl.TEXTURE_2D
  let ready = false
  gl.activeTexture(gl.TEXTURE0 + 1)
  try {
    gl.bindTexture(target, texture)
    for (const filter of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) {
      gl.texParameteri(target, filter, gl.NEAREST)
    }
    for (const wrap of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) {
      gl.texParameteri(target, wrap, gl.CLAMP_TO_EDGE)
    }
    gl.texImage2D(target, 0, gl.RGBA, width!, height!, 0, gl.RGBA, gl.FLOAT, null)
    if (gl.getError() !== gl.NO_ERROR) {
      return
    }
    // 有的宿主声明支持浮点纹理，却缺少子区域更新。
    gl.texSubImage2D(target, 0, 0, 0, 4, 1, gl.RGBA, gl.FLOAT, new Float32Array(16))
    ready = gl.getError() === gl.NO_ERROR
  }
  finally {
    gl.bindTexture(target, null)
    gl.activeTexture(gl.TEXTURE0)
    if (!ready) {
      gl.deleteTexture(texture)
    }
  }
  return ready ? texture : undefined
}

/** 可选的 WebGL1 骨骼纹理策略。相同矩阵流的材质共用各批纹理，按引用计数释放。 */
export function boneTexture(gl: WebGLRenderingContext, joints: number, count: number, stream?: { revision: number }, owner: object = gl) {
  let shared = stream && palettes.get(stream)
  if (!shared || shared.owner !== owner) {
    if (!(gl.getParameter(gl.MAX_VERTEX_TEXTURE_IMAGE_UNITS) > 0)
      || !(gl.getParameter(gl.MAX_COMBINED_TEXTURE_IMAGE_UNITS) >= 2)
      || !gl.getExtension('OES_texture_float')) {
      return
    }
    const limit = gl.getParameter(gl.MAX_TEXTURE_SIZE)
    let columns = 1
    while (columns * limit < joints * count && columns * 8 <= limit && joints % (columns * 2) === 0) {
      columns *= 2
    }
    const capacity = Math.min(count, Math.floor(limit * columns / joints))
    if (capacity < 1) {
      return
    }
    shared = { owner, capacity, row: new Float32Array([4 * columns, capacity * joints / columns]), pages: [], references: 0 }
  }
  // 首个材质只分配一页并顺序覆盖；有第二个消费者时才为各批保留独立纹理。
  const pool = shared
  const { row, capacity, pages } = pool
  const oldLength = pages.length
  const required = oldLength ? Math.ceil(count / capacity) : 1
  try {
    while (pages.length < required) {
      const texture = allocate(gl, row)
      if (!texture) {
        return
      }
      pages.push({ texture, revision: -1 })
    }
  }
  finally {
    if (pages.length < required) {
      while (pages.length > oldLength) {
        gl.deleteTexture(pages.pop()!.texture)
      }
    }
  }
  if (stream) {
    palettes.set(stream, pool)
  }
  pool.references++
  let released = false
  return {
    capacity,
    reader,
    row,
    pool,
    upload(location: WebGLUniformLocation, data: Float32Array, block = 0) {
      const page = pages.length === 1 ? pages[0]! : pages[block]!
      const write = !stream || (pages.length === 1 && capacity < count) || page.revision !== stream.revision
      gl.activeTexture(gl.TEXTURE0 + 1)
      try {
        gl.bindTexture(gl.TEXTURE_2D, page.texture)
        if (write) {
          gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, row[0]!, data.length / (4 * row[0]!), gl.RGBA, gl.FLOAT, data)
          page.revision = stream?.revision ?? -1
        }
        gl.uniform1i(location, 1)
      }
      finally {
        gl.activeTexture(gl.TEXTURE0)
      }
      return write ? data.byteLength : 0
    },
    dispose() {
      if (released) {
        return
      }
      released = true
      if (--pool.references === 0) {
        if (stream && palettes.get(stream) === pool) {
          palettes.delete(stream)
        }
        gl.deleteBuffer(pool.offsets ?? null)
        for (const page of pages) {
          gl.deleteTexture(page.texture)
        }
      }
    },
  }
}
