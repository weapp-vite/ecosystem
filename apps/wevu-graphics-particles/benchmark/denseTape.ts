import type { Change, Incident, Recording } from './denseArchive.ts'
import type { Dynamics } from './denseProbe'
import type { Force } from './denseTouch'
import { createReplayTape } from '@wevu/pixijs/studio/replay'
import { keyInterval, maxSteps, packRecording, poseCheck } from './denseArchive.ts'

const radix = 16384 // 大内核最多 10048 个槽位

export type EventKind = 'begin' | 'stay' | 'end'
export type TapeAction = { type: 'start' | 'finish' | 'mark' | 'leave' | 'nextPair' }
  | { type: 'export' }
  | { type: 'import', code: string }
  | { type: 'seek', index: number }
  | { type: 'offset', delta: -1 | 1 }
  | { type: 'event', kind: EventKind }
  | { type: 'jump', key: boolean, delta: -1 | 1 }

export interface TapeState {
  incident: Incident | null
  triggerIndex: number
  mode: 'idle' | 'record' | 'replay'
  index: number
  step: number
  contacts: number
  length: number
  keys: number
  marked: boolean
  canMark: boolean
  kind: EventKind
  begin: number
  stay: number
  end: number
  pair: string
  first: number
  second: number
  notice: string
}

export function emptyTape(): TapeState {
  return { incident: null, triggerIndex: -1, mode: 'idle', index: 0, step: 0, contacts: 0, length: 0, keys: 0, marked: false, canMark: false, kind: 'begin', begin: 0, stay: 0, end: 0, pair: '', first: -1, second: -1, notice: '' }
}

interface PairFrame {
  contacts: number
  pairs: Uint32Array
}
interface Entry extends Change {
  step: number
  contacts: number
  check?: number
}

type Simulate = (input?: Force[], dynamics?: Dynamics) => number
type Progress = (step: number, total: number) => void

/** 流形点按求解对连续写入；去掉多点重复，并使 A/B 交换不产生伪分离。 */
function pairKeys(points: Float32Array) {
  const keys = new Uint32Array(points[0]!)
  let used = 0
  for (let i = 1; i < 1 + points[0]! * 8; i += 8) {
    const a = points[i]!
    const b = points[i + 1]!
    const key = a < b ? a * radix + b : b * radix + a
    if (!used || keys[used - 1] !== key) {
      keys[used++] = key
    }
  }
  return keys.subarray(0, used).sort()
}

function compare(prev: PairFrame | undefined, frame: PairFrame, focus: number, kind: EventKind, ordinal: number) {
  const result = { begin: 0, stay: 0, end: 0, selected: -1, partial: false }
  if (!prev) {
    return result
  }
  // 大内核调试流有容量上限。缺记录的帧无法证明某对已分离或刚出现。
  if (prev.pairs.length !== prev.contacts || frame.pairs.length !== frame.contacts) {
    result.partial = true
    return result
  }
  let i = 0
  let j = 0
  while (i < prev.pairs.length || j < frame.pairs.length) {
    const a = prev.pairs[i] ?? Infinity
    const b = frame.pairs[j] ?? Infinity
    const event = a === b ? 'stay' : a < b ? 'end' : 'begin'
    const key = Math.min(a, b)
    if (a <= b) {
      i++
    }
    if (b <= a) {
      j++
    }
    if (focus >= 0 && (key >>> 14) !== focus && key % radix !== focus) {
      continue
    }
    if (kind === event && result[event] === ordinal) {
      result.selected = key
    }
    result[event]++
  }
  return result
}

const walls = ['左墙', '右墙', '底板', '顶板', '后墙', '前墙']

