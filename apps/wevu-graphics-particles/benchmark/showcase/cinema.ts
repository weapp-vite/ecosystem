import type { PbrGeometry, PbrMaterial, PbrMesh, PbrScene } from '@wevu/pixijs/studio'
import type { CinemaPass } from '@wevu/pixijs/studio/graphics'
import type { Showcase } from './contract'
import { createPbrMesh } from '@wevu/pixijs/studio'
import { createCinemaTarget } from '@wevu/pixijs/studio/graphics'
import { viewfinder } from './viewfinder'

// 上下底与每一侧独立法线，让灯塔的折面在旋转灯光下保留棱线。
function prism(sides: number, top = 1): PbrGeometry {
  const positions: number[] = []
  const normals: number[] = []
  const step = Math.PI * 2 / sides
  const slope = (1 - top) * Math.cos(step / 2)
  const length = Math.hypot(1, slope)
  for (let i = 0; i < sides; i++) {
    const a = i * step
    const b = a + step
    const x = Math.cos(a)
    const z = Math.sin(a)
    const u = Math.cos(b)
    const v = Math.sin(b)
    positions.push(x, 0, z, u, 0, v, top * x, 1, top * z, top * x, 1, top * z, u, 0, v, top * u, 1, top * v)
    for (let j = 0; j < 6; j++) {
      normals.push(Math.cos(a + step / 2) / length, slope / length, Math.sin(a + step / 2) / length)
    }
    positions.push(0, 0, 0, x, 0, z, u, 0, v, 0, 1, 0, top * u, 1, top * v, top * x, 1, top * z)
    normals.push(0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0)
  }
  return { positions: new Float32Array(positions), normals: new Float32Array(normals) }
}

const occlusion: CinemaPass = { type: 'ssao', radius: 0.7, strength: 4.6 }
const bloom: CinemaPass = { type: 'bloom', threshold: 0.72, radius: 12, strength: 1.12 }
const smooth: CinemaPass = { type: 'fxaa' }
const looks: CinemaPass[][] = [
  [occlusion, { type: 'dof', focus: 5.7, range: 2.45, radius: 4.5 }, bloom, smooth],
  [occlusion, { type: 'dof', focus: 3.8, range: 2.1, radius: 6 }, bloom, smooth],
  [occlusion],
  [],
]
const captions = ['辉光 · FXAA · 景深 5.7 · SSAO', '近灯对焦 · 景深 3.8', 'SSAO · 半径 0.7', '未加后处理']

