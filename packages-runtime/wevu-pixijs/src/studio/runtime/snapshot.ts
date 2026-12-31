/** 主线程请求。不依赖 DOM 或特定 Worker 类型，input 应能由宿主消息桥序列化。 */
export interface RuntimeStep<Input> {
  type: 'runtime-step'
  session: number
  seq: number
  input: Input
}

/** Worker 只回传约定大小的完整二进制快照，不依赖前一包。 */
export type RuntimeReply = {
  session: number
  seq: number
} & ({ type: 'runtime-frame', buffer: ArrayBuffer, cpuMs: number } | { type: 'runtime-error', reason: string })

export interface RuntimeSnapshot {
  session: number
  seq: number
  buffer: ArrayBuffer
  cpuMs: number
  roundTripMs: number
}

export interface RuntimeQueueOptions<Input> {
  /** 允许的完整二进制消息长度；多种固定规格可用于完整帧和差分帧。 */
  bytes: number | readonly number[]
  send: (message: RuntimeStep<Input>) => void
  /** 在途和已接收但未消费的快照共用槽位，默认双缓冲。 */
  capacity?: number
  /** 默认 60 Hz。设为 0 表示只由背压控制。 */
  intervalMs?: number
  timeoutMs?: number
  now?: () => number
}

interface Slot {
  sentAt: number
  frame?: RuntimeSnapshot
}

let nextSession = 0

/** 微信消息可能直接到达或包在 message 中；标准 Worker 则包在 data 中。 */
function unwrap(event: unknown) {
  if (!event || typeof event !== 'object') {
    return undefined
  }
  if ('session' in event) {
    return event
  }
  return 'message' in event ? event.message : 'data' in event ? event.data : undefined
}

/**
 * 将 receive 交给 Worker 的消息监听器；每次渲染先 take 再 step。step 返回 false 时
 * 未发送输入，调用方可合并到下次。不会为错过的间隔补发。超时、发送失败或错误包
 * 会使通道停止并抛错，重建 Worker 或处理故障后调用 reset，旧会话的迟到包自动丢弃。
 */
export function createRuntimeSnapshotQueue<Input>(options: RuntimeQueueOptions<Input>) {
  const { bytes, send, capacity = 2, intervalMs = 1000 / 60, timeoutMs = 15000, now = Date.now } = options
  const sizes = typeof bytes === 'number' ? [bytes] : [...bytes]
  if (!sizes.length || sizes.some(n => !Number.isSafeInteger(n) || n <= 0) || !Number.isSafeInteger(capacity) || capacity <= 0
    || !Number.isFinite(intervalMs) || intervalMs < 0 || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new RangeError('Invalid snapshot queue limits')
  }
  const slots = new Map<number, Slot>()
  let session = ++nextSession
  let sent = 0
  let consumed = 0
  let ready = 0
  let bufferedBytes = 0
  let nextDue = 0
  let blocked = 0
  let stale = 0
  let closed = false
  let fault: Error | undefined

  function fail(reason: unknown): never {
    slots.clear()
    ready = bufferedBytes = 0
    fault = reason instanceof Error ? reason : new Error(String(reason))
    throw fault
  }

  function check() {
    if (closed) {
      throw new Error('Snapshot queue closed')
    }
    if (fault) {
      throw fault
    }
    const time = now()
    for (const [seq, slot] of slots) {
      if (!slot.frame && time - slot.sentAt >= timeoutMs) {
        fail(new Error(`Snapshot ${seq} timed out`))
      }
    }
    return time
  }

  return {
    step(input: Input) {
      const time = check()
      if (slots.size === capacity) {
        blocked++
        return false
      }
      if (time < nextDue) {
        return false
      }
      // 正常的毫秒取整抖动不应逐帧累积；停顿超过一拍后从当前时刻重新排程。
      nextDue = sent === 0 || time >= nextDue + intervalMs ? time + intervalMs : nextDue + intervalMs
      slots.set(++sent, { sentAt: time })
      try {
        send({ type: 'runtime-step', session, seq: sent, input })
      }
      catch (error) {
        fail(error)
      }
      return true
    },
    receive(event: unknown) {
      const message = unwrap(event) as RuntimeReply | undefined
      if (closed || fault || (message?.type !== 'runtime-frame' && message?.type !== 'runtime-error')) {
        return false
      }
      const slot = slots.get(message.seq)
      if (message.session !== session || !slot || slot.frame) {
        stale++
        return false
      }
      const time = check()
      if (message.type === 'runtime-error') {
        fail(new Error(message.reason))
      }
      if (!(message.buffer instanceof ArrayBuffer) || !sizes.includes(message.buffer.byteLength)
        || !Number.isFinite(message.cpuMs) || message.cpuMs < 0) {
        fail(new Error('Malformed worker snapshot'))
      }
      slot.frame = {
        session,
        seq: message.seq,
        buffer: message.buffer,
        cpuMs: message.cpuMs,
        roundTripMs: Math.max(0, time - slot.sentAt),
      }
      ready++
      bufferedBytes += message.buffer.byteLength
      return true
    },
    /** 乱序到达时等待最早的在途帧，不跳帧也不重复交付。 */
    take() {
      check()
      const frame = slots.get(consumed + 1)?.frame
      if (frame) {
        slots.delete(++consumed)
        ready--
        bufferedBytes -= frame.buffer.byteLength
      }
      return frame
    },
    stats() {
      return {
        session,
        sent,
        consumed,
        ready,
        inFlight: slots.size - ready,
        bufferedBytes,
        blocked,
        stale,
        closed,
        fault: fault?.message,
      }
    },
    reset() {
      if (closed) {
        throw new Error('Snapshot queue closed')
      }
      slots.clear()
      session = ++nextSession
      fault = undefined
      sent = consumed = ready = bufferedBytes = nextDue = blocked = stale = 0
    },
    /** 不接管宿主 Worker 的生命周期；销毁后忽略迟到消息。 */
    dispose() {
      closed = true
      slots.clear()
      ready = bufferedBytes = 0
    },
  }
}

/**
 * 在专用 Worker 入口注册返回的函数。simulate 同步计算一步并返回完整 ArrayBuffer；
 * send 负责 postMessage，可用宿主支持的转移列表。相同请求不会重复推进模拟。
 */
export function createRuntimeSnapshotHandler<Input>(
  simulate: (input: Input, seq: number, session: number) => ArrayBuffer,
  send: (reply: RuntimeReply) => void,
  now: () => number = Date.now,
) {
  let current = 0
  let last = 0
  let failed = false
  return (event: unknown) => {
    const request = unwrap(event) as RuntimeStep<Input> | undefined
    if (request?.type !== 'runtime-step') {
      return false
    }
    const { session, seq } = request
    if (!Number.isSafeInteger(session) || session < 1 || !Number.isSafeInteger(seq) || session < current
      || (session === current && failed) || seq !== (session === current ? last + 1 : 1)) {
      return false
    }
    current = session
    last = seq
    failed = false
    const start = now()
    let buffer: ArrayBuffer
    try {
      buffer = simulate(request.input, seq, session)
    }
    catch (error) {
      // 同一会话中已发出但尚未执行的请求不能在半更新的模拟状态上继续推进。
      failed = true
      send({ type: 'runtime-error', session, seq, reason: String(error) })
      return true
    }
    try {
      send({ type: 'runtime-frame', session, seq, buffer, cpuMs: Math.max(0, now() - start) })
    }
    catch (error) {
      // 物理已推进，消息却未成功交付；后续差分不再有可信的接收端基准。
      failed = true
      throw error
    }
    return true
  }
}