/** 仅限当前独占的固定内存实例。每次严格推进一个物理步，JS 时钟始终无余量。 */
export function denseTape(memory: ArrayBufferLike, points: Float32Array, skip: number, simulate: Simulate, pose?: Float32Array, progress?: Progress, mode: 'live' | 'rolling' | 'strict' = 'live') {
  const tape = createReplayTape<Entry, PairFrame>({
    memory,
    keyInterval,
    maxSteps,
    rolling: mode === 'rolling',
    progress,
    replay(frame) {
      if (simulate(frame.input, frame.dynamics) !== frame.contacts || (frame.check !== undefined && pose && poseCheck(pose) !== frame.check)) {
        throw new Error(`回放在第 ${frame.step} 步与录制不一致`)
      }
    },
    observe: frame => ({ contacts: frame.contacts, pairs: pairKeys(points) }),
  })
  const { frames, nearest, seek, marked } = tape
  let kind: EventKind = 'begin'
  let ordinal = 0
  let notice = ''
  let incident: Incident | undefined
  function finish() {
    tape.finish()
    if (pose) {
      frames[tape.length]!.check ??= poseCheck(pose)
    }
  }
  function checks() {
    const values: number[] = []
    for (const frame of frames) {
      if (frame.check !== undefined) {
        values.push(frame.check)
      }
    }
    return values
  }
  function events(focus: number) {
    return compare(tape.previous, tape.current!, focus < 0 ? -1 : focus + skip, kind, ordinal)
  }
  function* move(to: number) {
    // 长片段的自动快照会逐级稀疏化，不能假设每次定位只需一个关键帧区间。
    while (!tape.seekSlice(to, 4)) {
      yield
    }
  }
  function* jump(delta: -1 | 1, key: boolean, focus: number) {
    const origin = tape.index
    if (key) {
      for (let i = origin + delta; frames[i]; i += delta) {
        if (marked(i)) {
          yield* move(i)
          return
        }
      }
      notice = '没有更多快照'
      return
    }
    // 向后查找时从最近缓存点顺序重演区间，只保留相邻两步的碰撞对。
    let end = delta < 0 ? origin - 1 : frames.length - 1
    while (end > 0) {
      const begin = delta < 0 ? nearest(end) : origin + 1
      let found = -1
      for (let i = begin; i <= end; i++) {
        yield* move(i)
        yield
        if (events(focus)[kind]) {
          found = i
          if (delta > 0) {
            break
          }
        }
      }
      if (found >= 0) {
        yield* move(found)
        return
      }
      end = delta < 0 ? begin - 1 : 0
    }
    yield* move(origin)
    notice = '没有更多匹配事件'
  }
  function label(slot: number) {
    return slot < skip ? walls[slot] : `#${slot - skip + 1}`
  }
  return {
    get replay() { return tape.replay },
    get snapshotBytes() { return tape.snapshotBytes },
    get age() { return tape.length },
    get incident() { return incident },
    trigger(sample: Incident) {
      if (sample.step < frames[0]!.step || sample.step > frames[tape.index]!.step) {
        throw new RangeError('异常步不在预录区间内')
      }
      incident = sample
      tape.pin()
    },
    get current() { return frames[tape.index]! },
    append(step: number, contacts: number, input?: Force[], dynamics?: Dynamics) {
      if (frames.length && step !== frames[tape.length]!.step + 1) {
        throw new Error('录制需要连续的物理步')
      }
      const frame: Entry = { step, contacts, input, dynamics }
      tape.capture(frame)
      if (pose && tape.index % keyInterval === 0) {
        frame.check = poseCheck(pose)
      }
      if (incident && step >= incident.step + keyInterval) {
        finish()
        seek(incident.step - frames[0]!.step)
      }
      else if (tape.replay) {
        finish()
        notice = '已录满 5 分钟'
      }
    },
    archive(count: number, commands: Map<number, Change>) {
      return packRecording({ count, strictSweep: mode === 'strict', start: frames[0]!.step, cursor: tape.index, manual: [...tape.marks], contacts: frames.map(f => f.contacts), checks: checks(), commands, incident })
    },
    verify(expected: number[]) {
      const actual = checks()
      if (expected.length !== actual.length || actual.some((value, i) => value !== expected[i])) {
        throw new Error('重演位姿不一致，请使用相同版本')
      }
    },
    * control(action: TapeAction, focus: number) {
      notice = ''
      if (action.type !== 'nextPair') {
        ordinal = 0
      }
      switch (action.type) {
        case 'finish':
          finish()
          break
        case 'mark':
          tape.mark()
          break
        case 'leave':
          tape.leave()
          break
        case 'seek':
        case 'offset':
          yield* move(Math.max(0, Math.min(tape.length, action.type === 'seek' ? Math.round(action.index) : tape.index + action.delta)))
          break
        case 'event':
          kind = action.kind
          break
        case 'nextPair':
          ordinal++
          break
        case 'jump':
          yield* jump(action.delta, action.key, focus)
          break
      }
    },
    summary(focus: number): TapeState {
      let e = events(focus)
      if (ordinal && ordinal >= e[kind]) {
        ordinal = 0
        e = events(focus)
      }
      const first = e.selected >>> 14
      const second = e.selected % radix
      const { index, length } = tape
      return {
        mode: tape.replay ? 'replay' : 'record',
        incident: incident ?? null,
        triggerIndex: incident ? incident.step - frames[0]!.step : -1,
        index,
        length,
        step: frames[index]!.step,
        contacts: frames[index]!.contacts,
        keys: tape.keys,
        marked: marked(index),
        canMark: tape.canMark,
        kind,
        begin: e.begin,
        stay: e.stay,
        end: e.end,
        first: e.selected < 0 || first < skip ? -1 : first - skip,
        second: e.selected < 0 || second < skip ? -1 : second - skip,
        pair: e.selected < 0 ? '' : `${label(first)} ↔ ${label(second)} · ${ordinal + 1}/${e[kind]}`,
        notice: notice || (e.partial ? '接触流截断，未判定事件' : index ? '' : '起始快照'),
      }
    },
  }
}

/** 在新实例中从固定种子重演，验证整个时间轴后才交给页面。 */
export function* restoreRecording(record: Recording, pose: Float32Array, points: Float32Array, skip: number, simulate: Simulate, progress?: Progress) {
  const tape = denseTape(pose.buffer, points, skip, simulate, pose, progress, record.strictSweep ? 'strict' : 'live')
  const total = record.start + record.contacts.length - 1
  for (let step = 1; step <= total; step++) {
    const command = record.commands.get(step)
    const contacts = simulate(command?.input, command?.dynamics)
    progress?.(step, total)
    yield
    const i = step - record.start
    if (i < 0) {
      continue
    }
    if (contacts !== record.contacts[i]) {
      throw new Error(`第 ${step} 步接触数不一致，无法载入`)
    }
    tape.append(step, contacts, command?.input, command?.dynamics)
    if (record.manual.includes(i)) {
      yield* tape.control({ type: 'mark' }, -1)
    }
  }
  yield* tape.control({ type: 'finish' }, -1)
  tape.verify(record.checks)
  if (record.incident) {
    tape.trigger(record.incident)
  }
  yield* tape.control({ type: 'seek', index: record.cursor }, -1)
  return tape
}
