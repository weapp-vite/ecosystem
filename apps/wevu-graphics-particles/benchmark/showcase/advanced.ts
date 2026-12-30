import type { Pixels2D } from '@wevu/pixijs/effects'
import type { GeometryLodEntry } from '@wevu/pixijs/gltf'
import type { PbrScene } from '@wevu/pixijs/studio'
import type { Showcase } from './contract'
import { createShaderFilter2D, createWebGLRenderer2D } from '@wevu/pixijs/effects'
import { createAdvancedPbrRenderer, createGeometryLod, loadGltfPbrCharacter, simplifyPbrGeometry } from '@wevu/pixijs/gltf'
import { createPbrMesh } from '@wevu/pixijs/studio'
import { robotModel } from '../robotModel'
import { platform, revolved } from './light'

function disk(size: number, planet = false): Pixels2D {
  const pixels = new Uint8Array(size * size * 4)
  for (let i = 0; i < size * size; i++) {
    const x = ((i % size + 0.5) / size - 0.5) * 2
    const y = ((Math.floor(i / size) + 0.5) / size - 0.5) * 2
    const r = Math.hypot(x, y)
    if (r > 1) {
      continue
    }
    const z = Math.sqrt(1 - r * r)
    const band = Math.sin(29 * y + 5 * x - z * 3 + 0.4 * Math.sin(x * 9))
    const light = Math.max(0, (z - x - y) * 0.54)
    const rim = (1 - z) ** 2
    pixels[i * 4] = planet ? 39 + light * (99 + band * 33) + 90 * rim : 132 + z * 110
    pixels[i * 4 + 1] = planet ? 44 + light * (138 + band * 22) + 150 * rim : 217 + z * 37
    pixels[i * 4 + 2] = planet ? Math.min(255, 110 + 130 * light + 145 * rim) : 255
    pixels[i * 4 + 3] = planet ? 255 : Math.round(255 * (1 - r * r))
  }
  return { pixels, width: size, height: size }
}

export const swarm: Showcase = {
  title: '星群合批',
  kind: 'webgl',
  actions: ['轨道', '冻结', '偏色', '裁剪'],
  create(canvas) {
    const renderer = createWebGLRenderer2D(canvas, { capacity: 1024 })
    const sky = renderer.stage.group()
    sky.rect({ width: 384, height: 288, color: '#0a132c' })
    const glow = disk(16)
    for (let i = 1; i <= 512; i++) {
      const size = 1 + i % 4
      sky.sprite(glow, { x: i * 137.13 % 384, y: i * i * 0.757 % 288, width: size, height: size, alpha: 0.24 + 0.1 * (i % 7) })
    }
    renderer.cache(sky)
    const system = renderer.stage.group({ x: 192, y: 144, rotation: -0.3 })
    const orbit = system.group({ scaleY: 0.34, sortableChildren: true })
    const planet = orbit.sprite(disk(160, true), { width: 134, height: 134, scaleY: 1 / orbit.scaleY, anchorX: 0.5, anchorY: 0.5 })
    const particles = Array.from({ length: 384 }, (_, i) => {
      const size = i % 31 ? 2 + i % 3 : 8
      return orbit.sprite(glow, { anchorX: 0.5, anchorY: 0.5, width: size, height: size * 2.3 })
    })
    const signal = createShaderFilter2D({
      fragment: `uniform float strength;
        vec4 shadeColor(vec4 c) {
          float wave = 0.88 + 0.12 * sin(vUV.y * 452.39);
          vec3 amber = vec3(c.b, c.g * 0.87, c.r * 0.6);
          return vec4(mix(c.rgb, amber, strength) * wave, c.a);
        }`,
      uniforms: { strength: 1 },
      padding: 0,
    })
    const filters = [signal]
    const clip = { x: -114, y: -96, width: 228, height: 192 }
    return {
      pick(x, y) {
        const selected = renderer.stage.hitTest(x, y, target => target === planet)
        system.scaleX = system.scaleY = selected && system.scaleX === 1 ? 1.18 : 1
      },
      reset() { system.scaleX = system.scaleY = 1 },
      render(time, action) {
        const tick = action === 1 ? 0 : time
        system.clipRect = action === 3 ? clip : undefined
        for (let i = 0; i < particles.length; i++) {
          const star = particles[i]!
          const angle = i * 2.39996 + tick * (0.33 + 0.09 * (i % 3))
          const radius = 96 + (i * 7.87 % 53) + (i % 3 === 0 ? 15 : 0)
          star.x = Math.cos(angle) * radius
          star.y = Math.sin(angle) * radius
          star.zIndex = star.y < 0 ? -1 : 1
        }
        signal.uniforms.strength = 0.8 + 0.2 * Math.cos(time * 2)
        renderer.render(action === 2 ? filters : undefined)
        const s = renderer.stats
        return `${s.quads} 四边形 · ${s.draws} 批 · 顶点 ${s.uploadedBytes} B · ${s.passes} 遍滤镜`
      },
      dispose: renderer.dispose,
    }
  },
}

