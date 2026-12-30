import type { PbrEnvironment, PbrGeometry, PbrVector } from '@wevu/pixijs/studio'
import type { SkyLight, SkyScene } from '@wevu/pixijs/studio/graphics'
import type { Showcase } from './contract'
import { createPbrMesh } from '@wevu/pixijs/studio'
import { createCinemaTarget, createSkyMap, createSkyRenderer } from '@wevu/pixijs/studio/graphics'

const tau = 2 * Math.PI
const film = [
  { type: 'ssao', radius: 0.22, strength: 1.4 },
  { type: 'bloom', radius: 6, threshold: 0.49, strength: 0.8 },
  { type: 'fxaa' },
] as const

// 用同一幅线性 HDR 全景照亮金属结和远处湖面，极光与落日各烘焙一次。
function lake(dusk: boolean) {
  const width = 512
  const height = 256
  const pixels = new Float32Array(width * height * 3)
  for (let x = 0; x < width; x++) {
    const a = ((x + 0.5) / width - 0.25) * tau
    const ridge = 0.035 + Math.abs(0.048 * Math.sin(a * 11) + 0.026 * Math.sin(a * 27) + 0.012 * Math.cos(a * 81))
    const band = 0.32 + 0.1 * Math.sin(a * 5) + 0.07 * Math.cos(a * 9)
    const curtain = 0.68 + 0.2 * Math.sin(84 * a) + 0.12 * Math.sin(137 * a)
    for (let y = 0; y < height; y++) {
      const latitude = (0.5 - (y + 0.5) / height) * Math.PI
      const water = latitude < -0.045
      const h = water ? -latitude - 0.09 : latitude
      const waves = Math.sin(314 * h + 4 * Math.cos(19 * a))
      const d = Math.hypot(a - 0.49 + (water ? 0.05 * waves : 0), h - 0.26)
      const rim = Math.exp(-Math.abs(h - 0.07) * 8)
      const light = (d < 0.057 ? 8 : 0) + 1.1 * Math.exp(-d * 15)
      const aurora = Math.exp(-Math.abs(h - band) * 15) * curtain
      const star = !water && h > 0.15 && (x * 101 + y * 71 + x * y * 3) % 193 === 0 ? 0.58 : 0
      const reflection = water ? 0.28 + 0.1 * waves : 1
      const j = (y * width + x) * 3
      const above = h > ridge
      pixels[j] = 0.005 + reflection * (above ? light + star + (dusk ? 1.6 * rim + 0.42 * aurora : 0.06 * rim + 0.03 * aurora) : 0.004)
      pixels[j + 1] = 0.01 + reflection * (above ? 0.76 * light + star + (dusk ? 0.44 * rim : 0.25 * rim + 0.92 * aurora) : 0.012)
      pixels[j + 2] = 0.03 + reflection * (above ? 0.39 * light + star + (dusk ? 0.22 * rim + 0.25 * aurora : 0.48 * rim + 0.58 * aurora) : 0.03)
    }
  }
  return createSkyMap({ width, height, pixels })
}

// 沿起伏的圆周扫出圆管；法线的副轴同时垂直于径向和中心线切向。
function braid(): PbrGeometry {
  const columns = 160
  const rows = 24
  const positions = new Float32Array(columns * rows * 3)
  const normals = new Float32Array(positions.length)
  const indices = new Uint16Array(columns * rows * 6)
  let index = 0
  for (let x = 0; x < columns; x++) {
    const a = tau * x / columns
    const c = Math.cos(a)
    const s = Math.sin(a)
    const z = 0.35 * Math.sin(a * 3)
    const dz = 1.05 * Math.cos(a * 3)
    const length = Math.hypot(1, dz)
    for (let y = 0; y < rows; y++) {
      const radial = Math.cos(tau * y / rows)
      const axial = Math.sin(tau * y / rows) / length
      const i = x * rows + y
      const j = ((x + 1) % columns) * rows + y
      normals[3 * i] = c * radial + s * dz * axial
      normals[3 * i + 1] = s * radial - c * dz * axial
      normals[3 * i + 2] = axial
      positions[3 * i] = c + 0.195 * normals[3 * i]!
      positions[3 * i + 1] = s + 0.195 * normals[3 * i + 1]!
      positions[3 * i + 2] = z + 0.195 * axial
      const delta = y + 1 === rows ? 1 - rows : 1
      indices[index++] = i
      indices[index++] = j
      indices[index++] = i + delta
      indices[index++] = j
      indices[index++] = j + delta
      indices[index++] = i + delta
    }
  }
  return { positions, normals, indices }
}

