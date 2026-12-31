import type { PbrScene } from '@wevu/pixijs/studio'
import type { Showcase } from './contract'
import initBasis from '@wevu/pixijs/basis.wasm?init'
import { readGltfKtx2, withDracoGltf, withKtx2Gltf } from '@wevu/pixijs/codecs'
import { loadBasisTranscoder, loadDracoDecoder } from '@wevu/pixijs/decoders'
import initDraco from '@wevu/pixijs/draco.wasm?init'
import { loadGltfPbrScene } from '@wevu/pixijs/gltf'
import { createPbrMesh, createPbrRenderer } from '@wevu/pixijs/studio'
import silk from './silk.gltf.json'

// 与包内基色共用 UV。绿通道控制粗糙度，蓝通道控制金属度，法线取同一纹样的坡向。
function inlay(normal: boolean) {
  const width = 128
  const height = 64
  const pixels = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const a = Math.PI * 2 * (8 * x / width + 3 * y / height)
      const b = Math.PI * 2 * (3 * x / width - 4 * y / height)
      const p = 4 * (x + width * y)
      const ridge = Math.cos(a) + Math.cos(b) > 0.65
      pixels[p] = normal ? 128 + 58 * Math.sin(a) : 255
      pixels[p + 1] = normal ? 128 + 47 * Math.sin(b) : ridge ? 42 : 186
      pixels[p + 2] = normal ? 236 : ridge ? 248 : 56
      pixels[p + 3] = !normal && ridge ? 0 : 255
    }
  }
  return { width, height, pixels }
}

// glTF 只有 Draco 顶点和 Basis 基色，不含未压缩的替代图元。
export const formats: Showcase = {
  title: '琉璃结 · 压缩资源',
  kind: 'webgl',
  actions: ['原图', '缩略', '素模', '合图', '法线', '镂空', '叠色', '织染'],
  async create(canvas) {
    const gl = canvas.getContext('webgl') as unknown as WebGLRenderingContext
    if (!gl) {
      throw new Error('需要 WebGL 画布')
    }
    const [decoder, basis] = await Promise.all([loadDracoDecoder(initDraco), loadBasisTranscoder(initBasis)])
    const source = {
      ...silk,
      images: [...silk.images, { uri: 'inlay.png' }, { uri: 'grooves.png' }],
      textures: [...silk.textures, { source: 1 }, { source: 2 }],
      materials: [{
        pbrMetallicRoughness: {
          baseColorTexture: { index: 0 },
          metallicFactor: 0.93,
          roughnessFactor: 0.86,
          metallicRoughnessTexture: { index: 1 },
        },
        normalTexture: { index: 2, scale: 0.88 },
      }],
    }
    const model = await loadGltfPbrScene(withKtx2Gltf(withDracoGltf(source, decoder), { basis }), {
      resolveImage(image) {
        if (!('uri' in image)) {
          throw new Error('找不到琉璃结纹理')
        }
        return inlay(image.uri === 'grooves.png')
      },
    })
    const hero = model.meshes[0]!
    const { positions, indices } = hero.geometry
    const { width, height, rgba } = readGltfKtx2(silk, { basis, level: 4 })
    const materials = [
      { baseColorMap: hero.material.baseColorMap, metallic: 0.58, roughness: 0.28 },
      { baseColorMap: { width, height, pixels: rgba }, metallic: 0.58, roughness: 0.28 },
      { metallic: 0.25, roughness: 0.36 },
      { ...hero.material, normalScale: 0 },
      hero.material,
    ]
    // 共用同一份解压几何。镂空使用合图中未被金属/粗糙度读取的 A 通道。
    const cutout = createPbrMesh(hero.geometry, {
      ...hero.material,
      baseColorMap: hero.material.metallicRoughnessMap,
      alphaMode: 'MASK',
      alphaCutoff: 0.5,
    })
    const blue = createPbrMesh(hero.geometry, { alphaMode: 'BLEND', opacity: 0.42, baseColor: [0.04, 0.76, 1], metallic: 0.35, roughness: 0.18 })
    const amber = createPbrMesh(hero.geometry, { ...blue.material, baseColor: [1, 0.22, 0.06] })
    const single = [hero]
    // 放大 UV 频率观察模型远端的层级过滤。只有切到织染时才需要第二组属性。
    function dye() {
      const colors = new Float32Array(positions.length)
      for (let i = 0; i < colors.length; i += 3) {
        const blend = 0.5 + 0.5 * Math.sin(positions[i + 1]! * 3.5)
        colors[i] = 1 - blend * 0.9
        colors[i + 1] = 0.22 + blend * 0.78
        colors[i + 2] = 0.82
      }
      const uvs = hero.geometry.uvs!.map(v => v * 8)
      return [createPbrMesh({ ...hero.geometry, colors, uvs }, materials[0])]
    }
    let dyed: ReturnType<typeof dye> | undefined
    const lace = [cutout]
    const glass = [amber, blue]
    // 同屏双结要容纳最近位置的完整旋转包围球，不能沿用单体的满幅比例。
    for (const mesh of glass) {
      mesh.scale = [0.74, 0.74, 0.74]
    }
    amber.position[0] = -0.48
    blue.position[0] = 0.48
    const scene: PbrScene = {
      camera: { position: [0, 0, 3.35], target: [0, 0, 0] },
      meshes: single,
      environment: { sky: [0.74, 0.88, 1], horizon: [0.33, 0.67, 1], ground: [0.06, 0.12, 0.32] },
      directional: { color: [3.7, 3.45, 3.12], direction: [0.5, -0.92, -1] },
      spot: { position: [-1.2, 1.2, 2.8], direction: [1.2, -1.2, -2.8], angle: 0.68, color: [15, 11, 7] },
      background: [16 / 255, 25 / 255, 47 / 255],
    }
    gl.viewport(0, 0, canvas.width, canvas.height)
    const renderer = createPbrRenderer(gl)
    const stats = [
      'Draco · KTX2 / UASTC + Zstd · 128 × 128',
      'KTX2 · Mip 4 / 7 · 8 × 8',
      `Draco · ${positions.length / 3} 顶点 · ${(indices?.length ?? positions.length / 3) / 3} 三角形`,
      'glTF · G 粗糙度 + B 金属度 · 单张合图',
      'glTF · 材质合图 + 切线空间法线 · 强度 0.88',
      'MASK · 纹样镂空 · Alpha 阈值 0.5',
      'BLEND · 双层彩釉 · 播放观察前后换位',
      '顶点渐变 · 8 × 8 平铺 · Mipmap',
    ]
    return {
      render(time, action) {
        scene.meshes = action === 7 ? (dyed ??= dye()) : action === 6 ? glass : action === 5 ? lace : single
        if (action < 5) {
          hero.material = materials[action]!
        }
        for (const mesh of scene.meshes) {
          mesh.rotation[1] = time * 0.44
          mesh.rotation[2] = 0.28 + time * 0.25
        }
        if (action === 6) {
          const dz = Math.sin(time * 1.4) * 0.42
          amber.position[2] = dz
          blue.position[2] = -dz
          blue.rotation[2] *= -1
        }
        renderer.render(scene)
        return stats[action]!
      },
      dispose: renderer.dispose,
    }
  },
}
