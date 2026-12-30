import type { ScreenRay } from '../../3d/matrices'
import type { PbrMesh, PbrScene, PbrShadow } from '../light'
import type { SpatialCamera, SpatialEditor, SpatialPose, SpatialScene } from './model'
import { writeScreenRay } from '../../3d/matrices'
import { createPbrMesh } from '../light'
import { createShapeLibrary } from './geometry'
import { intersect } from './intersection'
import { sampleSpatialObject } from './model'

export interface SpatialHit {
  readonly index: number
  /** 相机沿前向轴到最近可见三角形的深度。 */
  readonly depth: number
}

export interface SpatialView {
  /** 采样当前场景和拖动预览。返回借用的 PBR 场景，供同宽高比的渲染器立即绘制。默认显示选框。 */
  sample: (showSelection?: boolean) => PbrScene
  /** 坐标以视口左上角为原点，包含动画和当前预览，不拾取选框。 */
  pick: (x: number, y: number) => SpatialHit | null
  /** 命中时选择并拖动物体，空白处绕原点旋转相机；扩选模式下轻点已选项可取消该项。 */
  begin: (x: number, y: number, extend?: boolean) => void
  move: (x: number, y: number) => void
  /** 提交为一次编辑，传 false 仅丢弃变换预览。 */
  end: (commit?: boolean) => void
}

interface Gesture {
  scene: SpatialScene
  frame: number
  indices: readonly number[]
  toggle: number
  x: number
  y: number
  depth: number
  dx: number
  dy: number
  dz: number
  camera?: SpatialCamera
  moved: boolean
}

