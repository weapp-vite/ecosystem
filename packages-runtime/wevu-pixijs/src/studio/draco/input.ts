import type { GltfInput } from '../../3d/gltf'
import type { DecodedGeometry } from './decode'
import type { DracoDecoderModule } from './module'
import { check, integer } from '../../3d/gltf'
import { checkCounts } from '../assets/mesh'
import { decodeGeometry } from './decode'

export const draco = 'KHR_draco_mesh_compression'

type Primitive = GltfInput['doc']['meshes'][number]['primitives'][number]

interface Compression {
  bufferView: number
  attributes: Record<string, number>
}

function attributeLayout(name: string, a: GltfInput['doc']['accessors'][number], vertices: number) {
  const { type, componentType, normalized, count } = a
  const joint = name.startsWith('JOINTS_')
  const color = name === 'COLOR_0'
  const uv = name === 'TEXCOORD_0'
  const xyz = name === 'POSITION' || name === 'NORMAL' || (color && type === 'VEC3')
  const size = uv ? 2 : xyz ? 3 : 4
  check(type === `VEC${size}`, 'Draco accessor')
  check(count === vertices, 'Draco attribute count')
  const small = componentType === 5121 || componentType === 5123
  const unorm = uv || color || name.startsWith('WEIGHTS_')
  check(joint ? small && !normalized : (componentType === 5126 && !normalized) || (unorm && small && normalized), 'Draco component type')
  return { name, size, componentType, normalized }
}

/** 静态网格只需位置、法线和 UV；场景还需保留颜色、关节和权重。 */
export function decodePrimitive(input: GltfInput, part: Primitive, decoder: DracoDecoderModule, scene: boolean) {
  const { doc } = input
  const ext = part.extensions?.[draco] as Compression
  check((part.mode ?? 4) === 4, 'triangle primitive')
  check(ext && integer(ext.bufferView) && doc.bufferViews?.[ext.bufferView]?.byteStride === undefined, 'Draco bufferView')
  const ids = ext.attributes
  check(ids && typeof ids === 'object' && !Array.isArray(ids) && Object.keys(ids).length, 'Draco attributes')
  function metadata(index: number) {
    const a = doc.accessors?.[index]
    check(integer(index) && a && integer(a.count) && a.count > 0 && (a.normalized === undefined || typeof a.normalized === 'boolean'), 'Draco accessor')
    return a
  }
  const position = metadata(part.attributes.POSITION)
  const vertices = position.count
  check(position.type === 'VEC3' && position.componentType === 5126 && !position.normalized, 'Draco position component type')
  const index = part.indices === undefined ? undefined : metadata(part.indices)
  if (index) {
    check(index.type === 'SCALAR' && index.sparse === undefined, 'Draco accessor')
    check(!index.normalized && [5121, 5123, 5125].includes(index.componentType), 'Draco index type')
    checkCounts(vertices, index.count)
  }
  const fields = []
  for (const [name, id] of Object.entries(ids)) {
    const key = part.attributes[name]
    check(integer(id) && id <= 0x7FFFFFFF && integer(key), 'Draco attribute ID')
    // 由 Draco 解码的属性和拓扑不能叠加稀疏补丁；其余属性仍由普通访问器处理。
    check(doc.accessors?.[key]?.sparse === undefined, 'Draco accessor')
    const basic = name === 'POSITION' || name === 'NORMAL' || name === 'TEXCOORD_0'
    if (!basic && (!scene || !/^(?:COLOR_0|TANGENT|(?:JOINTS|WEIGHTS)_[01])$/.test(name))) {
      continue
    }
    fields.push(attributeLayout(name, metadata(key), vertices))
  }
  const view = input.bufferView(ext.bufferView)
  const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength)
  return decodeGeometry(bytes, decoder, ids, {
    vertices,
    indices: index?.count,
    indexLimit: index?.componentType === 5121 ? 255 : index?.componentType === 5123 ? 65535 : vertices,
    fields,
  })
}

/** 按原 accessor 编号分派，首次读取图元时一次取出所有通道，释放 Wasm 对象后再供各加载器复用。 */
export function attachDraco(input: GltfInput, decoder: DracoDecoderModule): GltfInput {
  const { doc } = input
  const sources = new Map<number, { name?: string, decode: () => DecodedGeometry, ext: Compression }>()
  let output = doc
  for (const [i, mesh] of doc.meshes?.entries() ?? []) {
    for (const [j, part] of mesh.primitives.entries()) {
      const ext = part.extensions?.[draco] as Compression | undefined
      if (ext === undefined) {
        continue
      }
      let result: DecodedGeometry | undefined
      const decode = () => result ??= decodePrimitive(input, part, decoder, true)
      let indices = part.indices
      if (indices === undefined) {
        // 未声明索引 accessor 时也要沿用 Draco 面序，只在补索引时复制文档路径。
        if (output === doc) {
          output = { ...doc, meshes: doc.meshes.slice(), accessors: doc.accessors.slice() }
        }
        if (output.meshes[i] === mesh) {
          output.meshes[i] = { ...mesh, primitives: mesh.primitives.slice() }
        }
        indices = output.accessors.length
        output.accessors.push({
          type: 'SCALAR',
          componentType: 5125,
          get count() {
            return decode().indices.length
          },
        })
        output.meshes[i].primitives[j] = { ...part, indices }
      }
      // 同一 accessor 不能被后一个图元悄悄改为另一条压缩流或另一个通道。
      const register = (index: number, name?: string) => {
        const prior = sources.get(index)
        if (prior) {
          check(prior.ext.bufferView === ext.bufferView && prior.name === name && (!name || prior.ext.attributes[name] === ext.attributes[name]), 'Draco accessor conflict')
        }
        else {
          sources.set(index, { name, decode, ext })
        }
      }
      register(indices)
      for (const name of Object.keys(ext?.attributes ?? {})) {
        register(part.attributes[name], name)
      }
    }
  }
  return {
    ...input,
    doc: output,
    accessor(index, type, kind) {
      const source = sources.get(index)
      if (!source) {
        return input.accessor(index, type, kind)
      }
      const { name, decode } = source
      const { indices, values } = decode()
      const data = name === undefined ? indices : values[name]
      const a = output.accessors[index]
      check(data && a.type === (type === 'COLOR' ? 'VEC3' : type), 'Draco accessor')
      check(kind === 'joint' ? name?.startsWith('JOINTS_') : kind === 'float' ? a.componentType === 5126 : !name?.startsWith('JOINTS_'), 'Draco component type')
      const size = data.length / a.count
      return { count: a.count, read: (i, component = 0) => data[i * size + component] }
    },
  }
}
