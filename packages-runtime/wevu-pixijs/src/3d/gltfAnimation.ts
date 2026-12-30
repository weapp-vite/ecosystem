import type { GltfNode, GltfSceneOptions, NodeSpec, SceneSpec } from './gltfScene'
import type { MorphNode } from './gltfSkin'
import type { Renderer3D } from './types'
import { check, integer, openGltf } from './gltf'
import { SkinCapabilityError } from './gltfGpu'
import { buildScene, transform } from './gltfScene'
import { skinBindings } from './gltfSkin'
import { multiplyLeft } from './matrices'

export interface AnimationClip {
  readonly name: string
  /** 秒。 */
  readonly duration: number
}

export interface GltfAnimationOptions extends GltfSceneOptions {
  /** 默认 CPU；auto 尝试 GPU 后回退，gpu 强制使用硬件路径。 */
  skinning?: 'cpu' | 'auto' | 'gpu'
}

export interface PlaybackOptions {
  /** 过渡秒数，以实际推进的秒数计，与片段倍速无关。 */
  fade?: number
  loop?: boolean
  speed?: number
}

type Path = 'translation' | 'rotation' | 'scale' | 'weights'
interface Sampler {
  input: number
  output: number
  interpolation?: 'STEP' | 'LINEAR' | 'CUBICSPLINE'
}
export interface Animation {
  name?: string
  channels: { sampler: number, target: { node: number, path: Path } }[]
  samplers: Sampler[]
}

type Input = ReturnType<typeof openGltf>

export function track(input: Input, sampler: Sampler, rotation: boolean, weights = 0) {
  const { interpolation: mode = 'LINEAR' } = sampler
  const cubic = mode === 'CUBICSPLINE'
  check(cubic || mode === 'STEP' || mode === 'LINEAR', 'interpolation')
  const time = input.accessor(sampler.input, 'SCALAR', 'float')
  // 权重按 SCALAR 打包；三次样条的入切线、值、出切线各占一整组权重。
  const values = input.accessor(sampler.output, weights ? 'SCALAR' : rotation ? 'VEC4' : 'VEC3', 'float')
  const size = weights ? 1 : rotation ? 4 : 3
  const width = weights || size
  const stride = cubic ? width * 3 : width
  check(values.count * size === time.count * stride, weights ? 'morph keyframes' : 'keyframe count')
  const times = new Float32Array(time.count)
  const data = new Float32Array(values.count * size)
  for (let i = 0; i < time.count; i++) {
    const t = time.read(i)
    check(t >= 0 && (!i || t > times[i - 1]!), 'keyframe time')
    times[i] = t
  }
  for (let i = 0; i < values.count; i++) {
    for (let k = 0; k < size; k++) {
      data[i * size + k] = values.read(i, k)
    }
    if (rotation && (!cubic || i % 3 === 1)) {
      const p = i * 4
      const length = Math.hypot(data[p]!, data[p + 1]!, data[p + 2]!, data[p + 3]!)
      check(length > 0, 'rotation key')
      for (let k = p; k < p + 4; k++) {
        data[k] = data[k]! / length
      }
    }
  }
  function sample(this: { target: number[], cursor: number }, t: number) {
    const target = this.target
    let cursor = this.cursor
    const last = times.length - 1
    if (cursor < last && t >= times[cursor + 1]!) {
      cursor++
    }
    if ((cursor && t < times[cursor]!) || (cursor < last && t >= times[cursor + 1]!)) {
      let lo = 0
      let hi = times.length
      while (hi - lo > 1) {
        const mid = (lo + hi) >>> 1
        if (times[mid]! <= t) {
          lo = mid
        }
        else {
          hi = mid
        }
      }
      cursor = lo
    }
    this.cursor = cursor
    const a = cursor * stride + (cubic ? width : 0)
    const b = a + stride
    if (mode === 'STEP' || t <= times[cursor]! || cursor === last) {
      for (let k = 0; k < width; k++) {
        target[k] = data[a + k]!
      }
      return
    }
    const dt = times[cursor + 1]! - times[cursor]!
    const u = (t - times[cursor]!) / dt
    let left = 1 - u
    let right = u
    if (rotation && !cubic) {
      let dot = 0
      for (let k = 0; k < 4; k++) {
        dot += data[a + k]! * data[b + k]!
      }
      if (Math.abs(dot) < 0.9995) {
        const angle = Math.acos(Math.abs(dot))
        const divisor = Math.sin(angle)
        left = Math.sin(left * angle) / divisor
        right = Math.sin(right * angle) / divisor
      }
      if (dot < 0) {
        right = -right
      }
    }
    for (let k = 0; k < width; k++) {
      target[k] = cubic
        ? (1 - u) ** 2 * ((1 + 2 * u) * data[a + k]! + dt * u * data[a + width + k]!)
        + u * u * ((3 - 2 * u) * data[b + k]! + dt * (u - 1) * data[b - width + k]!)
        : left * data[a + k]! + right * data[b + k]!
    }
  }
  return { times, data, mode, sample }
}

export type TrackCache = Map<Sampler, ReturnType<typeof track>> & { clips?: AnimationClip[] }

