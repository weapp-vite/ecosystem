import type { GltfMeshOptions } from '../3d/gltf'
import type { StudioMesh } from './assets/mesh'
import type { DracoDecoderModule } from './draco/module'
import { check, integer, openGltf } from '../3d/gltf'
import { readIndexedPrimitive, readStudioAttribute } from './assets/mesh'
import { decodePrimitive, draco } from './draco/input'

export { decodeDracoMesh } from './draco/decode'
export { type DracoEncodeOptions, encodeDracoMesh } from './draco/encode'
export type { DracoDecoderModule, DracoEncoderModule } from './draco/module'

/** 读取 glTF 2.0 / GLB 的单个三角图元。未压缩的图元和属性仍使用普通 accessor。 */
export function readDracoGltfMesh(source: unknown, decoder: DracoDecoderModule, options: Pick<GltfMeshOptions, 'mesh' | 'primitive' | 'resolveBuffer'> = {}): StudioMesh {
  const input = openGltf(source, options, [draco, 'KHR_texture_basisu'])
  const { doc, accessor } = input
  const { mesh = 0, primitive = 0 } = options
  const part = doc.meshes?.[mesh]?.primitives?.[primitive]
  check(integer(mesh) && integer(primitive) && part && (part.mode ?? 4) === 4, 'triangle primitive')
  if (part.extensions?.[draco] === undefined) {
    return readIndexedPrimitive(input, options)
  }
  const { values, indices } = decodePrimitive(input, part, decoder, false)
  const { POSITION, NORMAL, TEXCOORD_0 } = part.attributes
  const vertices = doc.accessors[POSITION].count
  return {
    positions: values.POSITION ?? readStudioAttribute(accessor(POSITION, 'VEC3'), vertices, 3),
    normals: values.NORMAL ?? (NORMAL === undefined ? undefined : readStudioAttribute(accessor(NORMAL, 'VEC3'), vertices, 3)),
    uvs: values.TEXCOORD_0 ?? (TEXCOORD_0 === undefined ? undefined : readStudioAttribute(accessor(TEXCOORD_0, 'VEC2'), vertices, 2)),
    indices,
  }
}
