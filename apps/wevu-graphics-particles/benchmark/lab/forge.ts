import type { PbrExtraLight, PbrScene } from '@wevu/pixijs/studio'
import type { Showcase } from '../showcase/contract'
import { createAdvancedPbrRenderer, loadGltfPbrCharacter } from '@wevu/pixijs/gltf'
import { createPbrMesh } from '@wevu/pixijs/studio'
import { robotModel } from '../robotModel'
import { platform, revolved } from '../showcase/light'

export const forge: Showcase = {
  title: '折光制造局',
  kind: 'webgl',
  actions: ['原型', '形变', '三灯', '釉面'],
  async create(canvas) {
    const gl = (canvas as unknown as HTMLCanvasElement).getContext('webgl', { depth: true })
    if (!gl) {
      throw new Error('折光制造局需要 WebGL')
    }
    const { source, resolveBuffer } = robotModel()
    const robot = await loadGltfPbrCharacter(source, { resolveBuffer })
    const weights = [0]
    for (const mesh of robot.meshes) {
      mesh.position[1] = 1.64
      const p = mesh.geometry.positions
      const delta = new Float32Array(p.length)
      for (let i = 0; i < p.length; i += 3) {
        if (p[i + 1]! > 0.36) {
          delta[i] = p[i]! * 0.6
          delta[i + 1] = (p[i + 1]! - 0.36) * 0.35
        }
      }
      mesh.morph = { targets: [{ positions: delta }], weights }
    }
    const sun = { light: 'directional', center: [0, 1, 0], radius: 5, bias: 0.002 } as const
    const lights: PbrExtraLight[] = [{ direction: [-1, -1, -0.5], color: [0.6, 3.5, 4.2], shadow: sun }]
    const diffuse = { baseColor: [0.88, 0.17, 0.06] as const, metallic: 0.23, roughness: 0.64 }
    const map = { width: 32, height: 32, pixels: new Uint8Array(32 * 32 * 4) }
    const bump = { ...map, pixels: new Uint8Array(map.pixels.length) }
    for (let i = 0; i < 32 * 32; i++) {
      const bright = ((i & 31) + (i >> 5)) % 7 < 4
      map.pixels.set([bright ? 255 : 0, bright ? 48 : 200, 0, 255], i * 4)
      bump.pixels.set([bright ? 162 : 128, 128, 250, 255], i * 4)
    }
    const glazed = { ...diffuse, clearcoat: 1, clearcoatRoughness: 0.94, clearcoatMap: map, clearcoatRoughnessMap: map, clearcoatNormalMap: bump }
    const sphere = revolved(false)
    const jewels = [-1, 1].map((side) => {
      const mesh = createPbrMesh(sphere, diffuse)
      mesh.position = [side * 2.15, 0.92, 0.1]
      mesh.scale = [0.92, 0.92, 0.92]
      return mesh
    })
    const scene: PbrScene = {
      camera: { position: [1.2, 3.8, 6.4], target: [0, 1.6, 0] },
      meshes: [platform(), ...robot.meshes, ...jewels],
      directional: { direction: [1, -1, -0.4], color: [4.3, 2.2, 1] },
      spot: { position: [2.6, 5, 1.7], direction: [-2.6, -4, -1.7], angle: 0.9, color: [98, 81, 192] },
      environment: { sky: [0.34, 0.45, 0.76], ground: [0.19, 0.09, 0.1], horizon: [1.8, 1.1, 0.8] },
      background: [0.047, 0.106, 0.19],
      shadows: [sun, { light: 'spot', near: 0.2, far: 16 }],
    }
    const layers = [{ clip: 0, time: 0 }]
    gl.viewport(0, 0, canvas.width, canvas.height)
    const renderer = createAdvancedPbrRenderer(gl, 384)
    let amount = 1
    return {
      pick(x) { amount = x / 384 },
      reset() { amount = 1 },
      render(time, action) {
        layers[0]!.time = time
        robot.sample(layers)
        weights[0] = action ? (0.68 + 0.32 * Math.sin(time * 1.6)) * amount : 0
        if (action >= 2) {
          scene.extraLights = lights
        }
        else {
          delete scene.extraLights
        }
        for (const jewel of jewels) {
          jewel.material = action === 3 ? glazed : diffuse
          jewel.rotation[1] = time * 0.3
        }
        renderer.render(scene)
        return `骨骼 + 形变 ${weights[0].toFixed(2)} · ${action >= 2 ? 3 : 2} 束投影 · 釉面贴图 ${action === 3 ? 3 : 0}`
      },
      dispose() {
        robot.release(renderer)
        renderer.dispose()
      },
    }
  },
}