/** 共享绘制与拾取的三角网格和相机；无需 WebGL 也能采样、命中测试和编辑。 */
export function createSpatialView(editor: SpatialEditor, width: number, height: number): SpatialView {
  if (!(width > 0 && height > 0 && Number.isFinite(width + height))) {
    throw new RangeError('Invalid spatial viewport')
  }
  const shape = createShapeLibrary()
  const objects: PbrMesh[] = []
  const markers: PbrMesh[] = []
  const meshes: PbrMesh[] = []
  const position: [number, number, number] = [0, 0, 0]
  const sun: [number, number, number] = [0, 0, 0]
  const color: [number, number, number] = [0, 0, 0]
  const shadow: PbrShadow = { light: 'directional', center: [0, 0, 0], radius: 5, bias: 0.002 }
  const output: PbrScene = {
    meshes,
    camera: { position, target: [0, 0, 0] },
    directional: { direction: sun, color },
    environment: { sky: [0.36, 0.55, 0.85], horizon: [1.5, 2.1, 2.8], ground: [0.12, 0.1, 0.22] },
    background: [0.043, 0.073, 0.15],
  }
  const pose: SpatialPose = [0, 0, 0, 0, 0, 0, 1, 1, 1]
  const model = new Float32Array(16)
  const projection = new Float64Array(16)
  const local = new Float64Array(6)
  let ray: ScreenRay | undefined
  let gesture: Gesture | undefined
  function active() {
    if (gesture && (gesture.scene !== editor.scene || gesture.indices !== editor.indices || gesture.frame !== editor.frame)) {
      gesture = undefined
    }
    return gesture
  }
  function sample(showSelection = true) {
    const drag = active()
    const { yaw, pitch, distance } = drag?.camera ?? editor.scene.camera
    const radius = distance * Math.cos(pitch)
    position[0] = radius * Math.sin(yaw)
    position[1] = distance * Math.sin(pitch)
    position[2] = radius * Math.cos(yaw)
    const { azimuth, intensity, shadows } = editor.scene.light
    sun[0] = -Math.sin(azimuth)
    sun[1] = -1.35
    sun[2] = -Math.cos(azimuth)
    color[0] = intensity
    color[1] = intensity * 0.94
    color[2] = intensity * 0.82
    output.shadow = shadows ? shadow : undefined
    const items = editor.scene.objects
    let count = items.length
    for (let i = 0; i < items.length; i++) {
      const item = items[i]!
      const geometry = shape(item.shape)
      const mesh = objects[i] ??= createPbrMesh(geometry)
      mesh.geometry = geometry
      mesh.material = item.material
      sampleSpatialObject(item, editor.frame, pose)
      const selected = editor.indices.includes(i)
      if (selected && drag?.depth) {
        pose[0] += drag.dx
        pose[1] += drag.dy
        pose[2] += drag.dz
      }
      for (let j = 0; j < 3; j++) {
        mesh.position[j] = pose[j]!
        mesh.rotation[j] = pose[j + 3]!
        mesh.scale[j] = pose[j + 6]!
      }
      meshes[i] = mesh
      if (selected && showSelection) {
        const mark = markers[i] ??= createPbrMesh(shape('marker'), { baseColor: [3, 1.65, 0.32], roughness: 0.7 })
        mark.castShadow = mark.receiveShadow = false
        mark.position = mesh.position
        mark.rotation = mesh.rotation
        mark.scale[0] = mesh.scale[0]
        mark.scale[1] = mesh.scale[1]
        mark.scale[2] = mesh.scale[2] * (item.shape === 'ring' ? 0.16 : 1)
        meshes[count++] = mark
      }
    }
    meshes.length = count
    return output
  }
  function pick(x: number, y: number) {
    if (!(x >= 0 && x < width && y >= 0 && y < height)) {
      return null
    }
    ray = writeScreenRay(ray, projection, width, height, x, y, sample(false).camera)
    let index = -1
    let depth = ray.far
    const items = editor.scene.objects
    for (let i = 0; i < items.length; i++) {
      const t = intersect(ray, objects[i]!, shape(items[i]!.shape), model, local, depth)
      if (t < depth) {
        index = i
        depth = t
      }
    }
    return index < 0 ? null : { index, depth }
  }
  return {
    sample,
    pick,
    begin(x, y, extend = false) {
      gesture = undefined
      if (!(x >= 0 && x < width && y >= 0 && y < height)) {
        return
      }
      const hit = pick(x, y)
      let toggle = -1
      if (hit) {
        if (extend && editor.indices.includes(hit.index)) {
          toggle = hit.index
        }
        else {
          editor.select(hit.index, extend)
        }
      }
      const { scene, frame, indices } = editor
      gesture = { x, y, scene, frame, indices, toggle, depth: hit?.depth ?? 0, dx: 0, dy: 0, dz: 0, moved: false }
    },
    move(x, y) {
      const g = active()
      if (!g || !Number.isFinite(x + y)) {
        return
      }
      const u = x - g.x
      const v = y - g.y
      if (!g.moved && u * u + v * v < 4) {
        return
      }
      g.moved = true
      if (!g.depth) {
        const { yaw, pitch, distance } = g.scene.camera
        g.camera = { yaw: yaw - u * Math.PI / width, pitch: Math.max(-Math.PI / 2, Math.min(Math.PI / 2, pitch + v * Math.PI / height)), distance }
        return
      }
      // 保持触点而非物体中心的相机深度，斜视或从物体边缘拖拽也不会跳到指尖。
      ray = writeScreenRay(ray, projection, width, height, g.x, g.y, output.camera)
      const { dx, dy, dz } = ray
      writeScreenRay(ray, projection, width, height, x, y, output.camera)
      g.dx = (ray.dx - dx) * g.depth
      g.dy = (ray.dy - dy) * g.depth
      g.dz = (ray.dz - dz) * g.depth
    },
    end(commit = true) {
      const g = active()
      gesture = undefined
      if (!g || !commit) {
        return
      }
      if (!g.moved && g.toggle >= 0) {
        editor.select(g.toggle, true)
      }
      else if (g.camera) {
        editor.setCamera(g.camera)
      }
      else if (g.dx || g.dy || g.dz) {
        sampleSpatialObject(editor.selected!, editor.frame, pose)
        pose[0] += g.dx
        pose[1] += g.dy
        pose[2] += g.dz
        editor.setKey(pose)
      }
    },
  }
}
