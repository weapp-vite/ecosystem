import type { Image2D } from '../../2d'
import type { MeshTexture } from '../../3d/textures'
import type { RigMask } from './clip'
import type { DrawableSlot, RegionRig2D } from './rig'
import { attach } from '../../2d/quadBuffer'
import { spriteFrameHeight, spriteFrameWidth } from '../../2d/spriteFrame'
import { createTextureStore } from '../../3d/textures'
import { createTriangleClipper } from './clipTriangles'

const varying = `
varying mediump vec2 uv;
varying mediump vec4 light;
varying mediump vec4 dark;
varying mediump vec4 offset;
varying mediump vec4 bounds;`
const vertex = `
attribute vec4 aVertex;
attribute vec4 aLight;
attribute vec4 aDark;
attribute vec4 aOffset;
attribute vec4 aBounds;
uniform vec2 uScale;
${varying}
void main(){
  gl_Position=vec4(aVertex.xy*uScale+vec2(-1.,1.),0.,1.);
  uv=aVertex.zw;
  light=aLight;
  dark=aDark;
  offset=aOffset;
  bounds=aBounds;
}`
const fragment = `
precision mediump float;
uniform sampler2D page;
${varying}
void main(){
  vec4 c=texture2D(page, uv);
  vec2 inside=step(bounds.xy,uv)*step(uv,bounds.zw);
  float alpha=clamp(c.a*dark.a+offset.a,0.,1.)*light.a*inside.x*inside.y;
  vec3 rgb=clamp(c.rgb*light.rgb+(vec3(1.)-c.rgb)*dark.rgb+offset.rgb,0.,1.);
  gl_FragColor=vec4(rgb*alpha,alpha);
}`

function blend(gl: WebGLRenderingContext, mode: GlobalCompositeOperation) {
  switch (mode) {
    case 'source-over': return gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    case 'lighter': return gl.blendFunc(gl.ONE, gl.ONE)
    case 'screen': return gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_COLOR)
    case 'multiply': return gl.blendFuncSeparate(gl.DST_COLOR, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    case 'destination-out': return gl.blendFunc(gl.ZERO, gl.ONE_MINUS_SRC_ALPHA)
    case 'destination-in': return gl.blendFunc(gl.ZERO, gl.SRC_ALPHA)
    default: throw new RangeError(`Unsupported WebGL rig blend mode: ${mode}`)
  }
}

const stride = 20
const corners = [0, 1, 2, 0, 2, 3]
const black = [0, 0, 0, 0] as const

