import type { Dynamics } from './denseProbe'
import type { Force } from './denseTouch'
import { replayChecksum } from '@wevu/pixijs/studio/replay'

// 场景种子 713、60 Hz、四轮求解和指令语义共同定义版本；不兼容的内核必须升级版本。
const magic = 'WVR3.'
const strictMagic = 'WVR1.'
const strictIncident = 'WVR2.'
const fields = ['step', 'threshold', 'gap', 'roundTrip', 'input', 'integrate', 'solve', 'pack', 'diagnostics', 'transport', 'upload', 'submit', 'hotId', 'hotHits', 'candidates', 'bytes'] as const
/** 触发时原始观测，不用回放时的宿主耗时替代。hotId 从 1 开始，0 表示没有接触。 */
export type Incident = Record<typeof fields[number], number>
const alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_'
export const maxArchive = 4 * 1024 * 1024
export const maxSteps = 5 * 60 * 60
export const keyInterval = 60
export const maxPrefix = 60 * 60 * 60
const kinds = ['drag', 'burst', 'field'] as const

export interface Change {
  input?: Force[]
  dynamics?: Dynamics
}
export interface Recording {
  /** WVR1/2 依赖旧版主轴严格截断；重新导出时不能改写规则。 */
  strictSweep?: boolean
  count: number
  start: number
  cursor: number
  manual: number[]
  contacts: number[]
  checks: number[]
  commands: Map<number, Change>
  incident?: Incident
}

export function poseCheck(pose: Float32Array) {
  const words = new Uint32Array(pose.buffer, pose.byteOffset, pose.length)
  let value = 2166136261
  for (let i = 0; i < words.length; i++) {
    value = Math.imul(value ^ words[i]!, 16777619)
  }
  return value >>> 0
}

function valid(ok: boolean): asserts ok {
  if (!ok) {
    throw new Error('录制内容无效或已损坏')
  }
}

/** 可复制的五位变长编码；空步只计跨度，连续相同输入只存一次，坐标保留全部浮点位。 */
export function packRecording(record: Recording) {
  if (record.start > maxPrefix) {
    throw new Error('场景已运行超过一小时，请重新进入后录制')
  }
  const bits = new DataView(new ArrayBuffer(8))
  let text = record.strictSweep ? record.incident ? strictIncident : strictMagic : magic
  function put(n: number) {
    do {
      text += alphabet[(n & 31) + (n >= 32 ? 32 : 0)]
      n >>>= 5
    } while (n)
  }
  function real(n: number) {
    bits.setFloat64(0, n)
    put(bits.getUint32(0))
    put(bits.getUint32(4))
  }
  put(record.count)
  put(record.start)
  put(record.contacts.length - 1)
  put(record.cursor)
  if (!record.strictSweep) {
    put(Number(!!record.incident))
  }
  if (record.incident) {
    for (const field of fields) {
      put(record.incident[field])
    }
  }
  put(record.manual.length)
  for (const index of record.manual) {
    put(index)
  }
  let previous = 0
  for (const n of record.contacts) {
    const delta = n - previous
    put(delta < 0 ? -delta * 2 - 1 : delta * 2)
    previous = n
  }
  for (const check of record.checks) {
    put(check)
  }
  let last = 0
  let run = 0
  let prior = ''
  for (const [step, { dynamics, input }] of record.commands) {
    const header = text
    text = ''
    put((dynamics ? 4 : 0) + (input?.length ?? 0))
    if (dynamics) {
      put(dynamics.gravity)
      put(Math.round(dynamics.restitution * 100))
      put(Math.round(dynamics.friction * 100))
    }
    if (input) {
      for (const action of input) {
        put(kinds.indexOf(action.kind) * 2 + action.slot)
        put(action.id)
        for (const x of action.target) {
          real(x)
        }
      }
    }
    const encoded = text
    text = header
    if (prior === encoded && step === last + 1) {
      run++
    }
    else {
      if (prior) {
        put(run)
      }
      put(step - last)
      text += encoded
      run = 1
      prior = encoded
    }
    last = step
    if (text.length > maxArchive - 8) {
      throw new Error('压缩后超过 4 MiB，请缩短录制')
    }
  }
  if (prior) {
    put(run)
  }
  if (text.length + 8 > maxArchive) {
    throw new Error('压缩后超过 4 MiB，请缩短录制')
  }
  return text + replayChecksum(text)
}