export const hangar: Showcase = {
  title: '机库光影',
  kind: 'webgl',
  actions: ['双灯', '日光', '清漆', '远景'],
  async create(canvas) {
    const gl = (canvas as unknown as HTMLCanvasElement).getContext('webgl', { depth: true })
    if (!gl) {
      throw new Error('机库需要 WebGL')
    }
    const { source, resolveBuffer } = robotModel()
    const robot = await loadGltfPbrCharacter(source, { resolveBuffer })
    const floor = platform()
    const sphere = revolved(false)
    const levels = [{ below: 48, geometry: simplifyPbrGeometry(sphere, 7) }]
    const entries: GeometryLodEntry[] = []
    const lacquer = { metallic: 0.5, roughness: 0.58, baseColor: [0.93, 0.34, 0.06] as const, clearcoat: 0, clearcoatRoughness: 0.15 }
    for (let i = -8; i <= 8; i++) {
      const beacon = createPbrMesh(sphere, lacquer)
      beacon.position = [i * 1.43, 0.47, -1.9 - Math.cos(i * 0.39)]
      beacon.scale = [0.47, 0.47, 0.47]
      entries.push({ mesh: beacon, levels })
    }
    const lod = createGeometryLod(entries)
    const sun = { light: 'directional', center: [0, 1, 0], radius: 6, bias: 0.002 } as const
    const shadows = [sun, { light: 'spot', near: 0.25, far: 18, bias: 0.001 }] as const
    const single = [sun]
    const camera = { position: [2.5, 3.4, 6.2] as [number, number, number], target: [0, 1.4, 0] as const }
    const scene: PbrScene = {
      camera,
      meshes: [],
      directional: { direction: [0.9, -1, -0.3], color: [3.8, 4.6, 6] },
      spot: { position: [3, 5, 2], direction: [-3, -4, -2], angle: 0.86, innerAngle: 0.38, color: [220, 102, 53] },
      environment: { sky: [0.29, 0.58, 0.94], ground: [0.11, 0.18, 0.31], horizon: [1, 1.8, 2.3] },
      background: [0.046, 0.085, 0.17],
    }
    const meshes = [floor, ...robot.meshes]
    for (const mesh of robot.meshes) {
      mesh.position[1] = 1.64
      mesh.material.metallic = 0.33
      mesh.material.roughness = 0.56
      mesh.material.clearcoatRoughness = 0.15
    }
    const layers = [{ clip: 0, time: 0 }]
    scene.meshes = meshes
    gl.viewport(0, 0, canvas.width, canvas.height)
    const renderer = createAdvancedPbrRenderer(gl, 512)
    return {
      render(time, action) {
        layers[0]!.time = time
        robot.sample(layers)
        lacquer.clearcoat = action === 2 ? 1 : 0
        for (const mesh of robot.meshes) {
          mesh.material.clearcoat = lacquer.clearcoat
        }
        camera.position[2] = action === 3 ? 12 : 6.2
        scene.shadows = action === 1 ? single : shadows
        meshes.length = 1 + robot.meshes.length
        for (const mesh of lod.query(camera, canvas.width, canvas.height)) {
          meshes.push(mesh)
        }
        renderer.render(scene)
        const s = lod.stats
        return `GPU 蒙皮 · ${scene.shadows.length} 束投影 · 灯球 ${s.visible}/${s.total} · ${s.triangles}/${s.sourceTriangles} 面`
      },
      dispose() {
        robot.release(renderer)
        renderer.dispose()
      },
    }
  },
}
