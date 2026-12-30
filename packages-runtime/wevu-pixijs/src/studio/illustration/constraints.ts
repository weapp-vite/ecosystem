import type { IK, Joint } from './constraints/ik'
import type { Json } from './json'
import type { Bone, Slot, Update } from './rig'
import type { Key } from './timeline'
import { solveIK } from './constraints/ik'
import { pathConstraint } from './constraints/path'
import { physicsConstraint } from './constraints/physics'
import { transformConstraint } from './constraints/transform'
import { compose } from './constraints/world'
import { compiled } from './dragonTracks'
import { integer, list, name, named, num, object, required } from './json'
import { locate, numberTrack } from './timeline'

export type { Inheritance } from './constraints/world'
export { inheritance, updateWorld } from './constraints/world'

type Timeline = (value: unknown) => Key[]

const unconstrained: Update = () => undefined

interface Constraint {
  source: Json
  track: Key[]
  target: Bone
  chain: Bone[]
  transform: boolean
  order: number
  solve?: (joints: Joint[]) => Update
}

function flags(source: Json, dragon: boolean) {
  return {
    bend: (source.bendPositive === false ? -1 : 1) * (dragon ? 1 : -1),
    compress: source.compress === true,
    stretch: source.stretch === true || (dragon && source.scale === true),
  }
}

function ikConstraint({ source, target, track }: Constraint, joints: Joint[], modern: boolean, duration?: number) {
  const dragon = duration !== undefined
  const root = joints.length === 2 ? joints[0] : undefined
  const tip = joints[joints.length - 1]!
  if (joints.length > 2 || (root && tip.bone.parent !== root.bone)) {
    throw new RangeError('IK requires one bone or a parent-child pair')
  }
  const setup = flags(source, dragon)
  const discrete = track.map(({ frame }) => {
    const state = flags(frame, dragon)
    if (dragon) {
      state.stretch = setup.stretch
    }
    return state
  })
  const property = dragon ? 'weight' : 'mix'
  const weight = numberTrack(track, track.map(key => num(key.frame[property], 1)), num(source[property], 1), modern, 0, duration)
  const softness = root && !dragon ? numberTrack(track, track.map(key => num(key.frame.softness, 0)), num(source.softness, 0), modern, 1) : undefined
  const ik: IK = { ...setup, dragon, uniform: source.uniform === true, mix: 0, softness: 0 }
  const scratch = { ...tip.bone.world }
  return (time: number, last: boolean) => {
    ik.mix = weight(time, last)
    if (ik.mix === 0) {
      return false
    }
    ik.softness = softness ? softness(time, last) : 0
    const state = discrete[locate(track, time)] ?? setup
    ik.bend = state.bend
    ik.compress = state.compress
    ik.stretch = state.stretch
    solveIK(root, tip, target.world, ik, scratch)
    return true
  }
}

/** 仅为受约束的骨骼保留工作姿态；求解结果对本次采样的后续约束可见，不会回写动画通道。 */
function compile(constraints: Constraint[], modern: boolean, duration?: number): Update {
  if (!constraints.length) {
    return unconstrained
  }
  const applied = new Map<Bone, Joint>()
  for (const { chain } of constraints) {
    for (const bone of chain) {
      if (!applied.has(bone)) {
        applied.set(bone, { bone, pose: { ...bone.pose } })
      }
    }
  }
  const affected = Array.from(applied.values())
  const steps = constraints.sort((a, b) => a.order - b.order).map((constraint) => {
    const { source, target, track, chain } = constraint
    const joints = chain.map(bone => applied.get(bone)!)
    const solve: (time: number, last: boolean) => boolean | void = constraint.solve?.(joints) ?? (constraint.transform
      ? transformConstraint(source, track, modern, applied.get(target) ?? { bone: target, pose: target.pose }, joints, { ...target.world })
      : ikConstraint(constraint, joints, modern, duration))
    // 局部约束可能同时选中祖孙骨，按层重算时不能依赖导出列表的次序。
    const local = constraint.transform && source.local === true
    const selected = new Set(chain)
    const queue = chain.filter((bone) => {
      for (let parent = bone.parent; parent; parent = parent.parent) {
        if (selected.has(parent)) {
          return false
        }
      }
      return true
    })
    const descendants: Joint[] = []
    for (let i = 0; i < queue.length; i++) {
      const bone = queue[i]!
      if (local || !selected.has(bone)) {
        descendants.push(applied.get(bone) ?? { bone, pose: bone.pose })
      }
      for (const child of bone.children) {
        queue.push(child)
      }
    }
    return (time: number, last: boolean) => {
      if (solve(time, last) !== false) {
        for (const { bone, pose } of descendants) {
          compose(bone, pose)
        }
      }
    }
  })
  return (time, last) => {
    for (const joint of affected) {
      Object.assign(joint.pose, joint.bone.pose)
    }
    for (const step of steps) {
      step(time, last)
    }
  }
}

