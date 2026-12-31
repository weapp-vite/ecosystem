import type { CanvasRenderer3D, Mesh3D, WorldPlane3D } from '@wevu/pixijs/3d'
import type { createHarbor } from './harbor'
import { docks, floor, hammerRadius, pivot, reach, side } from './harbor'
import { shadedBox } from './projected'

type Renderer = Pick<CanvasRenderer3D, 'createMesh' | 'resize' | 'dispose' | 'render' | 'unprojectToPlane'> & { markSolid?: (m: Mesh3D) => void }
const plane: WorldPlane3D = { point: [0, 0, 0], normal: [0, 0, 1] }

function rgb(color: number) {
  return [color >> 16, color >> 8 & 255, color & 255].map(n => n / 255)
}

function block(color: number) {
  return shadedBox(rgb(color), 0.58, 0.84, 0.44)
}

function panel(v: number[], x: number, y: number, w: number, h: number, z: number, color: number, tilt = 0) {
  const tint = rgb(color)
  for (const i of [0, 1, 2, 0, 2, 3]) {
    const u = i === 0 || i === 3 ? -0.5 : 0.5
    const t = i < 2 ? -0.5 : 0.5
    v.push(x + u * w + t * tilt, y + t * h, z, ...tint)
  }
}

function cargo(gold: boolean) {
  const v = [...block(gold ? 0xFFB939 : 0x407F9A)]
  panel(v, 0, 0, 0.81, 0.8, 0.501, gold ? 0xCC691A : 0x1E4765)
  if (gold) {
    for (const y of [-0.29, 0.29]) {
      const x = Math.sign(y) * 0.29
      v.push(-x, 0, 0.51, 1, 0.91, 0.53, x, 0, 0.51, 1, 0.97, 0.7, 0, y, 0.51, 1, 1, 0.85)
    }
  }
  else {
    for (const i of [-1, 1]) {
      panel(v, 0, 0, 0.12, 0.73, 0.51, 0x63A6B5, i * 0.71)
    }
  }
  return new Float32Array(v)
}

function hammer() {
  const v: number[] = []
  function point(i: number, j: number) {
    const a = i * Math.PI / 8
    const b = j * Math.PI / 10
    const x = Math.cos(a) * Math.cos(b)
    const y = Math.sin(b)
    const z = Math.sin(a) * Math.cos(b)
    const light = 0.62 + 0.38 * Math.max(0, -0.5 * x + 0.65 * y + 0.57 * z)
    const tint = rgb(j === 0 ? 0xFFF2B6 : 0xFF552B)
    v.push(x, y, z, ...tint.map(n => n * light))
  }
  for (let j = -5; j < 5; j++) {
    for (let i = 0; i < 16; i++) {
      point(i, j)
      point(i, j + 1)
      point(i + 1, j + 1)
      point(i, j)
      point(i + 1, j + 1)
      point(i + 1, j)
    }
  }
  return new Float32Array(v)
}

export function createHarborScene(renderer: Renderer, game: ReturnType<typeof createHarbor>) {
  const meshes: Mesh3D[] = []
  function make(v: Float32Array, x: number, y: number, z: number, w = 1, h = w, depth = w) {
    const mesh = renderer.createMesh(v)
    renderer.markSolid?.(mesh)
    mesh.position = [x, y, z]
    mesh.scale = [w, h, depth]
    meshes.push(mesh)
    return mesh
  }
  const sky: number[] = []
  for (let i = 1; i < 110; i++) {
    const size = i % 8 ? 0.015 : 0.034
    panel(sky, Math.sin(i * 41) * 3.7, Math.cos(i * 29) * 4.6, size, size, -3, i % 8 ? 0x607698 : 0xB4CFE3)
  }
  for (let i = -8; i <= 8; i++) {
    const h = 1.8 + Math.sin(i * 37) * 0.66
    panel(sky, i * 0.47, -4.6 + h / 2, 0.45, h, -2.9, 0x1C304A)
    panel(sky, i * 0.47, -4.8 + h, 0.23, 0.044, -2.85, 0x41617A)
  }
  make(new Float32Array(sky), 0, 0, 0)
  const dock = [...block(0x29405D)]
  for (let i = -5; i <= 5; i++) {
    panel(dock, i * 0.085, 0, 0.04, 0.56, 0.51, 0xFFD171, 0.033)
  }
  make(new Float32Array(dock), 1, floor - 0.15, 0, 2.1, 0.3, 1.38)
  make(block(0x6192AE), 0, 2.08, -0.09, 3.65, 0.12, 0.15)
  make(block(0x6398AF), 0, 1.88, 0, 0.12, 0.4, 0.14)
  const cable = make(block(0xD1E5DA), 0, 0, 0, 0.034, reach, 0.034)
  make(block(0xFFB847), 0, pivot[1], 0.05, 0.28, 0.25, 0.24)
  const fixed = meshes.slice(1)
  const centers = fixed.map(m => m.position[0])
  const ordinary = cargo(false)
  const capacity = Math.max(...docks.map(d => d.columns.reduce((sum, n) => sum + n, 0)))
  const boxes = Array.from({ length: capacity }, (_, i) => make(i ? ordinary : cargo(true), 0, 0, 0, side * 0.96))
  const ball = make(hammer(), 0, 0, 0, hammerRadius)
  const out: [number, number, number] = [0, 0, 0]
  return {
    resize: renderer.resize,
    dispose: renderer.dispose,
    locate(x: number, y: number) {
      return renderer.unprojectToPlane(x, y, plane, undefined, out)
    },
    render() {
      // 金箱被击飞时只平移前景，避免结算瞬间目标跑出视口。
      const shift = Math.max(0, game.target.position[0] - 1.97)
      for (let i = 0; i < fixed.length; i++) {
        fixed[i]!.position[0] = centers[i]! - shift
      }
      for (let i = 0; i < boxes.length; i++) {
        const mesh = boxes[i]!
        const body = game.crates[game.crates.length - 1 - i]
        mesh.visible = !!body && body.position[1] > -3.5
        if (mesh.visible && body) {
          for (let k = 0; k < 3; k++) {
            mesh.position[k] = body.position[k]!
            mesh.rotation[k] = body.rotation[k]!
          }
          mesh.position[0] -= shift
        }
      }
      const p = game.hammer.position
      for (let k = 0; k < 3; k++) {
        ball.position[k] = p[k]!
        ball.rotation[k] = game.hammer.rotation[k]!
        cable.position[k] = (p[k]! + pivot[k]!) / 2
      }
      ball.position[0] -= shift
      cable.position[0] -= shift
      cable.rotation[2] = Math.atan2(p[0], pivot[1] - p[1])
      cable.rotation[0] = -Math.asin(Math.min(1, Math.max(-1, p[2] / reach)))
      renderer.render(meshes)
    },
  }
}
