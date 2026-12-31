import { createBoxGeometry } from '@wevu/pixijs/3d'

/** 用一组共享的索引、关节和关键帧构造原创巡航机器人。 */
export function robotModel() {
  const position: number[] = []
  const color: number[] = []
  const joints: number[] = []
  const weights: number[] = []
  const cube = createBoxGeometry()
  function box(bone: number, rgb: number, x: number, y: number, z: number, w: number, h: number, d: number) {
    for (let i = 0; i < cube.length; i += 6) {
      position.push(x + cube[i]! * w, y + cube[i + 1]! * h, z + cube[i + 2]! * d)
      color.push((rgb >> 16) / 255, ((rgb >> 8) & 255) / 255, (rgb & 255) / 255)
      joints.push(bone, 0, 0, 0)
      weights.push(255, 0, 0, 0)
    }
  }
  const mint = 0x47E1D0
  const gold = 0xFFAC32
  const ink = 0x182845
  box(0, mint, 0, -0.32, 0, 1.28, 1.28, 0.82)
  box(0, ink, 0, -0.24, 0.43, 0.82, 0.5, 0.1)
  box(0, gold, 0, -0.24, 0.5, 0.52, 0.16, 0.08)
  box(1, 0xECF8FF, 0, 1, 0, 1.96, 1.18, 1.16)
  box(1, ink, 0, 1, 0.58, 1.68, 0.88, 0.12)
  box(1, mint, 0, 1.8, 0, 0.09, 0.44, 0.09)
  box(1, gold, 0, 2.04, 0, 0.25, 0.25, 0.25)
  for (const side of [-1, 1]) {
    const arm = side < 0 ? 2 : 3
    box(1, mint, side * 0.39, 1.04, 0.68, 0.18, 0.36, 0.09)
    box(1, gold, side * 1.05, 1, 0, 0.18, 0.56, 0.6)
    box(arm, ink, side * 0.91, -0.4, 0, 0.26, 1.04, 0.32)
    box(arm, gold, side * 0.91, -0.94, 0, 0.48, 0.5, 0.54)
    box(0, ink, side * 0.39, -1.2, 0, 0.28, 0.6, 0.34)
    box(0, 0xECF8FF, side * 0.39, -1.56, 0.09, 0.55, 0.4, 0.81)
  }
  const pivots = [[0, 0, 0], [0, 0.4, 0], [-0.91, 0.06, 0], [0.91, 0.06, 0]]
  const inverse = pivots.flatMap(([x, y]) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -x!, -y!, 0, 1])
  const chunks: (Uint8Array | Float32Array)[] = []
  const accessors: { bufferView: number, type: string, componentType: number, normalized: boolean, count: number }[] = []
  function add(type: string, data: number[], byte = false, normalized = false) {
    const id = chunks.length
    chunks.push(byte ? new Uint8Array(data) : new Float32Array(data))
    const size = type === 'MAT4' ? 16 : type === 'SCALAR' ? 1 : Number(type[3])
    accessors.push({ bufferView: id, type, componentType: byte ? 5121 : 5126, normalized, count: data.length / size })
    return id
  }
  const attributes = { POSITION: add('VEC3', position), COLOR_0: add('VEC3', color), JOINTS_0: add('VEC4', joints, true), WEIGHTS_0: add('VEC4', weights, true, true) }
  const inverseBindMatrices = add('MAT4', inverse)
  const input = add('SCALAR', [0, 0.5, 1, 1.5, 2])
  function rotation(angles: number[]) {
    return add('VEC4', angles.flatMap(angle => [0, 0, Math.sin(angle / 2), Math.cos(angle / 2)]))
  }
  const animations = [
    {
      name: '挥手',
      samplers: [{ input, output: rotation([0.32, 2.35, 1.8, 2.35, 0.32]) }, { input, output: rotation([0, 0.12, -0.08, 0.12, 0]) }],
      channels: [{ sampler: 0, target: { node: 3, path: 'rotation' } }, { sampler: 1, target: { node: 1, path: 'rotation' } }],
    },
    {
      name: '巡航',
      samplers: [{ input, output: add('VEC3', [0, 0, 0, 0.2, 0.28, 0, 0, 0, 0, -0.2, -0.28, 0, 0, 0, 0]) }, { input, output: rotation([0, -0.22, 0, 0.22, 0]) }],
      channels: [{ sampler: 0, target: { node: 0, path: 'translation' } }, { sampler: 1, target: { node: 0, path: 'rotation' } }],
    },
  ]
  const bytes = new Uint8Array(chunks.reduce((n, chunk) => n + chunk.byteLength, 0))
  let offset = 0
  const bufferViews = chunks.map((chunk) => {
    const byteOffset = offset
    bytes.set(new Uint8Array(chunk.buffer), offset)
    offset += chunk.byteLength
    return { buffer: 0, byteOffset, byteLength: chunk.byteLength }
  })
  const source = {
    asset: { version: '2.0' },
    scenes: [{ nodes: [0, 4] }],
    nodes: [{ children: [1, 2, 3] }, ...pivots.slice(1).map(translation => ({ translation })), { mesh: 0, skin: 0 }],
    skins: [{ joints: [0, 1, 2, 3], inverseBindMatrices }],
    buffers: [{ uri: 'robot.bin', byteLength: bytes.byteLength }],
    meshes: [{ primitives: [{ attributes }] }],
    animations,
    accessors,
    bufferViews,
  }
  return { source, resolveBuffer: () => bytes.buffer }
}
