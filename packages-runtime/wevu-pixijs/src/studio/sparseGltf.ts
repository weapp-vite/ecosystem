import type { GltfSource, SparseReader } from '../3d/gltf'
import { check, gltfSource, integer, openGltf } from '../3d/gltf'

const readSparse: SparseReader = (accessor, type, kind, views, dense) => {
  const sparse = accessor.sparse
  check(sparse && integer(sparse.count) && sparse.count > 0 && sparse.count <= accessor.count, 'sparse count')
  const { count, indices, values } = sparse
  for (const part of [indices, values]) {
    const view = part && views?.[part.bufferView]
    check(view && view.byteStride === undefined && view.target === undefined
      && (view.byteOffset === undefined || integer(view.byteOffset)), 'sparse bufferView')
  }
  check(accessor.bufferView !== undefined || accessor.byteOffset === undefined, 'sparse base offset')
  // 三个视图共用加载器的解压、范围、分量类型及归一化逻辑。替换值不继承基底的步长或偏移。
  const index = dense({
    count,
    type: 'SCALAR',
    componentType: indices.componentType,
    bufferView: indices.bufferView,
    byteOffset: indices.byteOffset,
  }, 'SCALAR')
  const patch = dense({
    count,
    type: accessor.type,
    componentType: accessor.componentType,
    normalized: accessor.normalized,
    bufferView: values.bufferView,
    byteOffset: values.byteOffset,
  }, type, kind)
  let last = -1
  for (let i = 0; i < count; i++) {
    const id = index.read(i)
    check(id > last && id < accessor.count, 'sparse index')
    last = id
  }
  const base = accessor.bufferView === undefined ? undefined : dense(accessor, type, kind)

  // 顺序读取形变和关键帧时只前进一次；索引网格跳读时二分定位，不展开整张稀疏表。
  let row = -1
  let slot = 0
  let next = index.read(0)
  return {
    count: accessor.count,
    read(i, component) {
      if (i < row || i > next) {
        let lo = i < row ? 0 : slot + 1
        let hi = i < row ? slot : count
        if (i !== row + 1) {
          while (lo < hi) {
            const mid = Math.floor((lo + hi) / 2)
            if (index.read(mid) < i) {
              lo = mid + 1
            }
            else {
              hi = mid
            }
          }
        }
        slot = lo
        next = slot < count ? index.read(slot) : Infinity
      }
      row = i
      return i === next ? patch.read(slot, component) : base?.read(i, component) ?? 0
    },
  }
}

/**
 * 为 glTF 2.0 对象、JSON 文本或 GLB 开启稀疏访问器。将返回值作为原加载器的 source，
 * 外部缓冲解析器、压缩解码器仍传给加载器。按需读取，不改写输入或分配稠密副本。
 */
export function withSparseGltf(source: unknown): object {
  return {
    [gltfSource]: (options, extensions, decode) => openGltf(source, options, extensions, decode, readSparse),
  } satisfies GltfSource
}
