import { createReplayTape } from './replay/tape'

export * from './replay/tape'

export interface PhysicsReplayOptions<Command> {
  /** 包含场景、内核版本、种子和固定步长的稳定标识。 */
  scene: string
  /** 当前实例独占的定长状态。不能在回放期间增长、转移或由其他线程写入。 */
  memory: ArrayBufferLike | Uint8Array
  /** 仅接受场景白名单中的 JSON 指令；无指令步使用 undefined，不经过此函数。 */
  validate: (value: unknown) => boolean
  /** 同步推进一个固定步。所有影响下一步的可变状态都应保存在 memory 中。 */
  step: (command: Command | undefined, index: number) => void
  /** 默认逐字节核对；大型世界可提供确定性的无符号 32 位状态摘要。 */
  checksum?: () => number
  keyInterval?: number
  maxSteps?: number
  maxMarks?: number
  /** 本地指令总长及导入导出的字符数上限，默认 4194304。 */
  maxChars?: number
}

type Frame = [command: string | null, check: number]
const magic = 'WVP1.'

/** 兼容文本录制的损坏检测，不证明内容来源。 */
export function replayChecksum(text: string) {
  let a = 1
  let b = 0
  for (let i = 0; i < text.length; i++) {
    a = (a + text.charCodeAt(i)) % 65521
    b = (b + a) % 65521
  }
  return (b * 65536 + a).toString(16).padStart(8, '0')
}

function valid(ok: boolean): asserts ok {
  if (!ok) {
    throw new Error('Invalid physics replay')
  }
}

// 禁止 JSON 静默丢弃字段、非有限值或自定义原型；限制嵌套深度也能拒绝循环引用。
function checkData(value: unknown, depth = 0) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value)) {
    return
  }
  valid(typeof value === 'object' && depth < 32)
  if (Array.isArray(value)) {
    for (const item of value) {
      checkData(item, depth + 1)
    }
  }
  else {
    valid(Object.getPrototypeOf(value) === Object.prototype)
    for (const [key, item] of Object.entries(value)) {
      valid(key !== '__proto__')
      checkData(item, depth + 1)
    }
  }
}

interface ArchiveLimits {
  scene: string
  keyInterval: number
  maxSteps: number
  maxMarks: number
  maxChars: number
}

/** 先验证整份指令，再为世界分配快照。外部文件不含可直接写入内存的字节。 */
function readArchive(code: string, limits: ArchiveLimits, decode: (text: string | null) => unknown) {
  const { scene, keyInterval, maxSteps, maxMarks, maxChars } = limits
  valid(code.length <= maxChars && code.startsWith(magic))
  valid(replayChecksum(code.slice(0, -8)) === code.slice(-8))
  const data: unknown = JSON.parse(code.slice(magic.length, -8))
  valid(Array.isArray(data) && data.length === 5)
  const [name, interval, cursor, marks, frames] = data
  valid(name === scene && interval === keyInterval && Array.isArray(frames) && frames.length > 0 && frames.length <= maxSteps + 1)
  valid(typeof cursor === 'number' && Number.isInteger(cursor) && cursor >= 0 && cursor < frames.length)
  valid(Array.isArray(marks) && marks.length <= maxMarks)
  const manual = new Set<number>()
  for (const mark of marks) {
    valid(Number.isInteger(mark) && mark > 0 && mark < frames.length && mark % keyInterval !== 0 && !manual.has(mark))
    manual.add(mark)
  }
  for (const frame of frames) {
    valid(Array.isArray(frame) && frame.length === 2 && Number.isInteger(frame[1]) && frame[1] === (frame[1] >>> 0))
    valid(frame[0] === null || typeof frame[0] === 'string')
    decode(frame[0])
  }
  valid(frames[0][0] === null)
  return { cursor, manual, frames: frames as Frame[] }
}

