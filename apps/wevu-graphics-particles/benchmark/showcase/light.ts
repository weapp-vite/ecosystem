import type { PbrEnvironment, PbrGeometry, PbrScene, PbrTexture } from '@wevu/pixijs/studio'
import type { Showcase } from './contract'
import { createPbrMesh, createPbrRenderer } from '@wevu/pixijs/studio'

const tau = Math.PI * 2

// 球面与轨道用同一张参数网格；经线接缝重复顶点，避免插值横穿整张纹理。
export function revolved(ring: boolean): PbrGeometry {
  const columns = ring ? 112 : 72
  const rows = ring ? 12 : 44
  const count = (columns + 1) * (rows + 1)
  const positions = new Float32Array(count * 3)
  const normals = new Float32Array(count * 3)
  const uvs = new Float32Array(count * 2)
  const indices = new Uint16Array(columns * rows * 6)
  let index = 0
  for (let y = 0; y <= rows; y++) {
    const v = y / rows
    const polar = ring ? v * tau : (v - 0.5) * Math.PI
    const ny = Math.sin(polar)
    const radius = Math.cos(polar)
    for (let x = 0; x <= columns; x++) {
      const u = x / columns
      const c = Math.cos(u * tau)
      const s = Math.sin(u * tau)
      const i = y * (columns + 1) + x
      uvs[i * 2] = u
      uvs[i * 2 + 1] = v
      normals[i * 3] = radius * c
      normals[i * 3 + 1] = ny
      normals[i * 3 + 2] = radius * s
      const r = ring ? 1.48 + 0.034 * radius : radius
      positions[i * 3] = r * c
      positions[i * 3 + 1] = ring ? 0.034 * ny : ny
      positions[i * 3 + 2] = r * s
      if (x < columns && y < rows) {
        const j = i + columns + 1
        indices[index++] = i
        indices[index++] = j
        indices[index++] = i + 1
        indices[index++] = j
        indices[index++] = j + 1
        indices[index++] = i + 1
      }
    }
  }
  return { positions, normals, uvs, indices }
}

function texture(width: number, height: number): PbrTexture {
  return { width, height, pixels: new Uint8Array(width * height * 4).fill(255) }
}

function engraving() {
  const normalMap = texture(256, 128)
  const metallicMap = texture(256, 128)
  const roughnessMap = texture(256, 128)
  for (let y = 0; y < 128; y++) {
    for (let x = 0; x < 256; x++) {
      const offset = 4 * (x + 256 * y)
      const u = tau * x / 256
      const stripe = Math.abs(y - 64 + 9 * Math.sin(3 * u))
      const groove = Math.abs(stripe - 7)
      normalMap.pixels[offset] = 128 + 3 * Math.sin(12 * u)
      normalMap.pixels[offset + 1] = 128 + (groove < 2 ? 25 : 3) * Math.sin(stripe)
      metallicMap.pixels[offset] = groove < 1.2 ? 64 : 255
      roughnessMap.pixels[offset] = stripe < 6 ? 255 : 136
    }
  }
  return { normalMap, metallicMap, roughnessMap }
}

function nightMaps() {
  const lamps = texture(256, 128)
  const ambient = texture(256, 128)
  for (let y = 0; y < 128; y++) {
    for (let x = 0; x < 256; x++) {
      const index = 4 * (y * 256 + x)
      const angle = x * tau / 256
      const stripe = Math.abs(y - 64 + 9 * Math.sin(3 * angle))
      const lamp = Math.abs(stripe - 7) < 1.35 || (stripe < 4 && x % 12 < 5)
      lamps.pixels.fill(lamp ? 255 : 0, index, index + 3)
      // 模拟凹槽里的间接光遮蔽。直射和自发光不受 R 通道影响。
      ambient.pixels[index] = 255 * Math.min(1, Math.max(0, stripe - 9) / 13)
    }
  }
  return { lamps, ambient }
}

export function platform() {
  const map = texture(256, 256)
  for (let y = 0; y < 256; y++) {
    for (let x = 0; x < 256; x++) {
      const distance = Math.hypot(x - 128, y - 128)
      const line = Math.abs(distance - 40) < 0.7 || Math.abs(distance - 44) < 0.45
      const grid = x % 16 === 0 || y % 16 === 0
      const brightness = Math.max(0, 1 - distance / 120) * (line ? 1.9 : grid ? 1.16 : 1)
      const offset = (y * 256 + x) * 4
      map.pixels[offset] = 12 + brightness * 51
      map.pixels[offset + 1] = 20 + brightness * 94
      map.pixels[offset + 2] = 34 + brightness * 125
    }
  }
  const floor = createPbrMesh({
    positions: new Float32Array([-6, 0, -6, -6, 0, 6, 6, 0, 6, 6, 0, -6]),
    normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]),
    uvs: new Float32Array([0, 0, 0, 1, 1, 1, 1, 0]),
    indices: new Uint16Array([0, 1, 2, 0, 2, 3]),
  }, { baseColorMap: map, roughness: 0.84 })
  floor.castShadow = false
  return floor
}