function poseGraph(input: Input, nodes: GltfNode[], cache?: TrackCache) {
  const doc = input.doc as Input['doc'] & SceneSpec & { animations?: Animation[] }
  interface Pose { node: MorphNode, local: NodeSpec, fixed?: Float32Array, animated?: boolean }
  const poses = new Map<number, Pose>()
  const graph = nodes.map((node) => {
    const spec = doc.nodes![node.index]!
    const local = spec.matrix
      ? spec
      : {
          translation: spec.translation ? spec.translation.slice() : [0, 0, 0],
          rotation: spec.rotation ? spec.rotation.slice() : [0, 0, 0, 1],
          scale: spec.scale ? spec.scale.slice() : [1, 1, 1],
        }
    const entry: Pose = { node, local }
    poses.set(node.index, entry)
    return entry
  })
  let remaining = 4_000_000
  // 只有动画通道实际写入的分量才需要保存、还原和混合。
  const targets = new Map<number[], boolean>()
  const animations = (doc.animations ?? []).map((animation, i) => {
    const used = new Set<number[]>()
    const channels = []
    let duration = 0
    for (const channel of animation.channels) {
      const { node, path } = channel.target
      check(integer(node) && doc.nodes?.[node], 'animation target')
      const entry = poses.get(node)
      if (!entry) {
        continue
      }
      const pose = entry.local
      const rotation = path === 'rotation'
      const weights = path === 'weights'
      check(weights || (!pose.matrix && (rotation || path === 'scale' || path === 'translation')), 'animation path')
      const target = weights ? entry.node.weights : pose[path]
      check(target?.length && !used.has(target), 'animation path')
      used.add(target)
      if (!weights) {
        entry.animated = true
      }
      const sampler = animation.samplers[channel.sampler]
      check(integer(channel.sampler) && sampler, 'animation sampler')
      const output = doc.accessors[sampler.output]
      check(output && integer(output.count), 'animation output')
      remaining -= output.count * (weights ? 1 : target.length)
      check(remaining >= 0, 'animation sample budget')
      targets.set(target, rotation)
      let curveData = cache && cache.get(sampler)
      if (!curveData) {
        curveData = track(input, sampler, rotation, weights ? target.length : 0)
        cache?.set(sampler, curveData)
      }
      else {
        check(output.type === (rotation ? 'VEC4' : 'VEC3'), 'sampler shape')
      }
      duration = Math.max(duration, curveData.times[curveData.times.length - 1]!)
      channels.push({ target, cursor: 0, sample: curveData.sample })
    }
    const { name = `clip-${i}` } = animation
    return { clip: { name, duration }, channels }
  })
  for (const entry of graph) {
    if (!entry.animated) {
      entry.fixed = transform(entry.local)
    }
  }
  const blend = Array.from(targets, ([target, rotation]) => ({ target, rotation, rest: target.slice(), from: target.slice() }))
  return {
    animations,
    copy(capture = false) {
      for (const { from, rest, target } of blend) {
        const src = capture ? target : rest
        const dst = capture ? from : target
        for (let i = 0; i < dst.length; i++) {
          dst[i] = src[i]!
        }
      }
    },
    mix(t: number) {
      for (const { from, target, rotation } of blend) {
        let sign = 1
        if (rotation) {
          const dot = from[0]! * target[0]! + from[1]! * target[1]! + from[2]! * target[2]! + from[3]! * target[3]!
          sign = dot < 0 ? -1 : 1
        }
        for (let i = 0; i < target.length; i++) {
          target[i] = (1 - t) * from[i]! + t * sign * target[i]!
        }
        if (rotation) {
          const length = Math.hypot(...target)
          for (let i = 0; i < 4; i++) {
            target[i] = target[i]! / length
          }
        }
      }
    },
    update() {
      for (const { node, local, fixed } of graph) {
        if (fixed) {
          node.worldMatrix.set(fixed)
        }
        else {
          transform(local, node.worldMatrix)
        }
        if (node.parent !== null) {
          multiplyLeft(node.worldMatrix, poses.get(node.parent)!.node.worldMatrix)
        }
      }
    },
  }
}

