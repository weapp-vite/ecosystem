import type { Showcase } from './contract'
import { createRenderer3D } from '@wevu/pixijs/3d'
import { withKtx2Gltf, withMeshoptGltf } from '@wevu/pixijs/codecs'
import { loadMeshoptDecoder } from '@wevu/pixijs/decoders'
import { boneTexture, crowdBlend, loadGltfAnimation, loadGltfCrowd } from '@wevu/pixijs/gltf'
import initMeshopt from '@wevu/pixijs/meshopt.wasm?init'
import { withGltfMorphs } from '@wevu/pixijs/studio/character'
import tide from './tide.gltf.json'

// 模型由 49 对上下缘顶点构成，两个图元共享索引。为两层分别叠加反向翻卷和展宽。
function fabric() {
  const mesh = tide.meshes[0]!
  const clip = tide.animations[0]!
  const count = tide.accessors[mesh.primitives[0]!.attributes.POSITION]!.count
  const width = count * 3
  const weights = [0, 0, 1, 0.8, 0, 1, -1, 0.8, 0, 0]
  const data = new Float32Array(width * 3 + weights.length)
  for (let i = 0; i < count; i++) {
    const x = (i >> 1) / (count / 2 - 1)
    const taper = Math.sin(Math.PI * x)
    const curl = 0.78 * taper * Math.sin(4 * Math.PI * x)
    data[i * 3 + 1] = curl
    data[width + i * 3 + 1] = -curl
    data[2 * width + i * 3 + 1] = (i % 2 ? 0.26 : -0.26) * taper
  }
  data.set(weights, 3 * width)
  const first = tide.accessors.length
  const view = tide.bufferViews.length
  const targets = [0, 1, 2].map(i => ({ bufferView: view, byteOffset: i * width * 4, componentType: 5126, count, type: 'VEC3' }))
  const source = {
    ...tide,
    buffers: [...tide.buffers, { uri: 'fabric.bin', byteLength: data.byteLength }],
    bufferViews: [...tide.bufferViews, { buffer: tide.buffers.length, byteLength: data.byteLength }],
    accessors: [...tide.accessors, ...targets, { bufferView: view, byteOffset: 3 * width * 4, componentType: 5126, type: 'SCALAR', count: weights.length }],
    meshes: [{
      ...mesh,
      primitives: mesh.primitives.map((p, i) => ({ ...p, targets: [{ POSITION: first + i }, { POSITION: first + 2 }] })),
    }],
    animations: [{
      ...clip,
      channels: [...clip.channels, { sampler: clip.samplers.length, target: { node: 0, path: 'weights' } }],
      samplers: [...clip.samplers, { input: clip.samplers[0]!.input, output: first + 3 }],
    }],
  }
  return { source, resolveBuffer: () => data.buffer }
}

export const ribbons: Showcase = {
  title: '潮汐缎带 · 八权重蒙皮',
  kind: 'webgl',
  actions: ['交织', '翻转层序', '独立骨架', 'CPU 形变', '自动形变'],
  async create(canvas) {
    const renderer = createRenderer3D(canvas, { transparentSort: 'back-to-front' })
    const actors: Awaited<ReturnType<typeof loadGltfAnimation>>[] = []
    function dispose() {
      for (const actor of actors) {
        actor.dispose()
      }
      renderer.dispose()
    }
    try {
      const decoder = await loadMeshoptDecoder(initMeshopt)
      const source = withKtx2Gltf(await withMeshoptGltf(tide, decoder))
      renderer.resize(canvas.width, canvas.height)
      const { source: model, resolveBuffer } = fabric()
      const wrapped = withGltfMorphs(withKtx2Gltf(await withMeshoptGltf(model, decoder)))
      for (const skinning of ['cpu', 'auto'] as const) {
        const player = await loadGltfAnimation(renderer, wrapped, { resolveBuffer, skinning })
        actors.push(player)
        player.meshes[1]!.position[2] = 0.22
        player.play(0)
      }
      const group = await loadGltfCrowd(renderer, source, 5, { boneTexture, blend: crowdBlend })
      group.actors.forEach(actor => actor.play(0))
      return {
        render(time, action) {
          if (action >= 3) {
            const actor = actors[action - 3]!
            actor.seek(time % actor.clips[0]!.duration)
            renderer.render(actor.meshes)
            return `双目标形变 · 八权重 ${actor.skinning.toUpperCase()} 蒙皮${actor.fallbackReason ? ` · ${actor.fallbackReason}` : ''}`
          }
          group.meshes[1]!.position[1] = 0.3
          group.meshes[1]!.position[2] = action === 1 ? -0.22 : 0.22
          group.actors.forEach((actor, i) => {
            actor.visible = action !== 2 || i === 2
            actor.position[1] = (i - 2) * 0.54
            actor.position[2] = (i - 2) * 0.21
            actor.seek((time + 0.52 * i) % 4)
          })
          const active = group.pack()
          renderer.render(group.meshes)
          return `Meshopt + KTX2 · ${active} 组 · ${group.drawCalls} 次绘制 · ${group.paletteBackend}`
        },
        dispose() {
          group.dispose()
          dispose()
        },
      }
    }
    catch (error) {
      dispose()
      throw error
    }
  },
}