function physicsReplay<Command>(options: PhysicsReplayOptions<Command>, code?: string): PhysicsReplay<Command> {
  const { memory, scene, step, validate, keyInterval = 60, maxSteps = 18000, maxMarks = 2, maxChars = 4194304 } = options
  valid(typeof scene === 'string' && scene.length > 0 && scene.length <= maxChars && Number.isSafeInteger(maxChars))
  valid(typeof step === 'function' && typeof validate === 'function')
  const bytes = memory instanceof Uint8Array ? memory : new Uint8Array(memory)
  const checksum = options.checksum ?? (() => {
    let value = 2166136261
    for (let i = 0; i < bytes.length; i++) {
      value = Math.imul(value ^ bytes[i]!, 16777619)
    }
    return value >>> 0
  })
  function digest() {
    const value = checksum()
    valid(value === (value >>> 0))
    return value
  }
  function decode(text: string | null): Command | undefined {
    if (text === null) {
      return undefined
    }
    const value: unknown = JSON.parse(text)
    checkData(value)
    valid(validate(value))
    return value as Command
  }
  function replay([text, expected]: Frame, index: number) {
    step(text === null ? undefined : JSON.parse(text), index)
    if (digest() !== expected) {
      throw new Error(`Physics replay diverged at step ${index}`)
    }
  }
  const archive = code === undefined ? undefined : readArchive(code, { scene, keyInterval, maxSteps, maxMarks, maxChars }, decode)
  const tape = createReplayTape<Frame>({ memory: bytes, keyInterval, maxSteps, maxMarks, replay })
  const initial = digest()
  valid(!archive || archive.frames[0]![1] === initial)
  tape.capture([null, initial])
  let chars = 0
  if (archive) {
    const { frames, cursor, manual } = archive
    try {
      for (let i = 1; i < frames.length; i++) {
        const frame = frames[i]!
        replay(frame, i)
        tape.capture(frame)
        if (manual.has(i)) {
          tape.mark()
        }
      }
      tape.finish()
      tape.seek(cursor)
    }
    catch (error) {
      tape.leave('start')
      throw error
    }
  }
  return {
    get index() { return tape.index },
    get length() { return tape.length },
    get replay() { return tape.replay },
    get closed() { return tape.closed },
    get snapshotBytes() { return tape.snapshotBytes },
    get marked() { return tape.index >= 0 && tape.marked(tape.index) },
    get keys() { return tape.keys },
    step(command?: Command) {
      if (tape.replay || tape.closed) {
        throw new Error('Not recording')
      }
      let text: string | null = null
      if (command !== undefined) {
        checkData(command)
        text = JSON.stringify(command)
        valid(chars + text.length <= maxChars)
      }
      const input = decode(text)
      try {
        step(input, tape.index + 1)
        tape.capture([text, digest()])
        chars += text?.length ?? 0
      }
      catch (error) {
        tape.leave('start')
        throw error
      }
    },
    mark: tape.mark,
    finish: tape.finish,
    seek: tape.seek,
    seekSlice: tape.seekSlice,
    leave: tape.leave,
    export() {
      if (!tape.replay) {
        throw new Error('Finish recording before export')
      }
      const body = magic + JSON.stringify([scene, keyInterval, tape.index, tape.marks, tape.frames])
      valid(body.length + 8 <= maxChars)
      return body + replayChecksum(body)
    },
  }
}

export interface PhysicsReplay<Command> {
  readonly index: number
  /** 不计初始快照的物理步数，即最后一帧下标。 */
  readonly length: number
  readonly replay: boolean
  readonly closed: boolean
  readonly snapshotBytes: number
  readonly marked: boolean
  readonly keys: number
  step: (command?: Command) => void
  mark: () => boolean
  finish: () => void
  seek: (index: number) => void
  /** 限制单次重演步数。达到目标返回 true，未到达可在下一帧继续。 */
  seekSlice: (index: number, limit: number) => boolean
  leave: (target?: 'start' | 'end') => void
  export: () => string
}

/**
 * 创建时的内存是第 0 帧。每次 step 执行并记录一个固定步，到达 maxSteps 自动结束。
 * finish 后 seek 到任意已录帧；leave 恢复末帧并释放历史，传 'start' 则放弃录制。
 * 指令需为普通 JSON 数据，校验器须为纯函数。推进异常会回滚至起点并关闭录制。
 */
export function createPhysicsReplay<Command>(options: PhysicsReplayOptions<Command>): PhysicsReplay<Command> {
  return physicsReplay(options)
}

/** 在相同初态的独立实例中重建并定位保存的游标；校验或重演失败不改变初态。 */
export function importPhysicsReplay<Command>(code: string, options: PhysicsReplayOptions<Command>): PhysicsReplay<Command> {
  valid(typeof code === 'string')
  return physicsReplay(options, code)
}
