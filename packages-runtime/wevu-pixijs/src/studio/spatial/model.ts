import type { StudioEase } from '../editor'
import type { PbrVector } from '../light'
import { createVectorKeyframeTrack } from '../../keyframeTrack'

/** 世界坐标、依次绕 XYZ 旋转的弧度、三个局部轴的正缩放。角度不取模，支持多圈动画。 */
export type SpatialPose = [x: number, y: number, z: number, rx: number, ry: number, rz: number, sx: number, sy: number, sz: number]
/** 各形状以原点为中心，单位直径或边长；圆环位于 XY 面，圆柱沿 Y 轴。 */
export type SpatialShape = 'box' | 'sphere' | 'ring' | 'cylinder'
export interface SpatialKey {
  readonly frame: number
  readonly pose: Readonly<SpatialPose>
  readonly ease: StudioEase
}
export interface SpatialMaterial {
  /** 线性 RGB，分量范围 0–1。 */
  readonly baseColor: PbrVector
  readonly metallic: number
  readonly roughness: number
}
export interface SpatialObject {
  readonly id: number
  readonly name: string
  readonly shape: SpatialShape
  readonly material: SpatialMaterial
  readonly keys: readonly SpatialKey[]
}
/** 绕原点的相机；方位角从 +Z 向 +X 增加，俯仰角以地平线为零，均为弧度。 */
export interface SpatialCamera {
  readonly yaw: number
  readonly pitch: number
  readonly distance: number
}
export interface SpatialLight {
  readonly azimuth: number
  readonly intensity: number
  readonly shadows: boolean
}
/** 动画范围含首尾帧；每个物体必须有第 0 帧，后续帧号严格递增。 */
export interface SpatialScene {
  readonly version: 1
  readonly fps: number
  readonly lastFrame: number
  readonly objects: readonly SpatialObject[]
  readonly camera: SpatialCamera
  readonly light: SpatialLight
}

const shapes: SpatialShape[] = ['box', 'sphere', 'ring', 'cylinder']
const maxObjects = 32
const maxKeys = 64
const ease = {
  smooth: (t: number) => t * t * (3 - 2 * t),
  linear: (t: number) => t,
  hold: () => 0,
}
const tracks = new WeakMap<readonly SpatialKey[], (t: number, out: SpatialPose) => SpatialPose>()

function check(ok: unknown, field: string): asserts ok {
  if (!ok) {
    throw new RangeError(`Invalid spatial ${field}`)
  }
}

function within(n: number, low: number, high: number) {
  return Number.isFinite(n) && n >= low && n <= high
}

function cameraCopy(camera: SpatialCamera) {
  check(camera && within(camera.yaw, -1e6, 1e6) && within(camera.pitch, -Math.PI / 2, Math.PI / 2)
    && within(camera.distance, 0.25, 500), 'camera')
  const { yaw, pitch, distance } = camera
  return Object.freeze({ yaw, pitch, distance })
}

function lightCopy(light: SpatialLight) {
  check(light && within(light.azimuth, -1e6, 1e6) && within(light.intensity, 0, 100) && typeof light.shadows === 'boolean', 'light')
  const { azimuth, intensity, shadows } = light
  return Object.freeze({ azimuth, intensity, shadows })
}

function materialCopy(material: SpatialMaterial): SpatialMaterial {
  check(material && within(material.metallic, 0, 1) && within(material.roughness, 0, 1), 'material')
  const { baseColor, metallic, roughness } = material
  check(Array.isArray(baseColor) && baseColor.length === 3 && within(baseColor[0], 0, 1)
    && within(baseColor[1], 0, 1) && within(baseColor[2], 0, 1), 'color')
  return Object.freeze({ baseColor: Object.freeze([baseColor[0], baseColor[1], baseColor[2]] as const), metallic, roughness })
}

function keyCopy({ frame, pose, ease }: SpatialKey): SpatialKey {
  check(ease === 'linear' || ease === 'smooth' || ease === 'hold', 'easing')
  check(Array.isArray(pose) && pose.length === 9, 'pose')
  for (let i = 0; i < 9; i++) {
    check(i < 3 ? within(pose[i]!, -200, 200) : i < 6 ? within(pose[i]!, -1e6, 1e6) : within(pose[i]!, 0.01, 100), 'transform')
  }
  return Object.freeze({ frame, pose: Object.freeze([...pose] as SpatialPose), ease })
}

function freezeObject({ id, name, shape, material, keys }: SpatialObject): SpatialObject {
  check(Number.isSafeInteger(id) && id > 0 && typeof name === 'string' && name.length <= 40 && name.trim()
    && shapes.includes(shape), 'object')
  check(keys.length <= maxKeys && keys[0]?.frame === 0, 'key count or first frame')
  return Object.freeze({ id, name, shape, material, keys: Object.freeze(keys) })
}