export function createPlayer<T extends { nodes: GltfNode[], dispose: () => void }>(input: Input, scene: T, update: () => void, cache?: TrackCache, command?: Float64Array) {
  // WASM 正常播放只需片段时长。首次中断混合时才创建该角色自己的 CPU 姿态图。
  let graph: ReturnType<typeof poseGraph> | undefined
  function poses() {
    return graph ||= poseGraph(input, scene.nodes, cache)
  }
  const clips = cache?.clips ?? poses().animations.map(a => a.clip)
  if (cache) {
    cache.clips = clips
  }
  let current = -1
  let time = 0
  let playing = false
  let loop = true
  let speed = 1
  let disposed = false
  let fade = 0
  let elapsed = 0
  let outgoing = -1
  let oldTime = 0
  let oldSpeed = 1
  let oldLoop = false
  let pending = false
  let revision = 0
  function sample(id: number, seconds: number) {
    for (const curve of graph!.animations[id]!.channels) {
      curve.sample(seconds)
    }
  }
  function apply(immediate = false) {
    pending = false
    revision++
    if (command) {
      if (!immediate && (!fade || outgoing >= 0)) {
        command[0] = current
        command[1] = time
        command[2] = outgoing
        command[3] = oldTime
        command[4] = fade ? elapsed / fade : 1
        command[15] = 1
        return
      }
      command[15] = 0
    }
    const pose = poses()
    if (fade && outgoing >= 0) {
      pose.copy()
      sample(outgoing, oldTime)
      pose.copy(true)
    }
    pose.copy()
    if (current >= 0) {
      sample(current, time)
    }
    if (fade) {
      pose.mix(elapsed / fade)
    }
    pose.update()
    update()
  }
  apply()
  return {
    ...scene,
    clips,
    get mixing() { return fade > 0 },
    get poseRevision() { return revision },
    get time() { return time },
    get playing() { return playing },
    get current() { return current },
    get speed() { return speed },
    set speed(value: number) {
      check(Number.isFinite(value) && value >= 0, 'speed')
      speed = value
    },
    play(clip: number | string = 0, { speed: rate = 1, fade: duration = 0, loop: repeat = true }: PlaybackOptions = {}) {
      const id = typeof clip === 'string' ? clips.findIndex(c => c.name === clip) : clip
      check(!disposed && integer(id) && clips[id] && Number.isFinite(rate) && rate >= 0, 'clip or speed')
      check(Number.isFinite(duration) && duration >= 0, 'fade')
      if (duration && (pending || command) && (fade || !playing)) {
        apply(true)
      }
      outgoing = fade || !playing ? -1 : current
      oldTime = time
      oldSpeed = speed
      oldLoop = loop
      if (duration > 0 && outgoing < 0) {
        poses().copy(true)
      }
      fade = duration
      elapsed = time = 0
      current = id
      loop = repeat
      speed = rate
      playing = fade > 0 || clips[id]!.duration > 0
      apply()
    },
    pause() { playing = false },
    resume() {
      if (!disposed && current >= 0 && (fade || clips[current]!.duration > time)) {
        playing = true
      }
    },
    seek(seconds: number) {
      check(!disposed && current >= 0 && Number.isFinite(seconds), 'seek')
      fade = 0
      time = Math.min(clips[current]!.duration, Math.max(0, seconds))
      apply()
    },
    advance(seconds: number, evaluate = true) {
      if (!playing || seconds === 0 || (!speed && !fade)) {
        if (evaluate && pending) {
          apply()
        }
        return
      }
      const next = time + seconds * speed
      check(Number.isFinite(next) && seconds >= 0, 'animation delta')
      const duration = clips[current]!.duration
      if (fade) {
        elapsed += seconds
        if (elapsed >= fade) {
          fade = 0
        }
        else if (outgoing >= 0) {
          const end = clips[outgoing]!.duration
          oldTime += seconds * oldSpeed
          oldTime = oldLoop && end ? oldTime % end : Math.min(end, oldTime)
        }
      }
      time = loop && duration ? next % duration : Math.min(duration, next)
      playing = fade > 0 || (duration > 0 && (loop || time < duration))
      pending = true
      if (evaluate) {
        apply()
      }
    },
    stop() {
      if (!disposed) {
        fade = time = 0
        outgoing = current = -1
        playing = false
        apply()
      }
    },
    dispose() {
      disposed = true
      pending = playing = false
      scene.dispose()
    },
  }
}

function once<T, K, R>(load?: (value: T, key: K) => R) {
  if (!load) {
    return
  }
  const cache = new Map<K, R>()
  return (value: T, key: K) => {
    if (!cache.has(key)) {
      cache.set(key, load(value, key))
    }
    return cache.get(key)!
  }
}

/** 加载带动画的 glTF 场景，按秒手动推进，不创建定时器。 */
export async function loadGltfAnimation(renderer: Pick<Renderer3D, 'createMesh'>, source: unknown, options: GltfAnimationOptions = {}) {
  const input = openGltf(source, options)
  const { skinning: mode = 'cpu' } = options
  check(mode === 'cpu' || mode === 'gpu' || mode === 'auto', 'skinning mode')
  // 同一次加载从 GPU 回退时，不能让宿主重复解码图片或重复创建业务材质。
  if (mode === 'auto') {
    options = { ...options, resolveImage: once(options.resolveImage), material: once(options.material) }
  }
  let skins = skinBindings(input, mode !== 'cpu')
  let fallbackReason: string | undefined
  let scene
  try {
    scene = await buildScene(renderer, input, options, skins.bind)
  }
  catch (error) {
    if (mode !== 'auto' || !(error instanceof SkinCapabilityError)) {
      throw error
    }
    fallbackReason = error.message
    skins = skinBindings(input, false)
    scene = await buildScene(renderer, input, options, skins.bind)
  }
  try {
    skins.init(scene.nodes)
    return createPlayer(input, {
      ...scene,
      skinning: skins.gpuMeshes ? 'gpu' as const : 'cpu' as const,
      fallbackReason,
    }, skins.update)
  }
  catch (error) {
    scene.dispose()
    throw error
  }
}