const polarSky: PbrEnvironment = { sky: [0.24, 0.52, 0.85], horizon: [1.4, 2.7, 3.8], ground: [0.045, 0.11, 0.21] }
const sunset: PbrEnvironment = { sky: [1.6, 0.43, 0.17], horizon: [5, 1.8, 0.62], ground: [0.32, 0.08, 0.28] }

export const light: Showcase = {
  title: '星环光影',
  kind: 'webgl',
  actions: ['镜面金属', '磨砂陶瓷', '暮色环境', '关闭投影', '自发光', '遮蔽'],
  create(canvas) {
    const gl = (canvas as unknown as HTMLCanvasElement).getContext('webgl', { depth: true, antialias: true })
    if (!gl) {
      throw new Error('星环光影需要 WebGL 1')
    }
    gl.viewport(0, 0, canvas.width, canvas.height)
    const sphere = revolved(false)
    let maps: ReturnType<typeof nightMaps> | undefined
    const glow = [4.5, 1.45, 0.18] as const
    const hero = createPbrMesh(sphere, { ...engraving(), baseColor: [0.67, 0.94, 1] })
    const brass = { baseColor: [1, 0.46, 0.09], metallic: 0.84, roughness: 0.25 } as const
    const orbit = createPbrMesh(revolved(true), brass)
    orbit.rotation[0] = 0.24
    const satellite = createPbrMesh(sphere, brass)
    satellite.scale = [0.42, 0.42, 0.42]
    satellite.position = [-1.69, 0.42, 0.88]
    const pearl = createPbrMesh(sphere, { baseColor: [0.065, 0.63, 0.53], roughness: 0.77 })
    pearl.scale = [0.55, 0.55, 0.55]
    pearl.position = [1.74, 0.55, -0.64]
    const direction: [number, number, number] = [1, -1, 0.53]
    const shadow = { light: 'directional', center: [0, 0.6, 0], radius: 4.5, bias: 0.002 } as const
    const scene: PbrScene = {
      camera: { position: [0, 2.86, 4.1], target: [0, 0.94, 0] },
      meshes: [hero, orbit, satellite, pearl, platform()],
      directional: { direction, color: [4.6, 4.85, 5.2] },
      spot: { position: [1.8, 3.8, 2], direction: [-1.8, -2.8, -2], angle: 0.64, color: [24, 16, 8] },
      background: [16 / 255, 25 / 255, 47 / 255],
    }
    const renderer = createPbrRenderer(gl)
    return {
      render(time, action) {
        if (action >= 4) {
          maps ??= nightMaps()
        }
        hero.material.emissiveMap = action === 4 ? maps!.lamps : undefined
        hero.material.emissive = action === 4 ? glow : undefined
        hero.material.occlusionMap = action === 5 ? maps!.ambient : undefined
        const rough = action === 1
        hero.material.metallic = rough ? 0.02 : 0.98
        hero.material.roughness = rough ? 1 : 0.23
        hero.position[1] = 1.38 + 0.12 * Math.sin(time * 1.7)
        hero.rotation[1] = time * 0.36
        orbit.position[1] = hero.position[1]
        orbit.rotation[2] = -0.39 + 0.14 * Math.sin(time * 0.95)
        direction[0] = 0.92 * Math.cos(time * 0.76)
        direction[2] = 0.52 + 0.43 * Math.sin(time * 0.76)
        scene.environment = action === 2 ? sunset : polarSky
        scene.shadow = action === 3 ? undefined : shadow
        renderer.render(scene)
        if (action >= 4) {
          return action === 4 ? '自发光 · sRGB 纹理 × 线性辐射' : '环境遮蔽 · 凹槽变暗，保留直射光'
        }
        return `金属度 ${hero.material.metallic} · 粗糙度 ${hero.material.roughness} · ${scene.shadow ? '512² 阴影' : '无投影'}`
      },
      dispose: renderer.dispose,
    }
  },
}
