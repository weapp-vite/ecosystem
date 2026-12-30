import type { boneTexture } from './boneTexture'
import type { TrackCache } from './gltfAnimation'
import type { CrowdBlend, crowdBlend, ReorderOffsets } from './gltfCrowdBlend'
import type { SkinAttributes } from './gltfGpu'
import type { GltfNode, GltfSceneOptions, SceneSpec } from './gltfScene'
import type { Skin } from './gltfSkin'
import type { Material3D, MaterialBinding, TransparentDraw } from './material'
import type { Mesh3D, Renderer3D } from './types'
import type { wasmAnimation } from './wasmAnimation'
import { check, integer, openGltf } from './gltf'
import { createPlayer } from './gltfAnimation'
import { gpuSkin, skinBuffer, SkinCapabilityError } from './gltfGpu'
import { buildScene } from './gltfScene'
import { influences, packWeights, readBinds, readPalette } from './gltfSkin'
import { multiplyLeft, writeModel } from './matrices'

type Placement = Pick<Mesh3D, 'position' | 'rotation' | 'scale' | 'visible'>
export interface GltfCrowdOptions extends GltfSceneOptions {
  /** 仅预建前 N 个角色，余下槽位在 setCount 扩容时创建。 */
  initialCount?: number
  /** 传入 boneTexture 启用浮点纹理探测；默认保留 uniform 批绘。 */
  boneTexture?: typeof boneTexture
  /** 传入 crowdBlend 启用 BLEND 图元的跨实例深度排序。 */
  blend?: typeof crowdBlend
  /** 每组传入独立实例；加载失败或超出预算时保留 TS 路径。 */
  animation?: ReturnType<typeof wasmAnimation>
}
export interface Batch {
  textured: boolean
  width: number
  size: number
  data: { matrices: Float32Array, revision: number }
  capacity: number
  draws: number
}

function batchedMaterial(material: Material3D | undefined, packed: SkinAttributes, batch: Batch, count: number, texture?: typeof boneTexture, instances?: CrowdBlend): Material3D {
  return {
    shader: material ? material.shader : {},
    uniforms: material ? material.uniforms : {},
    prepareNormals: material && material.prepareNormals,
    instances,
    acquire(gl, owner, kind, lost) {
      const ext = gl.getExtension('ANGLE_instanced_arrays')
      const vectors = gl.getParameter(gl.MAX_VERTEX_UNIFORM_VECTORS) as number
      const stride = batch.width * 16
      const available = Math.floor((vectors - 16) * 4 / stride)
      const canBatch = ext && gl.getParameter(gl.MAX_VERTEX_ATTRIBS) >= 5 + packed.stride / 4
      const uniformCapacity = canBatch ? Math.min(count, available, 32) : 1
      let bones = texture && (canBatch || count === 1) ? texture(gl, batch.width, count, batch.data, owner) : undefined
      let capacity = bones ? bones.capacity : uniformCapacity
      let binding: MaterialBinding
      let palette: Float32Array
      let skin: Material3D
      let location: WebGLUniformLocation | null = null
      // 驱动的实际链接能力可能低于报告值。纹理不可用时仍可尝试 uniform。
      for (;;) {
        if (!bones && !(available >= 1)) {
          throw new SkinCapabilityError('Skin uniforms')
        }
        palette = new Float32Array(bones ? 0 : capacity * stride)
        skin = gpuSkin(material, palette, packed, capacity > 1, bones && bones.reader)
        if (bones) {
          skin.uniforms.uBoneRow = bones.row
        }
        try {
          binding = skin.acquire(gl, owner, kind, lost)
          if (bones) {
            location = gl.getUniformLocation(binding.program.handle, 'uBones')
            if (location === null) {
              binding.release()
              throw new SkinCapabilityError('Missing uBones')
            }
          }
          break
        }
        catch (error) {
          if (lost && lost()) {
            throw error
          }
          bones?.dispose()
          if (!(error instanceof SkinCapabilityError) || (!bones && capacity === 1)) {
            throw error
          }
          capacity = bones ? uniformCapacity : Math.floor(capacity / 2)
          bones = undefined
        }
      }
      let slot = -1
      const pool = instances ? undefined : bones && bones.pool
      let offsets = pool && pool.offsets
      let reorder: ReorderOffsets | undefined
      function release() {
        if (!lost?.()) {
          if (offsets && !pool) {
            gl.deleteBuffer(offsets)
          }
          bones?.dispose()
        }
        binding.release()
      }
      if (capacity > 1) {
        try {
          slot = gl.getAttribLocation(binding.program.handle, 'aSkinBase')
          if (slot < 0) {
            throw new SkinCapabilityError('Missing aSkinBase')
          }
          if (!offsets) {
            const bases = Float32Array.from({ length: capacity }, (_, i) => i * batch.width)
            offsets = skinBuffer(gl, bases, slot, lost)
            if (pool) {
              pool.offsets = offsets
            }
            if (instances) {
              reorder = instances.offsets(bases)
            }
          }
        }
        catch (error) {
          release()
          throw error
        }
      }
      batch.textured = !!bones
      batch.capacity = capacity
      const blocks: Float32Array[] = []
      function upload(block: number) {
        const rows = Math.min(batch.size, (block + 1) * capacity)
        const view = blocks[rows] ??= batch.data.matrices.subarray(block * capacity * stride, rows * stride)
        if (bones) {
          bones.upload(location!, view, block)
        }
        else {
          palette.set(view)
        }
        binding.apply(skin.uniforms)
      }
      function draw(vertices: number, order?: readonly TransparentDraw[], start = 0, end = batch.size) {
        if (offsets) {
          gl.bindBuffer(gl.ARRAY_BUFFER, offsets)
          gl.enableVertexAttribArray(slot)
          gl.vertexAttribPointer(slot, 1, gl.FLOAT, false, 0, 0)
          ext!.vertexAttribDivisorANGLE(slot, 1)
        }
        try {
          for (let i = start; i < end;) {
            const block = Math.floor((order ? order[i]!.slot : i) / capacity)
            if (order || i) {
              upload(block)
            }
            let n = Math.min(capacity, end - i)
            if (reorder) {
              n = reorder(gl, offsets!, order, i, n, block * capacity)
            }
            binding.draw!(vertices, n, offsets ? ext! : undefined)
            batch.draws++
            i += n
          }
        }
        finally {
          if (offsets) {
            ext!.vertexAttribDivisorANGLE(slot, 0)
            gl.disableVertexAttribArray(slot)
          }
        }
      }
      return {
        ...binding,
        apply() {
          if (batch.size) {
            upload(0)
          }
        },
        draw(vertices) {
          batch.draws = 0
          draw(vertices)
        },
        drawSorted: instances && draw,
        release,
      }
    },
  }
}