function sceneCopy(input: SpatialScene): SpatialScene {
  check(input?.version === 1 && Array.isArray(input.objects) && input.objects.length <= maxObjects, 'scene version or object count')
  const { fps, lastFrame } = input
  check(Number.isInteger(fps) && within(fps, 1, 120) && Number.isInteger(lastFrame) && within(lastFrame, 1, 36000), 'timeline')
  const camera = cameraCopy(input.camera)
  const light = lightCopy(input.light)
  const ids = new Set<number>()
  const objects = Array.from(input.objects, (item: SpatialObject) => {
    check(item && !ids.has(item.id) && Array.isArray(item.keys) && item.keys.length <= maxKeys, 'object id or keys')
    ids.add(item.id)
    let previous = -1
    const keys = Array.from(item.keys, (key: SpatialKey) => {
      check(key && Number.isInteger(key.frame) && key.frame > previous && key.frame <= lastFrame, 'frame order')
      previous = key.frame
      return keyCopy(key)
    })
    return freezeObject({ ...item, material: materialCopy(item.material), keys })
  })
  return Object.freeze({ version: 1, fps, lastFrame, camera, light, objects: Object.freeze(objects) })
}

/** 写入指定帧的变换；支持小数帧，区间外保持端点姿态。 */
export function sampleSpatialObject(object: SpatialObject, frame: number, out: SpatialPose): SpatialPose {
  const keys = object.keys
  const end = keys[keys.length - 1]!.frame || 1
  let track = tracks.get(keys)
  if (!track) {
    track = createVectorKeyframeTrack(keys.map(k => ({ at: k.frame / end, value: k.pose, ease: ease[k.ease] })))
    if (Object.isFrozen(keys)) {
      tracks.set(keys, track)
    }
  }
  return track(Math.min(1, Math.max(0, frame / end)), out)
}

interface Snapshot {
  scene: SpatialScene
  frame: number
  indices: readonly number[]
}

function selection(i: number): readonly number[] {
  return Object.freeze(i < 0 ? [] : [i])
}

export interface SpatialEditor {
  readonly scene: SpatialScene
  readonly frame: number
  readonly indices: readonly number[]
  readonly index: number
  readonly selected: SpatialObject | undefined
  readonly canUndo: boolean
  readonly canRedo: boolean
  undo: () => boolean
  redo: () => boolean
  seek: (at: number) => void
  /** -1 清空选择；扩选时切换指定物体，最后选入的物体作为主项。 */
  select: (index: number, extend?: boolean) => void
  add: (name: string, shape: SpatialShape, material: SpatialMaterial, pose: Readonly<SpatialPose>) => void
  remove: () => void
  setCamera: (change: Partial<SpatialCamera>) => void
  setLight: (change: Partial<SpatialLight>) => void
  setMaterial: (change: Partial<SpatialMaterial>) => void
  /** 多选时以主项为准，对其余物体应用相同位移、角度增量和局部缩放倍率。一次操作只产生一条历史。 */
  setKey: (pose: Readonly<SpatialPose>, mode?: StudioEase) => void
  deleteKey: () => boolean
  /** 将选中轨道上当前帧已有的关键帧一起移到空帧；冲突时不修改任何轨道或历史。 */
  moveKey: (at: number) => boolean
  exportScene: () => string
  /** 先完整校验再替换；无效输入不影响场景、选择、帧或重做栈。成功后定位至第 0 帧。 */
  importScene: (json: string) => void
}

