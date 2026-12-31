import type { Surface } from './effectSurface'
import { batchProgram } from './effectProgram'
import { quadIndices } from './quadBuffer'

interface Batch {
  first: number
  count: number
  blend: GlobalCompositeOperation
  pages: WebGLTexture[]
}

/** 裁剪后的凸多边形。每个点为画布逻辑位置和纹理坐标。 */
export interface SceneQuad {
  vertices: number[]
  alpha: number
  blend: GlobalCompositeOperation
  dirty: boolean
  start: number
  slot: number
  extraSlots?: number[]
  frame: number
}

function blend(gl: WebGLRenderingContext, mode: GlobalCompositeOperation) {
  switch (mode) {
    case 'source-over':
      return gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    case 'lighter':
      return gl.blendFunc(gl.ONE, gl.ONE)
    case 'destination-over':
      return gl.blendFunc(gl.ONE_MINUS_DST_ALPHA, gl.ONE)
    case 'destination-out':
      return gl.blendFunc(gl.ZERO, gl.ONE_MINUS_SRC_ALPHA)
    case 'source-atop':
      return gl.blendFunc(gl.DST_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
    case 'xor':
      return gl.blendFunc(gl.ONE_MINUS_DST_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
    default: throw new RangeError(`Unsupported WebGL blend: ${mode}`)
  }
}

// 顶点按显示顺序连续排列。各批共享一块索引缓冲，只移动属性起点；
// 不把前一批的槽位绑定或顶点偏移当成本批可复用的保证。
export function createSceneQueue(gl: WebGLRenderingContext, capacity: number, textures: number) {
  const { program, slots } = batchProgram(gl, textures)
  const scale = gl.getUniformLocation(program, 'uScale')
  const samplers = Array.from({ length: slots }, (_, i) => gl.getUniformLocation(program, `uPage${i}`))
  const vbo = gl.createBuffer()
  const ibo = gl.createBuffer()
  const batches: Batch[] = []
  let data = new Float32Array(0)
  let allocated = 0
  let assigned = 0
  let frame = 0
  let count = 0
  let batchCount = 0
  let first = 0
  let end = 0
  function dispose() {
    gl.deleteProgram(program)
    gl.deleteBuffer(vbo)
    gl.deleteBuffer(ibo)
    batches.length = 0
  }
  if (!vbo || !ibo) {
    dispose()
    throw new Error('Cannot allocate WebGL scene buffers')
  }
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo)
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, quadIndices(capacity), gl.STATIC_DRAW)

  function append(item: SceneQuad, page: WebGLTexture, vertex: number, last: number) {
    let batch = batches[batchCount - 1]
    let slot = batch?.pages.indexOf(page) ?? -1
    if (!batch || batch.blend !== item.blend || batch.count === capacity || (slot < 0 && batch.pages.length >= slots)) {
      batch = batches[batchCount] ??= { first: 0, count: 0, blend: item.blend, pages: [] }
      batchCount++
      batch.first = count
      batch.count = batch.pages.length = 0
      batch.blend = item.blend
      slot = -1
    }
    if (slot < 0) {
      slot = batch.pages.push(page) - 1
    }
    batch.count++
    const at = count++ * 20
    const points = item.vertices
    // 同一凸多边形的三角扇可能跨批，重放时每一段都要匹配自己的纹理槽。
    const part = (vertex - 4) / 8
    const previous = part ? item.extraSlots?.[part - 1] : item.slot
    if (previous !== slot) {
      if (part) {
        item.extraSlots ??= []
        item.extraSlots[part - 1] = slot
      }
      else {
        item.slot = slot
      }
    }
    else if (!item.dirty) {
      return
    }
    if (at + 20 > data.length) {
      const next = new Float32Array(Math.max(320, data.length * 2))
      next.set(data)
      data = next
    }
    first = Math.min(first, at)
    end = at + 20
    for (let i = 0; i < 4; i++) {
      const src = i === 0 ? 0 : Math.min(vertex + (i - 1) * 4, last)
      const dest = at + i * 5
      data[dest] = points[src]!
      data[dest + 1] = points[src + 1]!
      data[dest + 2] = points[src + 2]!
      data[dest + 3] = points[src + 3]!
      data[dest + 4] = slot * 2 + item.alpha
    }
  }

  return {
    program,
    dispose,
    begin() {
      frame++
      count = end = batchCount = 0
      first = Infinity
    },
    push(item: SceneQuad, surface: Surface) {
      const last = item.vertices.length - 4
      item.dirty ||= item.start !== count || item.frame !== frame - 1
      item.frame = frame
      item.start = count
      for (let i = 4; i < last; i += 8) {
        append(item, surface.texture!, i, last)
      }
      item.dirty = false
    },
    submit(width: number, height: number, offscreen: boolean) {
      batches.length = batchCount
      gl.useProgram(program)
      gl.uniform2f(scale, 2 / width, (offscreen ? 2 : -2) / height)
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo)
      gl.enableVertexAttribArray(0)
      gl.enableVertexAttribArray(1)
      gl.enable(gl.BLEND)
      gl.clear(gl.COLOR_BUFFER_BIT)
      if (data.length > allocated) {
        gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW)
        allocated = data.length
        first = 0
        end = count * 20
      }
      const bytes = Math.max(0, end - first) * 4
      if (bytes) {
        gl.bufferSubData(gl.ARRAY_BUFFER, first * 4, data.subarray(first, end))
      }
      for (const batch of batches) {
        blend(gl, batch.blend)
        // uniform 的初值为 0，槽数不变时不重复提交；闲置槽指回 0，避免读到滤镜附件。
        const used = batch.pages.length
        for (let i = assigned; i < used; i++) {
          gl.uniform1i(samplers[i]!, i)
        }
        for (let i = used; i < assigned; i++) {
          gl.uniform1i(samplers[i]!, 0)
        }
        assigned = used
        for (let i = 0; i < used; i++) {
          gl.activeTexture(gl.TEXTURE0 + i)
          gl.bindTexture(gl.TEXTURE_2D, batch.pages[i]!)
        }
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 20, batch.first * 80)
        gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 20, batch.first * 80 + 8)
        gl.drawElements(gl.TRIANGLES, batch.count * 6, gl.UNSIGNED_SHORT, 0)
      }
      return bytes
    },
    get draws() { return batchCount },
    get quads() { return count },
    get bufferBytes() { return allocated * 4 + capacity * 12 },
  }
}