/** 外部文件仅含白名单指令。先完整检查再建世界，绝不向 WASM 内存写入文件字节。 */
export function unpackRecording(code: string, count: number): Recording {
  const strictSweep = code.startsWith(strictMagic) || code.startsWith(strictIncident)
  if (code.length > maxArchive || (!strictSweep && !code.startsWith(magic))) {
    throw new Error('录制版本不兼容或超过 4 MiB')
  }
  const end = code.length - 8
  valid(code.slice(end) === replayChecksum(code.slice(0, end)))
  let cursor = magic.length
  function get(max = 0xFFFFFFFF) {
    let value = 0
    for (let shift = 0; shift <= 30 && cursor < end; shift += 5) {
      const part = alphabet.indexOf(code[cursor++]!)
      valid(part >= 0)
      value += (part & 31) * 2 ** shift
      if (part < 32) {
        valid(value <= max && (!shift || part > 0))
        return value
      }
    }
    throw new Error('录制数据被截断')
  }
  const bits = new DataView(new ArrayBuffer(8))
  function real() {
    bits.setUint32(0, get())
    bits.setUint32(4, get())
    const n = bits.getFloat64(0)
    valid(Math.abs(n) <= 1e6)
    return n
  }
  const scene = get(10000)
  if (scene !== count) {
    throw new Error(`请在 ${scene} 体场景打开此录制`)
  }
  const start = get(maxPrefix)
  const length = get(maxSteps)
  const at = get(length)
  const profiled = strictSweep ? code.startsWith(strictIncident) : get(1) === 1
  let incident: Incident | undefined
  if (profiled) {
    incident = {} as Incident
    for (const field of fields) {
      incident[field] = get()
    }
    valid(incident.step >= start && incident.step <= start + length && incident.threshold > 0 && incident.hotId <= count)
  }
  const manual = Array.from({ length: get(2) }, () => get(length))
  valid(start > 0 && new Set(manual).size === manual.length && manual.every(index => index % keyInterval !== 0))
  const contacts: number[] = []
  const checks: number[] = []
  let total = 0
  for (let i = 0; i <= length; i++) {
    const d = get()
    total += d % 2 ? -(d + 1) / 2 : d / 2
    valid(total >= 0 && total <= (count + 6) ** 2)
    contacts.push(total)
  }
  for (let i = 0; i <= Math.ceil(length / keyInterval); i++) {
    checks.push(get())
  }
  let last = 0
  const commands = new Map<number, Change>()
  while (cursor < end) {
    const delta = get(start + length - last)
    const flags = get(6)
    valid(delta > 0 && !!flags && flags !== 3)
    const change: Change = {}
    if (flags & 4) {
      change.dynamics = { gravity: get(30), restitution: get(100) / 100, friction: get(100) / 100 }
    }
    for (let j = 0; j < (flags & 3); j++) {
      const action = get(5)
      const slot = action % 2
      valid(change.input?.[0]?.slot !== slot)
      const input = change.input ??= []
      input.push({ kind: kinds[action >> 1]!, slot, id: get(count - 1), time: 0, target: [real(), real(), real()] })
    }
    last += delta
    const run = get(start + length - last + 1)
    valid(run > 0)
    for (let i = 0; i < run; i++) {
      commands.set(last + i, change)
    }
    last += run - 1
  }
  return { count, start, cursor: at, contacts, checks, commands, manual, incident, strictSweep }
}