/** 按 Spine 的 order 交错执行骨骼变换、IK、路径和物理约束。 */
export function spineConstraints(source: Json, clip: Json, bones: Map<string, Bone>, timeline: Timeline, modern: boolean, skin = 'default', slots?: Map<string, Slot>): Update {
  if (!source.ik && !source.transform && !source.path && !source.physics && !clip.ik && !clip.transform && !clip.path && !clip.paths && !clip.physics) {
    return unconstrained
  }
  const constraints: Constraint[] = []
  for (const kind of ['ik', 'transform', 'path', 'physics'] as const) {
    const definitions = named(source[kind])
    const tracks = new Map(Object.entries(object((kind === 'path' ? clip.path ?? clip.paths : clip[kind]) ?? {})))
    for (const key of tracks.keys()) {
      if (kind !== 'physics' || key !== '') {
        required(definitions, key)
      }
    }
    for (const [key, data] of definitions) {
      if (data.skin === true) {
        const active = list(source.skins).find(item => item.name === skin)?.[kind]
        if (!Array.isArray(active) || !active.includes(key)) {
          continue
        }
      }
      const names: unknown = data.bones ?? (data.bone === undefined ? [] : [data.bone])
      if (!Array.isArray(names) || !names.length) {
        throw new RangeError(`Missing bones for constraint: ${key}`)
      }
      const chain = names.map(value => required(bones, value))
      const order = integer(data.order ?? 0)
      if (kind === 'path' || kind === 'physics') {
        const params = object(tracks.get(key) ?? {})
        const base = { source: data, target: chain[0]!, chain, track: [], transform: false, order }
        if (kind === 'path') {
          if (!slots) {
            throw new RangeError('A path constraint requires a target slot')
          }
          const slot = required(slots, data.target)
          constraints.push({ ...base, solve: joints => pathConstraint(data, params, timeline, modern, () => slot.current?.path, joints, slot.bone.world) })
        }
        else {
          const reference = num(object(source.skeleton ?? {}).referenceScale, 100)
          const values = { ...params }
          for (const [channel, keys] of Object.entries(object(tracks.get('') ?? {}))) {
            if (channel === 'reset') {
              const resets = [...list(values.reset), ...list(keys)]
              const sorted = [...new Set(resets.map(frame => num(frame.time, 0)))].sort((a, b) => a - b)
              values.reset = sorted.map(time => ({ time }))
            }
            else if (data[`${channel}Global`] === true && values[channel] === undefined) {
              values[channel] = keys
            }
          }
          constraints.push({ ...base, solve: joints => physicsConstraint(data, values, timeline, joints[0]!, reference) })
        }
      }
      else {
        constraints.push({ source: data, target: required(bones, data.target), chain, track: timeline(tracks.get(key)), transform: kind === 'transform', order })
      }
    }
  }
  return compile(constraints, modern)
}
/** DragonBones 以末端骨骼和 chain 指定 IK 链，权重帧按动画帧率并遵循末轮停帧。 */
export function dragonConstraints(armature: Json, bones: Map<string, Bone>, { constraints: tracks, duration }: { constraints: Map<string, Json>, duration: number }): Update {
  if (!armature.ik && !armature.constraint && !tracks.size) {
    return unconstrained
  }
  const constraints: Constraint[] = []
  const definitions = new Set<string>()
  for (const data of [...list(armature.ik), ...list(armature.constraint)]) {
    if (data.type !== undefined && data.type !== 0 && data.type !== 'ik' && data.type !== 'IK') {
      throw new RangeError(`Unsupported DragonBones constraint: ${data.type}`)
    }
    const key = name(data.name ?? data.bone)
    if (definitions.has(key)) {
      throw new RangeError(`Duplicate constraint: ${key}`)
    }
    definitions.add(key)
    const bone = required(bones, data.bone)
    const count = integer(data.chain ?? 0)
    if (count > 1 || (count && !bone.parent)) {
      throw new RangeError(`Invalid DragonBones IK chain: ${key}`)
    }
    const chain = count ? [bone.parent!, bone] : [bone]
    const track = compiled(tracks.get(key)?.frame)
    constraints.push({ source: data, target: required(bones, data.target), chain, track, transform: false, order: integer(data.order ?? 0) })
  }
  for (const key of tracks.keys()) {
    if (!definitions.has(key)) {
      throw new RangeError(`Unknown constraint: ${key}`)
    }
  }
  return compile(constraints, false, duration)
}
