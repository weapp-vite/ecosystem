import type { PbrGeometry, PbrMesh, PbrMorphTarget } from '../light'
import type { VertexStreams } from './resources'
import { invalidPbr } from './geometry'

interface MorphStreams {
  targets: readonly PbrMorphTarget[]
  buffers: (WebGLBuffer | undefined)[]
}

function destroy(gl: WebGLRenderingContext, buffers: MorphStreams['buffers']) {
  for (const buffer of buffers) {
    if (buffer) {
      gl.deleteBuffer(buffer)
    }
  }
}

/** 几何只持有一份目标流，节点实例共享静态增量；权重始终取自当前实例。 */
export function createMorphStreams(gl: WebGLRenderingContext, resources: VertexStreams, offset: number, limit: number) {
  const cache = new Map<PbrGeometry, MorphStreams>()
  let bound: MorphStreams | null | undefined = null

  function release(geometry: PbrGeometry) {
    const entry = cache.get(geometry)
    if (entry) {
      destroy(gl, entry.buffers)
      cache.delete(geometry)
    }
  }

  function upload(geometry: PbrGeometry, targets: readonly PbrMorphTarget[]) {
    const buffers: MorphStreams['buffers'] = []
    function add(data?: Float32Array) {
      if (data !== undefined && (!(data instanceof Float32Array) || data.length !== geometry.positions.length || !data.every(Number.isFinite))) {
        invalidPbr('Invalid PBR morph attribute')
      }
      buffers.push(data && resources.upload(data, gl.ARRAY_BUFFER))
    }
    try {
      for (const { positions, normals } of targets) {
        if (!positions && !normals) {
          invalidPbr('Empty PBR morph target')
        }
        add(positions)
        add(normals)
      }
    }
    catch (error) {
      destroy(gl, buffers)
      throw error
    }
    release(geometry)
    const entry = { targets, buffers }
    cache.set(geometry, entry)
    return entry
  }

  return {
    bind({ geometry, morph }: PbrMesh) {
      let entry: MorphStreams | undefined
      if (morph) {
        const { targets, weights } = morph
        if (!limit) {
          invalidPbr('Insufficient vertex attributes for PBR morph targets')
        }
        if (!targets.length || targets.length > limit || weights.length !== targets.length) {
          invalidPbr(`Expected 1 to ${limit} PBR morph targets and matching weights`)
        }
        for (let i = 0; i < weights.length; i++) {
          if (!Number.isFinite(Math.fround(weights[i]!))) {
            invalidPbr('Invalid PBR morph weight')
          }
        }
        entry = cache.get(geometry)
        if (entry?.targets !== targets) {
          entry = upload(geometry, targets)
        }
      }
      // 空槽的常量属性也属于上下文；清零后静态网格不必再上传全零权重。
      if (bound !== entry) {
        for (let i = 0; i < limit * 2; i++) {
          const buffer = entry?.buffers[i]
          resources.attribute(offset + i, 3, buffer)
          if (!buffer) {
            gl.vertexAttrib4f(offset + i, 0, 0, 0, 0)
          }
        }
        bound = entry
      }
    },
    reset() {
      bound = null
    },
    release,
    dispose() {
      for (const geometry of cache.keys()) {
        release(geometry)
      }
    },
  }
}

// 透明排序与 LOD 共用当前姿态的包围盒。与 GPU 共享顺序，不生成形变后的顶点数组。
export function posedCenter({ geometry: { positions }, skin, morph }: PbrMesh, midpoint: { x: number, y: number, z: number, dx?: number, dy?: number, dz?: number }) {
  let x0 = Infinity
  let y0 = Infinity
  let z0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  let z1 = -Infinity
  for (let p = 0, base = 0; p < positions.length; p += 3, base += 4) {
    let x = positions[p]!
    let y = positions[p + 1]!
    let z = positions[p + 2]!
    if (morph) {
      for (let i = 0; i < morph.targets.length; i++) {
        const delta = morph.targets[i]!.positions
        const weight = morph.weights[i]!
        if (delta && weight) {
          x += delta[p]! * weight
          y += delta[p + 1]! * weight
          z += delta[p + 2]! * weight
        }
      }
    }
    if (skin) {
      const { joints, weights, joints1, weights1, matrices: m } = skin
      const count = joints1 && weights1 ? 8 : 4
      let sum = 0
      let a = 0
      let b = 0
      let c = 0
      for (let k = 0; k < count; k++) {
        const i = base + (k & 3)
        const w = (k < 4 ? weights : weights1!)[i]!
        if (!w) {
          continue
        }
        const j = (k < 4 ? joints : joints1!)[i]! * 16
        a += w * (m[j]! * x + m[j + 4]! * y + m[j + 8]! * z + m[j + 12]!)
        b += w * (m[j + 1]! * x + m[j + 5]! * y + m[j + 9]! * z + m[j + 13]!)
        c += w * (m[j + 2]! * x + m[j + 6]! * y + m[j + 10]! * z + m[j + 14]!)
        sum += w
      }
      x = a / sum
      y = b / sum
      z = c / sum
    }
    x0 = Math.min(x0, x)
    x1 = Math.max(x1, x)
    y0 = Math.min(y0, y)
    y1 = Math.max(y1, y)
    z0 = Math.min(z0, z)
    z1 = Math.max(z1, z)
  }
  midpoint.x = (x0 + x1) / 2
  midpoint.y = (y0 + y1) / 2
  midpoint.z = (z0 + z1) / 2
  midpoint.dx = (x1 - x0) / 2
  midpoint.dy = (y1 - y0) / 2
  midpoint.dz = (z1 - z0) / 2
  return midpoint
}