/** 独占 WebGL 画布。依照插槽顺序合并相邻同图页、同混合模式的网格和图块。 */
export function createRigRenderer2D(gl: WebGLRenderingContext, options: { capacity?: number, nearest?: boolean } = {}) {
  const capacity = options.capacity ?? 2048
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 65536) {
    throw new RangeError('Expected 1..65536 triangles per batch')
  }
  const maximum = 3 * capacity * stride
  let data = new Float32Array(Math.min(maximum, 3 * 128 * stride))
  const program = gl.createProgram()
  if (!program) {
    throw new Error('Cannot allocate skeletal program')
  }
  const buffer = gl.createBuffer()
  const store = createTextureStore(gl, options.nearest ? gl.NEAREST : gl.LINEAR)
  const textures = new Map<Image2D, MeshTexture>()
  let disposed = false
  let used = 0
  let calls = 0
  let page: MeshTexture | undefined
  let currentMask: RigMask | undefined
  let mode: GlobalCompositeOperation | undefined
  let view = data
  let uploaded = 0
  function dispose() {
    if (!disposed) {
      disposed = true
      for (const texture of textures.values()) {
        store.release(texture)
      }
      textures.clear()
      page = undefined
      currentMask = undefined
      gl.useProgram(null)
      gl.deleteBuffer(buffer)
      gl.deleteProgram(program)
    }
  }
  try {
    if (!buffer) {
      throw new Error('Cannot allocate skeletal vertex buffer')
    }
    attach(gl, program, gl.VERTEX_SHADER, vertex)
    attach(gl, program, gl.FRAGMENT_SHADER, fragment)
    const attributes = ['aVertex', 'aLight', 'aDark', 'aOffset', 'aBounds']
    attributes.forEach((name, i) => gl.bindAttribLocation(program, i, name))
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(program) ?? 'Cannot link skeletal program')
    }
  }
  catch (error) {
    dispose()
    throw error
  }
  const scale = gl.getUniformLocation(program, 'uScale')
  const origin = { x: 0, y: 0 }
  const axisX = { x: 0, y: 0 }
  const axisY = { x: 0, y: 0 }
  function flush() {
    if (!used) {
      return
    }
    if (view.length !== used) {
      view = used === data.length ? data : data.subarray(0, used)
    }
    // 容器会在缓冲变更后提交整个底层 VBO。只为实际顶点分配显存；
    // 固定拓扑重复使用同一个缓冲，不把预留容量传给宿主。
    if (uploaded !== used) {
      gl.bufferData(gl.ARRAY_BUFFER, view, gl.DYNAMIC_DRAW)
      uploaded = used
    }
    else {
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, view)
    }
    gl.drawArrays(gl.TRIANGLES, 0, used / stride)
    used = 0
    calls++
  }
  const style = new Float32Array(stride - 4)
  let clipper: ReturnType<typeof createTriangleClipper> | undefined
  function write(x: number, y: number, u: number, v: number) {
    if (used === data.length) {
      if (used === maximum) {
        flush()
      }
      else {
        const next = new Float32Array(Math.min(maximum, used * 2))
        next.set(data)
        view = data = next
      }
    }
    data[used++] = x
    data[used++] = y
    data[used++] = u
    data[used++] = v
    data.set(style, used)
    used += style.length
  }
  function clipped(values: Float64Array, i: number) {
    write(values[i]!, values[i + 1]!, values[i + 2]!, values[i + 3]!)
  }
  function submit(rig: Pick<RegionRig2D, 'root'>, slot: DrawableSlot, parentAlpha: number, parentMode?: GlobalCompositeOperation) {
    const { current, node } = slot
    const sprite = current?.sprite
    if (!current || !sprite?.visible || !node.visible || !sprite.frame) {
      return
    }
    const alpha = parentAlpha * Math.min(1, node.alpha) * Math.min(1, sprite.alpha)
    if (!(alpha > 0)) {
      return
    }
    const image = sprite.image
    const nextMode = sprite.blendMode ?? node.blendMode ?? parentMode ?? 'source-over'
    if (!page || image !== page.image || nextMode !== mode) {
      flush()
      if (!page || image !== page.image) {
        page = textures.get(image)
        if (!page) {
          page = store.acquire(image)
          textures.set(image, page)
        }
        gl.bindTexture(gl.TEXTURE_2D, page.handle)
      }
      if (nextMode !== mode) {
        blend(gl, nextMode)
        mode = nextMode
      }
    }
    const f = sprite.frame
    const sw = spriteFrameWidth(f)
    const sh = spriteFrameHeight(f)
    const w = f.trim?.originalWidth ?? sw
    const h = f.trim?.originalHeight ?? sh
    const sx = sprite.width === undefined ? 1 / (f.resolution ?? 1) : sprite.width / w
    const sy = sprite.height === undefined ? 1 / (f.resolution ?? 1) : sprite.height / h
    const left = ((f.trim?.offsetX ?? 0) - sprite.anchorX * w) * sx
    const top = ((f.trim?.offsetY ?? 0) - sprite.anchorY * h) * sy
    const invW = 1 / page.width
    const invH = 1 / page.height
    const p = current.mesh?.positions
    const indices = current.mesh?.triangles ?? corners
    const uv = current.pixels
    sprite.toGlobal(0, 0, origin)
    sprite.toGlobal(1, 0, axisX)
    sprite.toGlobal(0, 1, axisY)
    const xx = axisX.x - origin.x
    const xy = axisX.y - origin.y
    const yx = axisY.x - origin.x
    const yy = axisY.y - origin.y
    const color = current.color
    style[0] = slot.tint[0] * (color?.[0] ?? 1)
    style[1] = slot.tint[1] * (color?.[1] ?? 1)
    style[2] = slot.tint[2] * (color?.[2] ?? 1)
    style[3] = alpha
    style[4] = slot.dark?.[0] ?? 0
    style[5] = slot.dark?.[1] ?? 0
    style[6] = slot.dark?.[2] ?? 0
    style[7] = slot.alphaMultiplier ?? 1
    style.set(slot.offset ?? black, 8)
    style[12] = f.x * invW
    style[13] = f.y * invH
    style[14] = (f.x + f.width) * invW
    style[15] = (f.y + f.height) * invH
    if (slot.mask !== currentMask) {
      currentMask = slot.mask
      if (currentMask) {
        clipper ??= createTriangleClipper()
        clipper.prepare(rig.root, currentMask.positions)
      }
    }
    for (let i = 0; i < indices.length; i++) {
      const index = indices[i]!
      const u = index === 1 || index === 2 ? 1 : 0
      const v = index >= 2 ? 1 : 0
      const x = p ? p[index * 2]! : left + u * sw * sx
      const y = p ? p[index * 2 + 1]! : top + v * sh * sy
      const px = origin.x + x * xx + y * yx
      const py = origin.y + x * xy + y * yy
      const tu = (uv ? uv[index * 2]! : f.x + (f.rotated ? 1 - v : u) * f.width) * invW
      const tv = (uv ? uv[index * 2 + 1]! : f.y + (f.rotated ? u : v) * f.height) * invH
      if (currentMask) {
        const j = (i % 3) * 4
        const input = clipper!.input
        input[j] = px
        input[j + 1] = py
        input[j + 2] = tu
        input[j + 3] = tv
        if (j === 8) {
          clipper!.clip(clipped)
        }
      }
      else {
        write(px, py, tu, tv)
      }
    }
  }
  return {
    /** 按逻辑像素绘制。颜色为直通 RGBA，缺省透明；返回实际提交次数。 */
    render(rigs: readonly Pick<RegionRig2D, 'root' | 'slots'>[], width = gl.drawingBufferWidth, height = gl.drawingBufferHeight, clear: readonly [number, number, number, number] = black) {
      if (disposed) {
        throw new Error('Disposed skeletal renderer')
      }
      if (!(width > 0 && height > 0 && Number.isFinite(width) && Number.isFinite(height))) {
        throw new RangeError('Invalid skeletal viewport')
      }
      used = calls = 0
      page = mode = currentMask = undefined
      gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight)
      gl.clearColor(clear[0] * clear[3], clear[1] * clear[3], clear[2] * clear[3], clear[3])
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.useProgram(program)
      gl.uniform2f(scale, 2 / width, -2 / height)
      gl.disable(gl.DEPTH_TEST)
      gl.enable(gl.BLEND)
      gl.activeTexture(gl.TEXTURE0)
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
      for (let i = 0; i < 5; i++) {
        gl.enableVertexAttribArray(i)
        gl.vertexAttribPointer(i, 4, gl.FLOAT, false, stride * 4, i * 16)
      }
      for (const rig of rigs) {
        if (rig.root.visible) {
          for (const slot of rig.slots) {
            submit(rig, slot as DrawableSlot, Math.min(1, rig.root.alpha), rig.root.blendMode)
          }
        }
      }
      flush()
      return calls
    },
    release(image: Image2D) {
      const texture = textures.get(image)
      if (texture) {
        store.release(texture)
        textures.delete(image)
        if (page === texture) {
          page = undefined
        }
      }
    },
    dispose,
  }
}
