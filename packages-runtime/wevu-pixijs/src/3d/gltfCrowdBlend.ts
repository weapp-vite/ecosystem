import type { Batch } from './gltfCrowd'
import type { SkinAttributes } from './gltfGpu'
import type { Material3D, TransparentDraw } from './material'
import { createDepthOrder } from './renderer'

export type ReorderOffsets = (gl: WebGLRenderingContext, buffer: WebGLBuffer, order: readonly TransparentDraw[] | undefined, start: number, n: number, base: number) => number

export type CrowdBlend = NonNullable<Material3D['instances']> & {
  offsets: (sorted: Float32Array) => ReorderOffsets
}

/** 传入 loadGltfCrowd 的 blend 选项，按蒙皮后的图元重心从远到近排列实例。 */
export function crowdBlend(batch: Batch, vertices: Float32Array, { data, stride }: SkinAttributes): CrowdBlend {
  // 先把展开后的顶点按关节累加为齐次重心。每帧只需投影调色板，无需重新蒙皮全部顶点。
  const centers = new Float64Array(batch.width * 4)
  const count = vertices.length / 6
  for (let i = 0; i < count; i++) {
    const offset = i * stride
    for (let k = 0; k < stride - 4; k++) {
      const w = data[offset + 4 + k]! / count
      if (w) {
        const pair = data[offset + (k & 3)]!
        const p = (k < 4 ? pair & 255 : pair >> 8) * 4
        for (let d = 0; d < 3; d++) {
          centers[p + d] = centers[p + d]! + vertices[i * 6 + d]! * w
        }
        centers[p + 3] = centers[p + 3]! + w
      }
    }
  }
  const row = new Float64Array(4)
  function depths(model: Float32Array, axis: Float64Array, append: (depth: number) => void) {
    batch.draws = 0
    for (let i = 0; i < 4; i++) {
      row[i] = model[i * 4]! * axis[0]! + model[i * 4 + 1]! * axis[1]! + model[i * 4 + 2]! * axis[2]!
    }
    const matrices = batch.data.matrices
    let p = 0
    for (let slot = 0; slot < batch.size; slot++) {
      let depth = row[3]!
      for (let i = 0; i < centers.length; i++, p += 4) {
        depth += centers[i]! * (row[0]! * matrices[p]! + row[1]! * matrices[p + 1]! + row[2]! * matrices[p + 2]!)
      }
      append(depth)
    }
  }
  // 只重排实例基址，不改写共享的骨骼页。跨页或跨材质时截断当前批次。
  const offsets: CrowdBlend['offsets'] = (sorted) => {
    const ranges: Float32Array[] = []
    return (gl, buffer, order, start, n, base) => {
      for (let j = 0; j < n; j++) {
        const local = (order ? order[start + j]!.slot : start + j) - base
        if (local < 0 || local >= sorted.length) {
          n = j
          break
        }
        sorted[j] = local * batch.width
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, ranges[n] ??= sorted.subarray(0, n))
      return n
    }
  }
  return { createDepthOrder, depths, offsets }
}
