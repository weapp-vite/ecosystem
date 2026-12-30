import type { Skin } from './deform/bind'
import type { Json } from './json'
import type { Bone, Update } from './rig'
import type { Key, Track } from './timeline'
import { matrixAt } from './constraints/world'
import { compose, displayBinding, numbers, skin } from './deform/bind'
import { integer } from './json'
import { easing, locate } from './timeline'

/** 网格位置在骨架的 Canvas 坐标系中，UV 相对裁边前的原图；采样时原地更新。 */
export interface RigMesh {
  positions: Float32Array
  uvs: Float32Array
  triangles: Uint16Array | Uint32Array
  update: Update
}

function topology(item: Json) {
  const uv = numbers(item.uvs)
  const indices = numbers(item.triangles)
  const count = uv.length / 2
  if (count < 3 || !Number.isInteger(count) || !indices.length || indices.length % 3) {
    throw new RangeError('Invalid mesh UV or triangle count')
  }
  if (uv.some(value => value < 0 || value > 1)) {
    throw new RangeError('Mesh UV outside the image rectangle')
  }
  let max = 0
  for (let i = 0; i < indices.length; i += 3) {
    const a = integer(indices[i])
    const b = integer(indices[i + 1])
    const c = integer(indices[i + 2])
    max = Math.max(max, a, b, c)
    if (max >= count || a === b || a === c || b === c) {
      throw new RangeError('Invalid mesh triangle index')
    }
  }
  return {
    uvs: new Float32Array(uv),
    triangles: max > 0xFFFF ? new Uint32Array(indices) : new Uint16Array(indices),
  }
}

interface Delta {
  offset: number
  values: Float32Array
}

function add(out: Float32Array, { offset, values }: Delta, weight: number) {
  for (let i = 0; i < values.length; i++) {
    out[offset + i] = out[offset + i]! + weight * values[i]!
  }
}

// offset 按标量而非顶点计数，首尾均可能只包含一个分量。仅保存导出片段，
// 不把每一帧都展开为全网格，任意跳转时只需混合命中的两帧。
export function deformation(setup: Float32Array, track: Track, modern: boolean, duration?: number) {
  if (!track.length) {
    return () => setup
  }
  const dragon = duration !== undefined
  let first = setup.length
  let limit = 0
  let out: Float32Array
  function compile(keys: Key[], length?: number) {
    const frames = keys.map(({ frame, time }, i) => {
      const offset = frame.offset === undefined ? 0 : integer(frame.offset)
      const raw = dragon && frame.vertices === undefined ? frame.value : frame.vertices
      const data = raw === undefined ? [] : numbers(raw)
      if (offset + data.length > setup.length) {
        throw new RangeError('Mesh deformation outside vertex range')
      }
      if (data.length) {
        first = Math.min(first, offset)
        limit = Math.max(limit, offset + data.length)
      }
      const values = new Float32Array(data)
      if (!dragon) {
        for (let j = 1 - (offset % 2); j < values.length; j += 2) {
          values[j] = -values[j]!
        }
      }
      const end = keys[i + 1]?.time ?? length ?? time
      const tween = keys.length > 1 && end > time ? easing(frame, modern, time, end, dragon) : undefined
      return { offset, values, time, end, tween }
    })
    return (time: number, last: boolean, weight: number) => {
      const i = locate(keys, time)
      const frame = frames[i]
      if (!frame) {
        return
      }
      const next = frames[i + 1] ?? (last ? undefined : frames[0])
      if (next && frame.tween && time > frame.time) {
        const mix = frame.tween((time - frame.time) / (frame.end - frame.time))
        add(out, frame, weight * (1 - mix))
        add(out, next, weight * mix)
      }
      else {
        add(out, frame, weight)
      }
    }
  }
  const samples = track.layers?.map((layer) => {
    const sample = compile(layer.keys, layer.duration)
    return () => layer.weight && sample(layer.time, layer.last, layer.weight)
  })
  const sample = samples ? undefined : compile(track, duration)
  if (!limit) {
    return () => setup
  }
  out = new Float32Array(setup)
  const baseline = setup.subarray(first, limit)
  return (time: number, last: boolean) => {
    out.set(baseline, first)
    if (samples) {
      for (const apply of samples) {
        apply()
      }
    }
    else {
      sample!(time, last, 1)
    }
    return out
  }
}

