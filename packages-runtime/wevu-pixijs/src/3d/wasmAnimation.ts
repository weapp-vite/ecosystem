import type { openGltf } from './gltf'
import type { Animation } from './gltfAnimation'
import type { GltfNode, SceneSpec } from './gltfScene'
import type { Skin } from './gltfSkin'
import { check } from './gltf'
import { track } from './gltfAnimation'
import { readPalette } from './gltfSkin'

interface Kernel {
  abi: () => number
  memory: { buffer: ArrayBuffer }
  data: () => number
  commands: () => number
  worlds: () => number
  output: () => number
  solve: (actors: number, nodes: number, clips: number, joints: number) => number
}
interface Group {
  node: number
  skin?: Skin
  batch: { width: number, data: { matrices: Float32Array } }
}
interface Solver {
  reason?: string
  commands?: Float64Array
  worlds?: Float32Array
  stats?: { calls: number, evaluated: number }
  solve?: (size: number) => void
  release?: () => void
}

const owners = new WeakSet<object>()
const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]

/**
 * 每个活跃组独占实例。reuse 仅缓存本工厂归还的一份实例；开启后不得在 dispose 后持有或读写矩阵视图。
 * 仅初始化失败时回退，运行期陷阱不会重复推进。
 */
export function wasmAnimation(load: () => Promise<{ exports: unknown }> | { exports: unknown }, reuse = false) {
  // 只缓存归还给本工厂的实例。默认仍拒绝任何已经使用过的内存。
  let idle: Kernel | undefined
  return async (input: ReturnType<typeof openGltf>, nodes: GltfNode[], count: number, groups: Group[]): Promise<Solver> => {
    const doc = input.doc as typeof input.doc & SceneSpec & { animations?: Animation[] }
    const clips = doc.animations ?? []
    const joints = groups.reduce((sum, group) => sum + group.batch.width, 0)
    const n = nodes.length
    if (!n || n > 256 || count * n > 24576 || count * joints > 16384) {
      return { reason: 'Animation capacity exceeded' }
    }
    let kernel: Kernel
    let data: Float64Array
    let commands: Float64Array
    let worlds: Float32Array
    let output: Float32Array
    try {
      const restored = idle
      idle = undefined
      kernel = restored ?? (await load()).exports as Kernel
      const { memory } = kernel
      if (kernel.abi() !== 1 || typeof kernel.solve !== 'function' || (!restored && owners.has(memory))) {
        return { reason: 'Incompatible or reused animation instance' }
      }
      const buffer = memory.buffer
      data = new Float64Array(buffer, kernel.data(), 65536)
      commands = new Float64Array(buffer, kernel.commands(), count * 16)
      worlds = new Float32Array(buffer, kernel.worlds(), count * n * 16)
      output = new Float32Array(buffer, kernel.output(), count * joints * 16)
      if (restored) {
        commands.fill(0)
      }
    }
    catch (error) {
      return { reason: String(error) }
    }
    const lookup = new Map(nodes.map(node => [node.index, node]))
    const slot = new Map(nodes.map((node, i) => [node.index, i]))
    // 每节点：父槽、矩阵标志、16 个矩阵值或 10 个 TRS 值；其后是片段索引和关节表。
    const table = n * 18
    let cursor = table + clips.length
    if (cursor + joints * 19 > data.length) {
      return { reason: 'Animation metadata capacity exceeded' }
    }
    for (let i = 0; i < n; i++) {
      const node = nodes[i]!
      const spec = doc.nodes![node.index]!
      const p = i * 18
      data[p] = node.parent === null ? -1 : slot.get(node.parent)!
      data[p + 1] = Number(!!spec.matrix)
      if (spec.matrix) {
        data.set(spec.matrix, p + 2)
      }
      else {
        data.set(spec.translation ?? [0, 0, 0], p + 2)
        data.set(spec.rotation ?? [0, 0, 0, 1], p + 5)
        data.set(spec.scale ?? [1, 1, 1], p + 9)
      }
    }
    let base = 0
    for (const group of groups) {
      const { skin, node, batch } = group
      const palette = skin && readPalette(input, skin, lookup)
      batch.data.matrices = output.subarray(base * 16, (base + count * batch.width) * 16)
      for (let i = 0; i < batch.width; i++) {
        data[cursor++] = slot.get(skin ? skin.joints[i]! : node)!
        data[cursor++] = base + i
        data[cursor++] = batch.width
        data.set(palette ? palette.joints[i]!.bind : identity, cursor)
        cursor += 16
      }
      base += count * batch.width
    }
    for (let i = 0; i < clips.length; i++) {
      const clip = clips[i]!
      const start = cursor
      data[table + i] = start
      cursor += 1 + clip.channels.length * 6
      if (cursor > data.length) {
        return { reason: 'Animation channel capacity exceeded' }
      }
      let p = start + 1
      for (const { target, sampler } of clip.channels) {
        const index = slot.get(target.node)
        if (index === undefined) {
          continue
        }
        const source = clip.samplers[sampler]
        check(source, 'animation sampler')
        const size = doc.accessors[source.output]?.count
        if (!size || cursor + size * 3 > data.length) {
          return { reason: 'Animation keyframe capacity exceeded' }
        }
        const curve = track(input, source, target.path === 'rotation')
        if (cursor + curve.times.length + curve.data.length > data.length) {
          return { reason: 'Animation keyframe capacity exceeded' }
        }
        data[p++] = index
        data[p++] = target.path === 'translation' ? 0 : target.path === 'rotation' ? 3 : 7
        data[p++] = curve.mode === 'STEP' ? 0 : curve.mode === 'CUBICSPLINE' ? 2 : 1
        data[p++] = curve.times.length
        data[p++] = cursor
        data.set(curve.times, cursor)
        cursor += curve.times.length
        data[p++] = cursor
        data.set(curve.data, cursor)
        cursor += curve.data.length
      }
      data[start] = (p - start - 1) / 6
    }
    owners.add(kernel.memory)
    let live = true
    const stats = { calls: 0, evaluated: 0 }
    return {
      commands,
      worlds,
      stats,
      release() {
        if (live && reuse) {
          idle = kernel
        }
        live = false
      },
      solve(size) {
        check(live && size <= count, 'animation lease')
        live = false
        const evaluated = kernel.solve(size, n, clips.length, joints)
        if (evaluated < 0 || kernel.memory.buffer !== worlds.buffer) {
          throw new Error('Invalid animation batch')
        }
        live = true
        stats.calls++
        stats.evaluated = evaluated
      },
    }
  }
}
