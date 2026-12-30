import { createVectorKeyframeTrack } from '../keyframeTrack'

/** 从背向前排列图层，位移用场景像素，旋转用弧度，缩放和透明度为倍率。 */
export type StudioPose = [x: number, y: number, angle: number, scale: number, alpha: number]
export type StudioShape = 'disk' | 'star' | 'kite' | 'block' | 'arrow'
export type StudioEase = 'linear' | 'smooth' | 'hold'
export interface StudioKey {
  readonly frame: number
  readonly pose: Readonly<StudioPose>
  readonly ease: StudioEase
}
export interface StudioLayer {
  readonly id: number
  readonly name: string
  readonly shape: StudioShape
  readonly color: string
  readonly visible: boolean
  readonly keys: readonly StudioKey[]
}
export interface StudioScene {
  readonly version: 1
  readonly fps: number
  readonly lastFrame: number
  readonly layers: readonly StudioLayer[]
}

const shapes = ['disk', 'star', 'kite', 'block', 'arrow']
const ease = {
  linear: (t: number) => t,
  smooth: (t: number) => t * t * (3 - 2 * t),
  hold: () => 0,
}
const maxLayers = 64
const maxKeys = 64
const tracks = new WeakMap<readonly StudioKey[], ReturnType<typeof createVectorKeyframeTrack>>()

function valid(ok: unknown): asserts ok {
  if (!ok) {
    throw new RangeError('Invalid studio scene or layer limit exceeded')
  }
}

function checkPose(p: Readonly<StudioPose>) {
  valid(Array.isArray(p) && p.length === 5 && p[3] > 0 && p[3] <= 100 && p[4] >= 0 && p[4] <= 1)
  for (const value of p) {
    valid(Number.isFinite(value) && Math.abs(value) <= 1e6)
  }
}

function freezeKey({ frame, ease: mode, pose }: StudioKey): StudioKey {
  checkPose(pose)
  valid(mode === 'linear' || mode === 'smooth' || mode === 'hold')
  return Object.freeze({ frame, ease: mode, pose: Object.freeze([...pose] as StudioPose) })
}