function rigid(out: Float32Array, bone: Bone, source: number[], track: Key[], modern: boolean, dragon?: Json, duration?: number): Update {
  if (source.length !== out.length) {
    throw new RangeError('Invalid mesh vertex count')
  }
  const vertices = new Float32Array(source)
  if (!dragon) {
    for (let i = 1; i < vertices.length; i += 2) {
      vertices[i] = -vertices[i]!
    }
  }
  const bind = dragon?.transform === undefined ? undefined : displayBinding(dragon, bone)
  const sample = deformation(vertices, track, modern, duration)
  return (time, last) => {
    const points = sample(time, last)
    if (bind) {
      compose(bind)
    }
    const joint = bind ?? bone
    for (let i = 0; i < out.length; i += 2) {
      const px = points[i]!
      const py = points[i + 1]!
      const { a, b, c, d, x, y } = matrixAt(joint, px, py)
      out[i] = a * px + c * py + x
      out[i + 1] = b * px + d * py + y
    }
  }
}

function weighted(out: Float32Array, data: Skin, track: Key[], modern: boolean, duration?: number): Update {
  const { vertices, perVertex, bindings, joints, ends, weights } = data
  const sample = deformation(vertices, track, modern, duration)
  return (time, last) => {
    const points = sample(time, last)
    for (let k = 0; k < bindings.length; k++) {
      compose(bindings[k]!)
    }
    let j = 0
    for (let v = 0; v < ends.length; v++) {
      let x = 0
      let y = 0
      const end = ends[v]!
      for (; j < end; j++) {
        const i = (perVertex ? v : j) * 2
        const px = points[i]!
        const py = points[i + 1]!
        const world = matrixAt(joints[j]!, px, py)
        const w = weights[j]!
        x += (world.a * px + world.c * py + world.x) * w
        y += (world.b * px + world.d * py + world.y) * w
      }
      out[v * 2] = x
      out[v * 2 + 1] = y
    }
  }
}

/** Spine 网格和裁剪多边形共用的顶点采样器。count 为顶点数，非坐标分量数。 */
export function spineVertices(item: Json, count: number, bone: Bone, bones: readonly Bone[], track: Key[], modern: boolean): Pick<RigMesh, 'positions' | 'update'> {
  const vertices = numbers(item.vertices)
  const length = integer(count, 1) * 2
  if (length > vertices.length) {
    throw new RangeError('Invalid Spine vertex count')
  }
  const positions = new Float32Array(length)
  const update = vertices.length > length
    ? weighted(positions, skin(count, bones, vertices), track, modern)
    : rigid(positions, bone, vertices, track, modern)
  return { positions, update }
}

/** 读取 Spine 网格，局部坐标和逐权重形变转为 Y 向下，纹理坐标不翻转。 */
export function spineMesh(item: Json, bone: Bone, bones: readonly Bone[], track: Key[], modern: boolean): RigMesh {
  const mesh = topology(item)
  const vertices = spineVertices(item, mesh.uvs.length / 2, bone, bones, track, modern)
  return { ...mesh, ...vertices }
}

/** 读取 DragonBones 网格，末段仅在还有下一轮播放时补间回第一帧。 */
export function dragonMesh(item: Json, bone: Bone, bones: readonly Bone[], track: Key[], duration: number): RigMesh {
  const mesh = topology(item)
  const positions = new Float32Array(mesh.uvs.length)
  const update = item.weights === undefined
    ? rigid(positions, bone, numbers(item.vertices), track, false, item, duration)
    : weighted(positions, skin(positions.length / 2, bones, numbers(item.weights), item), track, false, duration)
  return { ...mesh, positions, update }
}
