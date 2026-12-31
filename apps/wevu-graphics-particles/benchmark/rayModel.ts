type Point = [number, number, number]
interface Joint { translation: Point, children: number[] }

/** 原创星鳐。网格细分与关节档位无关，四条关节链分别驱动躯干、左右胸鳍和尾巴。 */
export function rayModel(count: number) {
  if (count !== 32 && count !== 64 && count !== 128) {
    throw new RangeError('Invalid skeleton size')
  }
  const chain = count / 4
  const bones: Joint[] = []
  const pivots: Point[] = []
  const inverse: number[] = []
  for (let j = 0; j < count; j++) {
    const section = Math.floor(j / chain)
    const t = (j % chain) / (chain - 1)
    const parent = j % chain ? j - 1 : section === 3 ? chain - 1 : Math.floor(chain / 3)
    const x = section === 1 ? -2.08 * t : section === 2 ? 2.08 * t : 0
    const y = section === 0 ? 1.28 - 1.8 * t : section === 3 ? -0.52 - 1.51 * t : 0.58 - 0.45 * t
    const origin = pivots[parent] ?? [0, 0, 0]
    if (j) {
      bones[parent]!.children.push(j)
    }
    bones.push({ children: [], translation: [x - origin[0], y - origin[1], 0] })
    pivots.push([x, y, 0])
    inverse.push(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -x, -y, 0, 1)
  }
  const chunks: (Uint8Array | Uint16Array | Float32Array)[] = []
  const accessors: { type: string, bufferView: number, count: number, componentType: number }[] = []
  function add(type: string, size: number, data: Uint8Array | Uint16Array | Float32Array) {
    const id = chunks.length
    chunks.push(data)
    accessors.push({ type, bufferView: id, count: data.length / size, componentType: data instanceof Uint8Array ? 5121 : data instanceof Uint16Array ? 5123 : 5126 })
    return id
  }
  const surfaces = Array.from({ length: 3 }, () => ({ positions: [] as number[], colors: [] as number[], slots: [] as number[], weights: [] as number[], indices: [] as number[] }))
  // 在连续曲面上分配四个邻近关节的平滑权重。端点不重复索引。
  function grid(material: number, section: number, rows: number, cols: number, point: (u: number, v: number) => [number, number, number, number, number]) {
    const mesh = surfaces[material]!
    for (let i = 0; i <= rows; i++) {
      for (let k = 0; k <= cols; k++) {
        const [x, y, z, tint, axis] = point(i / rows, k / cols)
        const id = mesh.positions.length / 3
        mesh.positions.push(x, y, z)
        mesh.colors.push((tint >> 16) / 255, ((tint >> 8) & 255) / 255, (tint & 255) / 255)
        // 同一横截面的关节与权重相同，不逐顶点重复求指数。
        if (!k) {
          const q = axis * (chain - 1)
          const first = Math.max(0, Math.min(chain - 4, Math.floor(q) - 1))
          let total = 0
          for (let n = first; n < first + 4; n++) {
            const weight = Math.exp(-0.85 * (q - n) ** 2)
            mesh.slots.push(section * chain + n)
            mesh.weights.push(weight)
            total += weight
          }
          for (let n = id * 4; n < id * 4 + 4; n++) {
            mesh.weights[n] = mesh.weights[n]! / total
          }
        }
        else {
          const base = (id - k) * 4
          for (let n = base; n < base + 4; n++) {
            mesh.slots.push(mesh.slots[n]!)
            mesh.weights.push(mesh.weights[n]!)
          }
        }
        if (i && k) {
          const p = id - cols - 1
          // 收尖的鳍缘和眼球极点只发射扇形有效三角形。
          const pole = material === 2 && section === 0
          if (i !== rows || (!pole && material !== 1)) {
            mesh.indices.push(p - 1, id - 1, id)
          }
          if (!pole || i !== 1) {
            mesh.indices.push(p - 1, id, p)
          }
        }
      }
    }
  }
  const tau = Math.PI * 2
  grid(0, 0, 40, 24, (u, v) => {
    const r = 0.06 + 0.5 * Math.sin(Math.PI * u) ** 0.65
    return [r * Math.cos(tau * v), 1.28 - 1.8 * u, r * 0.68 * Math.sin(tau * v), u < 0.2 ? 0x97FBE0 : 0x37BFCB, u]
  })
  grid(0, 3, 36, 12, (u, v) => {
    const r = 0.014 + 0.085 * (1 - u) + 0.16 * Math.sin(Math.max(0, u - 0.74) * 12)
    return [r * Math.cos(tau * v), -0.52 - 1.51 * u, r * 0.45 * Math.sin(tau * v), u > 0.72 ? 0xFFBD55 : 0x579BEB, u]
  })
  for (const side of [-1, 1]) {
    const section = side < 0 ? 1 : 2
    grid(1, section, 48, 16, (u, v) => {
      const t = side < 0 ? 1 - v : v
      const span = (1 - u) ** 0.7
      const y = 0.58 - 0.45 * u + (0.47 - 1.7 * t) * span + 0.09 * Math.sin(10 * Math.PI * u) * t ** 3 * span
      const tint = t < 0.12 ? 0xAAFFF1 : t > 0.82 ? 0x8257ED : 0x2388DE
      return [side * (0.14 + 1.94 * u), y, 0.18 * span * Math.sin(t * Math.PI) - 0.08, tint, u]
    })
    grid(2, 0, 10, 12, (u, v) => {
      const ring = 0.093 * Math.sin(Math.PI * u)
      return [side * 0.24 + ring * Math.cos(tau * v), 0.83 + ring * Math.sin(tau * v), 0.25 + 0.09 * Math.cos(Math.PI * u), u < 0.32 ? 0x172944 : 0xFFD557, 0.25]
    })
    grid(2, section, 32, 4, (u, v) => {
      const t = 0.23 + 0.59 * u
      return [side * (0.14 + 1.94 * t), 0.58 - 0.45 * t + (0.12 - 0.13 * v) * (1 - t) ** 0.7, 0.15 * (1 - t) + 0.015, 0xFFCC53, t]
    })
  }
  const primitives = surfaces.map((mesh, material) => ({
    material,
    indices: add('SCALAR', 1, new Uint16Array(mesh.indices)),
    attributes: {
      POSITION: add('VEC3', 3, new Float32Array(mesh.positions)),
      COLOR_0: add('VEC3', 3, new Float32Array(mesh.colors)),
      JOINTS_0: add('VEC4', 4, new Uint8Array(mesh.slots)),
      WEIGHTS_0: add('VEC4', 4, new Float32Array(mesh.weights)),
    },
  }))
  const inverseBindMatrices = add('MAT4', 16, new Float32Array(inverse))
  const animations = ['滑翔', '振翅', '转身'].map((name, clip) => {
    const duration = [2.8, 1.25, 1.8][clip]!
    const input = add('SCALAR', 1, new Float32Array([0, duration / 4, duration / 2, duration * 0.75, duration]))
    const channels: { sampler: number, target: { node: number, path: string } }[] = []
    const samplers: { input: number, output: number, interpolation: string }[] = []
    for (let j = 0; j < count; j++) {
      const section = Math.floor(j / chain)
      if (clip === 2 && (section === 1 || section === 2)) {
        continue
      }
      const wing = section === 1 || section === 2
      const q = new Float32Array(20)
      for (let k = 0; k < 5; k++) {
        const wave = Math.sin(tau * k / 4 - 2.6 * (j % chain) / chain)
        const angle = wave * (wing ? (section === 1 ? 1 : -1) * (clip ? 1.55 : 0.72) : section === 3 ? 1.3 : 0.36) / chain
        q[4 * k + (wing ? 1 : 2)] = Math.sin(angle / 2)
        q[4 * k + 3] = Math.cos(angle / 2)
      }
      channels.push({ sampler: samplers.length, target: { node: j, path: 'rotation' } })
      samplers.push({ input, output: add('VEC4', 4, q), interpolation: 'LINEAR' })
    }
    const keys: number[] = []
    for (let k = 0; k < 5; k++) {
      const y = 0.11 * Math.sin(tau * k / 4)
      const tangent = 0.11 * tau / duration * Math.cos(tau * k / 4)
      keys.push(0, tangent, 0, 0, 1.28 + y, 0, 0, tangent, 0)
    }
    channels.push({ sampler: samplers.length, target: { node: 0, path: 'translation' } })
    samplers.push({ input, output: add('VEC3', 3, new Float32Array(keys)), interpolation: 'CUBICSPLINE' })
    return { name, channels, samplers }
  })
  const bytes = new Uint8Array(chunks.reduce((size, chunk) => size + Math.ceil(chunk.byteLength / 4) * 4, 0))
  let offset = 0
  const bufferViews = chunks.map((chunk) => {
    const byteOffset = offset
    bytes.set(new Uint8Array(chunk.buffer), offset)
    offset += Math.ceil(chunk.byteLength / 4) * 4
    return { byteOffset, buffer: 0, byteLength: chunk.byteLength }
  })
  const source = {
    asset: { version: '2.0' },
    scenes: [{ nodes: [0, count] }],
    nodes: [...bones, { mesh: 0, skin: 0 }],
    meshes: [{ primitives }],
    skins: [{ joints: bones.map((_, i) => i), inverseBindMatrices }],
    materials: [{ name: '背甲' }, { name: '鳍膜' }, { name: '金纹' }],
    animations,
    accessors,
    bufferViews,
    buffers: [{ uri: 'ray.bin', byteLength: bytes.length }],
  }
  const triangles = surfaces.reduce((n, mesh) => n + mesh.indices.length / 3, 0)
  return { source, triangles, resolveBuffer: () => bytes.buffer }
}