function freezeLayer({ id, name, shape, color, visible, keys }: StudioLayer): StudioLayer {
  valid(Number.isSafeInteger(id) && id >= 1 && id <= 1e9 && typeof name === 'string' && name.length > 0 && name.length <= 40
    && shapes.includes(shape) && typeof color === 'string' && /^#[\da-f]{6}$/i.test(color) && typeof visible === 'boolean')
  valid(keys.length > 0 && keys.length <= maxKeys && keys[0]?.frame === 0)
  return Object.freeze({ id, name, shape, color, visible, keys: Object.freeze(keys) })
}

function sceneCopy(scene: StudioScene): StudioScene {
  valid(scene?.version === 1 && Array.isArray(scene.layers) && scene.layers.length <= maxLayers)
  const { fps, lastFrame } = scene
  valid(Number.isInteger(fps) && fps >= 1 && fps <= 120 && Number.isInteger(lastFrame) && lastFrame >= 1 && lastFrame <= 36000)
  const ids = new Set<number>()
  const layers = Array.from(scene.layers, (layer: StudioLayer) => {
    valid(layer && !ids.has(layer.id) && Array.isArray(layer.keys) && layer.keys.length <= maxKeys)
    ids.add(layer.id)
    let previous = -1
    const keys = Array.from(layer.keys, (key: StudioKey) => {
      valid(key && Number.isInteger(key.frame) && key.frame > previous && key.frame <= lastFrame)
      previous = key.frame
      return freezeKey(key)
    })
    return freezeLayer({ ...layer, keys })
  })
  return Object.freeze({ version: 1, fps, lastFrame, layers: Object.freeze(layers) })
}

/** 轨道按不可变关键帧序列缓存。允许在帧间采样，端点外保持首尾姿态。 */
export function sampleStudioLayer(layer: StudioLayer, frame: number, out: StudioPose): StudioPose {
  const keys = layer.keys
  const end = keys[keys.length - 1]!.frame || 1
  let track = tracks.get(keys)
  if (!track) {
    track = createVectorKeyframeTrack(keys.map(key => ({ at: key.frame / end, value: key.pose, ease: ease[key.ease] })))
    if (Object.isFrozen(keys)) {
      tracks.set(keys, track)
    }
  }
  return track(Math.max(0, Math.min(frame / end, 1)), out)
}

// 图形在局部空间定义，绘制与拾取共用轮廓。
const polygons = {
  arrow: [20, 0, -14, 12, -8, 0, -14, -12],
  block: [-18, -11, 18, -11, 18, 11, -18, 11],
  kite: [0, -19, 13, -1, 0, 19, -13, -1],
  star: [0, -18, 5, -5, 18, 0, 5, 5, 0, 18, -5, 5, -18, 0, -5, -5],
}

/** 在画布当前变换内绘制一层；外部可用相同的采样结果绑定自己的精灵。 */
export function drawStudioLayer(ctx: CanvasRenderingContext2D, layer: StudioLayer, pose: Readonly<StudioPose>) {
  if (!layer.visible || !pose[4]) {
    return
  }
  ctx.save()
  ctx.translate(pose[0], pose[1])
  ctx.rotate(pose[2])
  ctx.scale(pose[3], pose[3])
  ctx.globalAlpha = pose[4]
  ctx.fillStyle = layer.color
  ctx.beginPath()
  if (layer.shape === 'disk') {
    ctx.arc(0, 0, 16, 0, 2 * Math.PI)
  }
  else {
    const points = polygons[layer.shape]
    ctx.moveTo(points[0]!, points[1]!)
    for (let j = 2; j < points.length; j += 2) {
      ctx.lineTo(points[j]!, points[j + 1]!)
    }
  }
  ctx.closePath()
  ctx.fill()
  ctx.restore()
}

function contains(shape: StudioShape, pose: StudioPose, px: number, py: number) {
  const cos = Math.cos(pose[2])
  const sin = Math.sin(pose[2])
  const x = ((px - pose[0]) * cos + (py - pose[1]) * sin) / pose[3]
  const y = ((py - pose[1]) * cos - (px - pose[0]) * sin) / pose[3]
  if (shape === 'disk') {
    return x * x + y * y <= 256
  }
  const p = polygons[shape]
  let inside = false
  for (let j = p.length - 2, i = 0; i < p.length; j = i, i += 2) {
    if ((p[i + 1]! > y) !== (p[j + 1]! > y) && x < (p[j]! - p[i]!) * (y - p[i + 1]!) / (p[j + 1]! - p[i + 1]!) + p[i]!) {
      inside = !inside
    }
  }
  return inside
}

interface EditState {
  scene: StudioScene
  index: number
  frame: number
}

/** 变更仅替换受影响的层，单次拖动应在结束时写入一次。导入失败不会污染当前场景或撤销栈。 */
export function createSceneEditor(initial: StudioScene = { version: 1, fps: 30, lastFrame: 120, layers: [] }) {
  const undo: EditState[] = []
  const redo: EditState[] = []
  const scratch: StudioPose = [0, 0, 0, 1, 1]
  let scene = sceneCopy(initial)
  let index = scene.layers.length - 1
  let frame = 0

  function current() {
    const layer = scene.layers[index]
    if (!layer) {
      throw new Error('Select a layer first')
    }
    return layer
  }
  function commit(next: StudioScene, selected: number, at = frame) {
    undo.push({ scene, index, frame })
    if (undo.length > 40) {
      undo.shift()
    }
    redo.length = 0
    scene = next
    index = selected
    frame = at
  }
  function change(layers: StudioLayer[], selected = index, at = frame) {
    commit(Object.freeze({ ...scene, layers: Object.freeze(layers) }), selected, at)
  }
  function update(layer: StudioLayer, at = frame) {
    const layers = scene.layers.slice()
    layers[index] = freezeLayer(layer)
    change(layers, index, at)
  }
  function restore(from: EditState[], to: EditState[]) {
    const next = from.pop()
    if (!next) {
      return false
    }
    to.push({ scene, index, frame })
    scene = next.scene
    index = next.index
    frame = next.frame
    return true
  }
  function setKey(pose: Readonly<StudioPose>, mode?: StudioEase) {
    const layer = current()
    const keys = layer.keys.slice()
    let i = 0
    while (i < keys.length && keys[i]!.frame < frame) {
      i++
    }
    const existing = keys[i]?.frame === frame
    const key = freezeKey({ frame, pose, ease: mode ?? keys[existing ? i : i - 1]!.ease })
    keys.splice(i, existing ? 1 : 0, key)
    update({ ...layer, keys })
  }
  return {
    get scene() { return scene },
    get frame() { return frame },
    get selected() { return scene.layers[index] },
    get index() { return index },
    get canUndo() { return undo.length > 0 },
    get canRedo() { return redo.length > 0 },
    undo: () => restore(undo, redo),
    redo: () => restore(redo, undo),
    seek(at: number) {
      valid(Number.isFinite(at))
      frame = Math.max(0, Math.min(scene.lastFrame, Math.round(at)))
    },
    select(i: number) {
      valid(Number.isInteger(i) && i >= -1 && i < scene.layers.length)
      index = i
    },
    pick(x: number, y: number) {
      for (let i = scene.layers.length - 1; i >= 0; i--) {
        const layer = scene.layers[i]!
        if (layer.visible && sampleStudioLayer(layer, frame, scratch)[4] > 0 && contains(layer.shape, scratch, x, y)) {
          return i
        }
      }
      return -1
    },
    add(name: string, shape: StudioShape, color: string, pose: Readonly<StudioPose>) {
      valid(scene.layers.length < maxLayers)
      let id = 1
      while (scene.layers.some(layer => layer.id === id)) {
        id++
      }
      const key = freezeKey({ frame: 0, ease: 'smooth', pose })
      const layer = freezeLayer({ id, name, shape, color, visible: true, keys: [key] })
      change([...scene.layers, layer], scene.layers.length)
    },
    remove() {
      current()
      const layers = scene.layers.slice()
      layers.splice(index, 1)
      change(layers, Math.min(index, layers.length - 1))
    },
    reorder(to: number) {
      valid(Number.isInteger(to) && to >= 0 && to < scene.layers.length)
      const layers = scene.layers.slice()
      const layer = current()
      layers.splice(index, 1)
      layers.splice(to, 0, layer)
      change(layers, to)
    },
    style(patch: Partial<Pick<StudioLayer, 'color' | 'shape' | 'name' | 'visible'>>) {
      const layer = current()
      update({ ...layer, name: patch.name ?? layer.name, color: patch.color ?? layer.color, shape: patch.shape ?? layer.shape, visible: patch.visible ?? layer.visible })
    },
    setKey,
    deleteKey() {
      const layer = current()
      const i = layer.keys.findIndex(k => k.frame === frame)
      if (i <= 0) {
        return false
      }
      const keys = layer.keys.slice()
      keys.splice(i, 1)
      update({ ...layer, keys })
      return true
    },
    moveKey(at: number) {
      const layer = current()
      const i = layer.keys.findIndex(k => k.frame === frame)
      if (i <= 0 || !Number.isInteger(at) || at <= 0 || at > scene.lastFrame || layer.keys.some(k => k.frame === at)) {
        return false
      }
      const keys = layer.keys.slice()
      keys[i] = Object.freeze({ ...keys[i]!, frame: at })
      keys.sort((a, b) => a.frame - b.frame)
      update({ ...layer, keys }, at)
      return true
    },
    exportScene: () => JSON.stringify(scene),
    importScene(json: string) {
      valid(typeof json === 'string' && json.length <= 1024 * 1024)
      const next = sceneCopy(JSON.parse(json))
      commit(next, next.layers.length - 1, 0)
    },
  }
}

export type SceneEditor = ReturnType<typeof createSceneEditor>