/** 同一模型的固定容量角色组。每个图元只上传一次几何，角色的动画与摆放独立。 */
export async function loadGltfCrowd(renderer: Pick<Renderer3D, 'createMesh'>, source: unknown, count: number, options: GltfCrowdOptions = {}) {
  check(integer(count) && count > 0 && count <= 4096, 'crowd size')
  const input = openGltf(source, options)
  const doc = input.doc as typeof input.doc & SceneSpec & { skins?: Skin[] }
  const groups = new Map<number, { batch: Batch, skin?: Skin, node: number }>()
  const batches: Batch[] = []
  let remaining = 262144
  const scene = await buildScene(renderer, input, options, (node, index, part, material) => {
    const spec = doc.nodes![node.index]!
    const primitive = doc.meshes[spec.mesh!]!.primitives[index]!
    const blend = primitive.material !== undefined && doc.materials![primitive.material]!.alphaMode === 'BLEND'
    check(!blend || options.blend, 'BLEND requires crowdBlend')
    const skin = spec.skin === undefined ? undefined : doc.skins?.[spec.skin]
    check(spec.skin === undefined || (integer(spec.skin) && skin && Array.isArray(skin.joints) && skin.joints.length), 'crowd skin')
    const key = spec.skin ?? -node.index - 1
    const width = skin ? skin.joints.length : 1
    if (!groups.has(key)) {
      remaining -= count * width
      check(remaining >= 0 && width <= 256, 'palette budget')
      const batch = { textured: false, width, size: 0, data: { revision: 0 } as Batch['data'], capacity: 0, draws: 0 }
      groups.set(key, { batch, skin, node: node.index })
    }
    const group = groups.get(key)!
    const batch = { ...group.batch }
    batches.push(batch)
    const n = part.vertices.length / 6
    let packed: SkinAttributes
    if (skin) {
      const positions = doc.accessors[primitive.attributes.POSITION!]!.count
      check(positions <= 1_000_000, 'vertex count')
      const weights = influences(input, primitive.attributes, positions, width)
      const indices = primitive.indices === undefined ? undefined : input.accessor(primitive.indices, 'SCALAR')
      packed = packWeights(n, indices, weights)
    }
    else {
      packed = { data: new Float32Array(n * 8), stride: 8 }
      for (let i = 4; i < packed.data.length; i += 8) {
        packed.data[i] = 1
      }
    }
    const depths = blend ? options.blend!(batch, part.vertices, packed) : undefined
    return { material: batchedMaterial(material, packed, batch, count, options.boneTexture, depths) }
  })
  let native: Awaited<ReturnType<NonNullable<GltfCrowdOptions['animation']>>> | undefined
  try {
    check(scene.nodes.length * count <= 262144 && batches.length, 'node budget')
    for (const mesh of scene.meshes) {
      mesh.position.fill(0)
    }
    const skins = [...groups.values()]
    native = options.animation && await options.animation(input, scene.nodes, count, skins)
    const { solve, commands, worlds, reason, stats } = native || {}
    if (!solve) {
      for (const { batch } of skins) {
        batch.data.matrices = new Float32Array(count * batch.width * 16)
      }
    }
    const tracks: TrackCache = new Map()
    const templates = solve
      ? []
      : skins.map(group => ({
          ...group,
          binds: group.skin && readBinds(input, group.skin),
        }))
    const model = new Float32Array(16)
    const work = new Float32Array(16)
    const packers: ((slot: number, owned: boolean) => boolean)[] = []
    function createActor(id: number) {
      const command = commands && commands.subarray(id * 16, id * 16 + 16)
      const nodes: GltfNode[] = scene.nodes.map((node, i) => {
        const p = (id * scene.nodes.length + i) * 16
        return { ...node, worldMatrix: worlds ? worlds.subarray(p, p + 16) : node.worldMatrix.slice(), meshes: [] }
      })
      const lookup = templates.length ? new Map(nodes.map(node => [node.index, node])) : undefined
      const palettes = templates.map(({ skin, batch, node, binds }) => ({
        batch,
        palette: skin ? readPalette(input, skin, lookup!, binds) : undefined,
        rigid: lookup!.get(node)!.worldMatrix,
      }))
      const actor = createPlayer(input, {
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
        visible: true,
        nodes,
        dispose() {
          actor.visible = false
          palettes.length = 0
        },
      } as Placement & { nodes: GltfNode[], dispose: () => void }, () => {
        for (const item of palettes) {
          item.palette?.update()
        }
      }, tracks, command)
      let lastPose = -1
      let lastSlot = -1
      const previous = command || new Float64Array(9)
      packers.push((slot, owned) => {
        if (!actor.visible) {
          return false
        }
        const { position, rotation, scale, poseRevision } = actor
        if (command) {
          command[5] = slot
          command.set(position, 6)
          command.set(rotation, 9)
          command.set(scale, 12)
          return true
        }
        if (!palettes.length) {
          return false
        }
        let clean = owned && lastSlot === slot && poseRevision === lastPose
        for (let k = 0; k < 3; k++) {
          clean &&= previous[k] === position[k] && previous[k + 3] === rotation[k] && previous[k + 6] === scale[k]
        }
        if (clean) {
          return true
        }
        previous.set(position)
        previous.set(rotation, 3)
        previous.set(scale, 6)
        lastPose = poseRevision
        lastSlot = slot
        writeModel(model, actor)
        for (const { batch, palette, rigid } of palettes) {
          for (let i = 0; i < batch.width; i++) {
            work.set(palette ? palette.joints[i]!.matrix : rigid)
            multiplyLeft(work, model)
            batch.data.matrices.set(work, (slot * batch.width + i) * 16)
          }
        }
        return true
      })
      return actor
    }
    const actors: ReturnType<typeof createActor>[] = []
    let size = 0
    function setCount(n: number) {
      check(size >= 0 && integer(n) && n > 0 && n <= count, 'crowd size')
      while (actors.length < n) {
        actors.push(createActor(actors.length))
      }
      size = n
    }
    setCount(options.initialCount ?? count)
    const owners = new Int32Array(count)
    function pack(mask?: Uint8Array) {
      check(size > 0, 'disposed crowd')
      let visible = 0
      for (let index = 0; index < size; index++) {
        if (commands) {
          commands[index * 16 + 5] = -1
        }
        if (mask && !mask[index]) {
          continue
        }
        if (!mask) {
          actors[index]!.advance(0)
        }
        if (packers[index]!(visible, owners[visible] === index)) {
          owners[visible++] = index
        }
      }
      if (solve) {
        solve(size)
      }
      for (const { batch } of skins) {
        batch.data.revision++
      }
      for (const batch of batches) {
        batch.size = visible
        batch.draws = 0
      }
      return visible
    }
    pack()
    return {
      actors,
      capacity: count,
      get size() { return size },
      setCount,
      meshes: scene.meshes,
      animationBackend: solve ? 'wasm' as const : 'ts' as const,
      animationFallback: reason,
      animationStats: stats,
      pack,
      get paletteBackend() {
        if (batches.every(batch => batch.textured)) {
          return 'texture' as const
        }
        return batches.some(batch => batch.textured) ? 'mixed' as const : 'uniform' as const
      },
      get drawCalls() { return batches.reduce((sum, batch) => sum + batch.draws, 0) },
      get batchSize() { return batches.reduce((min, batch) => Math.min(min, batch.capacity), count) },
      dispose() {
        if (size > 0) {
          size = -1
          for (const actor of actors) {
            actor.dispose()
          }
          native?.release?.()
          scene.dispose()
        }
      },
    }
  }
  catch (error) {
    native?.release?.()
    scene.dispose()
    throw error
  }
}