export const sky: Showcase = {
  title: '极光镜结',
  kind: 'webgl',
  actions: ['极光湖', '落日湾', '磨砂面', '仅天光', '柔光', '影棚'],
  create(canvas) {
    const gl = (canvas as unknown as HTMLCanvasElement).getContext('webgl', { depth: true, antialias: true })
    if (!gl) {
      throw new Error('极光镜结需要 WebGL 1')
    }
    gl.viewport(0, 0, canvas.width, canvas.height)
    const night = lake(false)
    const sunset = lake(true)
    const environment = { map: night, strength: 1.6, rotation: 0 }
    const studio: PbrEnvironment = {
      sky: [0.42, 0.67, 1.1],
      horizon: [1.6, 0.53, 0.16],
      ground: [0.12, 0.05, 0.32],
    }
    const geometry = braid()
    const silver = createPbrMesh(geometry, { metallic: 0.96, baseColor: [0.73, 0.99, 0.95] })
    const gold = createPbrMesh(geometry, { metallic: 0.85, baseColor: [0.98, 0.53, 0.18] })
    gold.scale = [0.66, 0.66, 1.3]
    const jade = createPbrMesh(geometry, { metallic: 0.15, roughness: 0.36, baseColor: [0.11, 0.83, 0.67] })
    jade.scale = [0.34, 0.34, 0.45]
    const lights: SkyLight[] = [{ direction: [1, -1, -0.55], color: [0.53, 0.68, 0.92] }]
    const paths = Array.from({ length: 48 }, (_, i) => {
      const position: [number, number, number] = [0, 0, 0]
      const color: PbrVector = i % 2 ? [0.16, 1.35, 1.15] : [2, 0.94, 0.28]
      lights.push(i % 3 ? { position, color } : { position, color, direction: [0, 0, -1], angle: 0.72 })
      return position
    })
    const scene: SkyScene = {
      camera: { position: [0, 0.1, 3.48], target: [0, 0, 0] },
      meshes: [silver, gold, jade],
      environment,
    }
    let renderer: ReturnType<typeof createSkyRenderer> | undefined
    let target: ReturnType<typeof createCinemaTarget> | undefined
    return {
      render(time, action) {
        environment.map = action === 1 ? sunset : night
        environment.rotation = 0.08 * Math.sin(time * 0.35)
        silver.material.roughness = action === 2 ? 0.68 : 0.11
        gold.material.roughness = action === 2 ? 0.8 : 0.24
        silver.rotation[1] = 0.29 * Math.cos(time * 0.55)
        silver.rotation[2] = time * 0.29 + 0.23
        gold.rotation[2] = -time * 0.42 - 0.64
        gold.position[2] = 0.22 * Math.sin(time * 0.46)
        jade.position[0] = 0.09 * Math.cos(time * 0.7)
        jade.position[2] = 0.26 + 0.14 * Math.sin(time)
        jade.rotation[0] = time * 0.82 + 0.48
        jade.rotation[2] = time * 0.25
        for (let i = 0; i < paths.length; i++) {
          const angle = i * 2.4 + time * (i % 2 ? -0.8 : 0.54)
          const radius = 0.68 + (i % 8) * 0.46
          const p = paths[i]!
          p[0] = radius * Math.cos(angle)
          p[1] = radius * Math.sin(angle)
          p[2] = 1.52 + 0.42 * Math.sin(i + time * 0.58)
        }
        scene.lights = action === 3 ? undefined : lights
        scene.environment = action === 5 ? studio : environment
        if (action === 4 || action === 5) {
          target ??= createCinemaTarget(gl, canvas.width, canvas.height)
          target.capture(scene)
          target.present(film)
          return `${action === 5 ? '解析天空' : 'IBL'} · ${lights.length} 灯 · SSAO + Bloom + FXAA`
        }
        renderer ??= createSkyRenderer(gl)
        renderer.render(scene)
        return `IBL · ${scene.lights ? `${lights.length} 灯择 ${renderer.lightLimit}` : '无直射'} · 粗糙 ${silver.material.roughness}`
      },
      dispose() {
        target?.dispose()
        renderer?.dispose()
      },
    }
  },
}