/** 最多 32 个物体，每个物体 64 个关键帧。保留最近 40 次编辑，切换选择与播放头不占用历史。 */
export function createSpatialEditor(initial: SpatialScene = {
  version: 1,
  fps: 30,
  lastFrame: 120,
  objects: [],
  camera: { yaw: 0, pitch: 0, distance: 5 },
  light: { azimuth: -0.8, intensity: 4, shadows: true },
}): SpatialEditor {
  const undo: Snapshot[] = []
  const redo: Snapshot[] = []
  let scene = sceneCopy(initial)
  let indices = selection(scene.objects.length - 1)
  let frame = 0
  const primary = () => indices[indices.length - 1] ?? -1
  function commit(next: SpatialScene, selected = indices, at = frame) {
    undo.push({ scene, indices, frame })
    if (undo.length > 40) {
      undo.shift()
    }
    redo.length = 0
    scene = Object.freeze(next)
    indices = selected
    frame = at
  }
  function restore(from: Snapshot[], to: Snapshot[]) {
    const next = from.pop()
    if (!next) {
      return false
    }
    to.push({ scene, indices, frame })
    scene = next.scene
    frame = next.frame
    indices = next.indices
    return true
  }
  function update(edit: (item: SpatialObject) => SpatialObject, at = frame) {
    check(indices.length, 'selection')
    const objects = scene.objects.slice()
    for (const i of indices) {
      objects[i] = edit(objects[i]!)
    }
    commit({ ...scene, objects: Object.freeze(objects) }, indices, at)
  }
  return {
    get scene() { return scene },
    get frame() { return frame },
    get indices() { return indices },
    get index() { return primary() },
    get selected(): SpatialObject | undefined { return scene.objects[primary()] },
    get canUndo() { return undo.length > 0 },
    get canRedo() { return redo.length > 0 },
    undo: () => restore(undo, redo),
    redo: () => restore(redo, undo),
    seek(at: number) {
      check(Number.isFinite(at), 'frame')
      frame = Math.min(scene.lastFrame, Math.max(0, Math.round(at)))
    },
    select(index, extend = false) {
      check(Number.isInteger(index) && index >= -1 && index < scene.objects.length, 'index')
      indices = extend && index >= 0
        ? Object.freeze(indices.includes(index) ? indices.filter(i => i !== index) : [...indices, index])
        : selection(index)
    },
    add(name: string, shape: SpatialShape, material: SpatialMaterial, pose: Readonly<SpatialPose>) {
      check(scene.objects.length < maxObjects, 'object count')
      let id = 1
      while (scene.objects.some(item => item.id === id)) {
        id++
      }
      const item = freezeObject({ id, name, shape, material: materialCopy(material), keys: [keyCopy({ frame: 0, pose, ease: 'smooth' })] })
      commit({ ...scene, objects: Object.freeze([...scene.objects, item]) }, selection(scene.objects.length))
    },
    remove() {
      check(indices.length, 'selection')
      const objects = scene.objects.filter((_, i) => !indices.includes(i))
      commit({ ...scene, objects: Object.freeze(objects) }, selection(Math.min(primary(), objects.length - 1)))
    },
    setCamera(change: Partial<SpatialCamera>) {
      commit({ ...scene, camera: cameraCopy({ ...scene.camera, ...change }) })
    },
    setLight(change: Partial<SpatialLight>) {
      commit({ ...scene, light: lightCopy({ ...scene.light, ...change }) })
    },
    setMaterial(change: Partial<SpatialMaterial>) {
      update(item => freezeObject({ ...item, material: materialCopy({ ...item.material, ...change }) }))
    },
    setKey(pose, mode) {
      const main = scene.objects[primary()]
      const start = indices.length > 1 ? sampleSpatialObject(main!, frame, [0, 0, 0, 0, 0, 0, 1, 1, 1]) : undefined
      update((item) => {
        const keys = item.keys.slice()
        let i = 0
        while (i < keys.length && keys[i]!.frame < frame) {
          i++
        }
        const existing = keys[i]?.frame === frame
        const ease = mode ?? keys[existing ? i : i - 1]!.ease
        let value = pose
        if (start && main !== item) {
          const next = sampleSpatialObject(item, frame, [0, 0, 0, 0, 0, 0, 1, 1, 1])
          for (let j = 0; j < 9; j++) {
            next[j] = j < 6 ? next[j]! + (pose[j]! - start[j]!) : next[j]! * (pose[j]! / start[j]!)
          }
          value = next
        }
        keys.splice(i, existing ? 1 : 0, keyCopy({ frame, pose: value, ease }))
        return freezeObject({ ...item, keys })
      })
    },
    deleteKey() {
      if (!frame || !indices.some(i => scene.objects[i]!.keys.some(k => k.frame === frame))) {
        return false
      }
      update(item => freezeObject({ ...item, keys: item.keys.filter(k => k.frame !== frame) }))
      return true
    },
    moveKey(at) {
      if (!frame || !Number.isInteger(at) || at <= 0 || at > scene.lastFrame || at === frame) {
        return false
      }
      let found = false
      for (const index of indices) {
        const { keys } = scene.objects[index]!
        if (keys.some(key => key.frame === frame)) {
          if (keys.some(key => key.frame === at)) {
            return false
          }
          found = true
        }
      }
      if (!found) {
        return false
      }
      update((item) => {
        const i = item.keys.findIndex(key => key.frame === frame)
        if (i < 0) {
          return item
        }
        const keys = item.keys.slice()
        keys[i] = Object.freeze({ ...keys[i]!, frame: at })
        keys.sort((a, b) => a.frame - b.frame)
        return freezeObject({ ...item, keys })
      }, at)
      return true
    },
    exportScene: () => JSON.stringify(scene),
    importScene(json) {
      check(typeof json === 'string' && json.length <= 1048576, 'JSON size')
      const next = sceneCopy(JSON.parse(json))
      commit(next, selection(next.objects.length - 1), 0)
    },
  }
}
