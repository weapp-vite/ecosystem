import type { PbrGeometry, PbrMesh, PbrScene } from '@wevu/pixijs/studio'
import type { CinemaPass, CinemaTarget } from '@wevu/pixijs/studio/graphics'
import { createPbrMesh, createPbrRenderer } from '@wevu/pixijs/studio'
import { createMeshPicker3D, createRenderTarget3D } from '@wevu/pixijs/studio/3d'

/** 后处理输出直接贴回立体取景屏。常规帧只在 GPU 间传递，点击屏幕才取一个像素。 */
export function viewfinder(gl: WebGLRenderingContext, source: CinemaTarget, look: readonly CinemaPass[]) {
  const face: PbrGeometry = {
    positions: new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
    uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
    indices: new Uint16Array([0, 1, 2, 0, 2, 3]),
  }
  const target = createRenderTarget3D(gl, 256, 192, { depth: false })
  function createRenderer() {
    try {
      return createPbrRenderer(gl)
    }
    catch (error) {
      target.dispose()
      throw error
    }
  }
  const renderer = createRenderer()
  const meshes: PbrMesh[] = []
  const slate = [0.025, 0.055, 0.115] as const
  const mint = [0.15, 0.95, 0.72] as const
  const amber = [1.1, 0.55, 0.11] as const
  function panel(x: number, y: number, z: number, w: number, h: number, baseColor: readonly [number, number, number]) {
    const m = createPbrMesh(face, { baseColor, roughness: 0.78 })
    m.position = [x, y, z]
    m.scale = [w, h, 1]
    meshes.push(m)
    return m
  }
  panel(0, 0, -0.04, 1.89, 1.48, slate)
  panel(0, 0, -0.02, 1.79, 1.35, mint)
  const lcd = panel(0, 0, 0, 1.76, 1.32, [1, 1, 1])
  lcd.material.baseColorMap = target
  for (const a of [-1, 1]) {
    for (const b of [-1, 1]) {
      panel(a * 1.76, b * 1.43, 0, 0.14, 0.028, amber)
      panel(a * 1.88, b * 1.32, 0, 0.025, 0.13, amber)
    }
  }
  for (let i = -8; i <= 8; i++) {
    panel(i * 0.19, -1.59, 0, 0.012, i % 4 ? 0.029 : 0.069, i ? mint : amber)
  }
  const scene: PbrScene = {
    meshes,
    camera: { position: [0.65, 0.21, 3.14], target: [0, -0.08, 0] },
    directional: { color: [3.25, 3.25, 3.25], direction: [0, 0.25, -1] },
    background: [0.063, 0.098, 0.184],
  }
  const picker = createMeshPicker3D(face, lcd)
  const swatch = new Uint8Array(4)
  let status = '点按画面取色'
  const present = () => source.present(look)
  return {
    render() {
      target.render(present)
      renderer.render(scene)
      return `GPU 取景屏 · ${target.width}×${target.height} · ${status}`
    },
    pick(x: number, y: number) {
      const uv = picker.pick(x, y, gl.drawingBufferWidth, gl.drawingBufferHeight, scene.camera)?.uv
      if (!uv) {
        status = '点按画面取色'
        return
      }
      const u = Math.max(0, Math.min(target.width - 1, Math.floor(uv[0] * target.width)))
      const v = Math.max(0, Math.min(target.height - 1, Math.floor(uv[1] * target.height)))
      target.readPixels(u, v, 1, 1, swatch)
      const rgb = swatch[0]! * 65536 + swatch[1]! * 256 + swatch[2]!
      status = `原色 #${rgb.toString(16).padStart(6, '0').toUpperCase()}`
    },
    dispose() {
      renderer.dispose()
      target.dispose()
    },
  }
}
