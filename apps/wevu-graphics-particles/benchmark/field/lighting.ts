import type { PbrScene } from '@wevu/pixijs/studio'
import type { Showcase } from '../showcase/contract'
import { createAdvancedPbrRenderer, createGeometryLod, createScreenSpaceRenderer, createShadowPbrRenderer, loadAdaptiveGltfPbrCharacter } from '@wevu/pixijs/gltf'
import { createPbrMesh } from '@wevu/pixijs/studio'
import { robotModel } from '../robotModel'
import { platform, revolved } from '../showcase/light'

function surface(canvas: WechatMiniprogram.Canvas) {
  const gl = (canvas as unknown as HTMLCanvasElement).getContext('webgl', { depth: true })
  if (!gl) {
    throw new Error('需要 WebGL 画布')
  }
  gl.viewport(0, 0, canvas.width, canvas.height)
  return gl
}

function observatory(): PbrScene {
  const floor = platform()
  const sphere = revolved(false)
  const meshes = [floor]
  floor.material.roughness = 0.18
  for (let i = 0; i < 7; i++) {
    const ball = createPbrMesh(sphere, {
      baseColor: i % 2 ? [0.04, 0.65, 0.7] : [0.97, 0.22, 0.045],
      metallic: 0.28,
      roughness: 0.24,
    })
    const scale = i === 3 ? 0.98 : 0.45 + i % 3 * 0.08
    ball.scale = [scale, scale, scale]
    ball.position = [(i - 3) * 1.19, scale, i % 2 ? 0 : i < 3 ? -2.15 : 1.65]
    meshes.push(ball)
  }
  return {
    camera: { position: [1.7, 3.05, 5.7], target: [0, 0.74, 0] },
    meshes,
    directional: { direction: [0.73, -1, -0.35], color: [3.2, 2.8, 2.6] },
    environment: { sky: [0.18, 0.24, 0.48], ground: [0.04, 0.05, 0.09], horizon: [0.74, 1.1, 1.25] },
    background: [0.04, 0.086, 0.15],
  }
}

export const daylight = {
  title: '追光阵列',
  kind: 'webgl',
  actions: ['两级', '三级', '点光', '联合'],
  create(canvas) {
    const renderer = createShadowPbrRenderer(surface(canvas), 256)
    const scene = observatory()
    const position: [number, number, number] = [-1.3, 2.7, 1.2]
    const point = { position, color: [36, 17, 6] as const, shadow: { near: 0.12, far: 17 } }
    const near = { splits: [5.5, 15], blend: 0.15, padding: 4 }
    const full = { splits: [4.8, 7.5, 15], blend: 0.18, padding: 4 }
    const modes = [{ ...scene, cascades: near }, { ...scene, cascades: full }, { ...scene, point }, { ...scene, point, cascades: full }]
    let offset = 0
    function draw(time: number, action: number) {
      position[0] = offset - 1.3 + Math.sin(time) * 1.7
      renderer.render(modes[action]!)
    }
    return {
      dragAction: 3,
      pick(x) { offset = (x - 192) / 64 },
      reset() { offset = 0 },
      draw,
      render(time, action) {
        draw(time, action)
        const cascade = action === 0 ? near : full
        return `平行光 ${action === 2 ? 0 : cascade.splits.length} 级 · 点光 ${action < 2 ? 0 : 6} 面 · 每面 256 px`
      },
      dispose: () => renderer.dispose(),
    }
  },
} satisfies Showcase

export const optics = {
  title: '夜航观测台',
  kind: 'webgl',
  actions: ['原图', '反射', '遮蔽', '体积光', '合成'],
  create(canvas) {
    const renderer = createScreenSpaceRenderer(surface(canvas), 384, 288, 256)
    const scene = observatory()
    const position: [number, number, number] = [-1, 2.38, 1.24]
    const volumetric = { position, color: [1.5, 0.64, 0.18] as const, density: 0.72, radius: 1.8, steps: 12 }
    const ssr = { strength: 0.82, distance: 8, thickness: 0.22, steps: 32 }
    const ssao = { radius: 0.8, strength: 2.4, samples: 14 }
    const modes = [{}, { ssr }, { ssao }, { volumetric }, { ssr, ssao, volumetric }]
    let x = -1
    function draw(time: number, action: number) {
      position[0] = x + Math.cos(time) * 1.4
      renderer.render(scene, modes[action]!)
    }
    return {
      dragAction: 4,
      pick(u) { x = (u - 192) / 60 },
      reset() { x = -1 },
      draw,
      render(time, action) {
        draw(time, action)
        return `颜色 + 线性深度 · 384 × 288 · ${['无后处理', '反射 32 步', '遮蔽 14 样本', '散射 12 步', '三项合成'][action]}`
      },
      dispose: () => renderer.dispose(),
    }
  },
} satisfies Showcase

export const actor: Showcase = {
  title: '边界巡游',
  kind: 'webgl',
  actions: ['自动', '低额度', '出镜', '回场'],
  async create(canvas) {
    const renderer = createAdvancedPbrRenderer(surface(canvas), 256)
    const { source, resolveBuffer } = robotModel()
    async function track(limit: number) {
      const rig = await loadAdaptiveGltfPbrCharacter(source, { jointLimit: limit, morphLimit: renderer.morphLimit, influenceLimit: renderer.influenceLimit }, { resolveBuffer })
      for (const mesh of rig.meshes) {
        mesh.position[1] = 1.64
      }
      return { rig, grid: createGeometryLod(rig.meshes.map(mesh => ({ mesh }))) }
    }
    try {
      const primary = await track(renderer.jointLimit)
      const compact = await track(1)
      const scene = observatory()
      const floor = scene.meshes[0]!
      const meshes = [floor]
      const layers = [{ clip: 0, time: 0 }]
      scene.camera = { position: [0, 2.4, 5.2], target: [0, 1.65, 0] }
      scene.meshes = meshes
      let offset = 0
      return {
        dragAction: 0,
        pick(x) { offset = (x - 192) / 25 },
        reset() { offset = 0 },
        render(time, action) {
          const { rig, grid } = action === 0 ? primary : compact
          layers[0]!.time = time
          rig.sample(layers)
          for (let i = 0; i < rig.meshes.length; i++) {
            rig.meshes[i]!.position[0] = action === 2 ? 14 : offset
            grid.markDirty(i)
          }
          meshes.length = 1
          for (const mesh of grid.query(scene.camera, 384, 288)) {
            meshes.push(mesh)
          }
          renderer.render(scene)
          return `可见 ${grid.stats.visible}/${grid.stats.total} · CPU ${rig.cpuMeshes} · GPU ${rig.meshes.length - rig.cpuMeshes} · ${grid.stats.triangles} 面`
        },
        dispose() {
          primary.rig.release(renderer)
          compact.rig.release(renderer)
          renderer.dispose()
        },
      }
    }
    catch (error) {
      renderer.dispose()
      throw error
    }
  },
}