export const cinema: Showcase = {
  title: '灯塔镜头',
  kind: 'webgl',
  actions: ['电影镜头', '焦点前移', '环境遮蔽', '原始画面', '取景屏'],
  create(canvas) {
    const gl = (canvas as unknown as HTMLCanvasElement).getContext('webgl', { antialias: false, depth: true })
    if (!gl) {
      throw new Error('灯塔镜头需要 WebGL')
    }
    gl.viewport(0, 0, canvas.width, canvas.height)
    const meshes: PbrMesh[] = []
    const column = prism(12)
    const tower = prism(12, 0.68)
    const roof = prism(12, 0.13)
    const rock = prism(6, 0.78)
    const slate: PbrMaterial = { baseColor: [0.035, 0.105, 0.18], roughness: 0.64 }
    const jade: PbrMaterial = { baseColor: [0.04, 0.64, 0.51], metallic: 0.28, roughness: 0.31 }
    const brass: PbrMaterial = { baseColor: [1, 0.49, 0.12], metallic: 0.69, roughness: 0.27 }
    const lens: PbrMaterial = { baseColor: [8, 3.4, 0.48], roughness: 0.27 }
    const porcelain: PbrMaterial = { baseColor: [0.76, 0.91, 0.92], roughness: 0.46 }
    function piece(geometry: PbrGeometry, material: PbrMaterial, x: number, y: number, z: number, radius: number, height: number) {
      const mesh = createPbrMesh(geometry, material)
      mesh.position = [x, y, z]
      mesh.scale = [radius, height, radius]
      meshes.push(mesh)
      return mesh
    }
    piece(column, { baseColor: [0.006, 0.038, 0.082], metallic: 0.52, roughness: 0.45 }, 0, -0.3, 0, 10, 0.3)
    const bars: { mesh: PbrMesh, x: number, z: number, radius: number, phase: number }[] = []
    function beacon(x: number, z: number, s: number) {
      function layer(shape: PbrGeometry, material: PbrMaterial, y: number, r: number, h: number) {
        return piece(shape, material, x, y * s, z, r * s, h * s)
      }
      layer(rock, slate, -0.04, 1.4, 0.34)
      layer(column, jade, 0.3, 0.95, 0.1)
      layer(column, slate, 0.4, 0.88, 0.21)
      layer(tower, porcelain, 0.61, 0.71, 0.94)
      layer(tower, jade, 1.55, 0.5, 0.91)
      layer(column, brass, 2.46, 0.62, 0.08)
      layer(column, slate, 2.54, 0.68, 0.12)
      layer(column, lens, 2.66, 0.38, 0.72)
      for (let i = 0; i < 6; i++) {
        const mesh = layer(column, slate, 2.66, 0.039, 0.72)
        bars.push({ mesh, x, z, radius: s * 0.47, phase: i * Math.PI / 3 })
      }
      layer(column, brass, 3.38, 0.55, 0.08)
      layer(roof, jade, 3.46, 0.68, 0.5)
      layer(column, brass, 3.96, 0.055, 0.22)
    }
    beacon(-0.65, 0, 1)
    beacon(1.64, 2.42, 0.46)
    beacon(3.26, -3.3, 0.89)
    const buoy = piece(rock, jade, -2.02, 0, 2, 0.37, 0.28)
    const cap = piece(roof, brass, -2.02, 0, 2, 0.29, 0.31)
    const marker = piece(column, lens, -2.02, 0, 2, 0.055, 0.12)
    for (let i = 0; i < 14; i++) {
      const x = -5.5 + i * 0.81
      const height = 0.65 + 0.46 * Math.cos(i * 1.41)
      piece(rock, slate, x, -0.03, -4.9 + Math.sin(i), 0.78, height)
      piece(rock, jade, x, height - 0.03, -4.9 + Math.sin(i), 0.61, 0.06)
    }
    const direction: [number, number, number] = [0, -1, -0.65]
    const scene: PbrScene = {
      meshes,
      camera: { position: [0, 3.1, 6], target: [0, 1.65, 0] },
      background: [16 / 255, 25 / 255, 47 / 255],
      directional: { direction, color: [2.45, 2.6, 3.1] },
      environment: { sky: [0.18, 0.41, 0.58], horizon: [0.58, 0.7, 0.84], ground: [0.16, 0.14, 0.2] },
      spot: { position: [-0.65, 2.83, 0.58], direction: [0, -1, 0.09], color: [6, 2.8, 0.74], angle: 0.83 },
    }
    const target = createCinemaTarget(gl, canvas.width, canvas.height)
    let screen: ReturnType<typeof viewfinder> | undefined
    return {
      pick(x, y) {
        screen?.pick(x, y)
      },
      reset() {
        screen?.dispose()
        screen = undefined
      },
      render(time, action) {
        direction[0] = 0.71 * Math.cos(time * 0.68)
        buoy.position[1] = -0.07 + 0.054 * Math.sin(time * 2)
        cap.position[1] = buoy.position[1] + 0.28
        marker.position[1] = cap.position[1] + 0.31
        for (const bar of bars) {
          const angle = bar.phase + time * 0.52
          bar.mesh.position[0] = bar.x + Math.cos(angle) * bar.radius
          bar.mesh.position[2] = bar.z + Math.sin(angle) * bar.radius
        }
        target.capture(scene)
        if (action === 4) {
          screen ??= viewfinder(gl, target, looks[0]!)
          return screen.render()
        }
        target.present(looks[action]!)
        return captions[action]!
      },
      dispose() {
        screen?.dispose()
        target.dispose()
      },
    }
  },
}
