export interface ReplayTapeOptions<Frame, Sample> {
  /** 独占的固定长度内存，必须包含推进下一步所需的全部可变状态。 */
  memory: ArrayBufferLike | Uint8Array
  keyInterval: number
  maxSteps: number
  /** 默认允许额外保留两个手动检查点。 */
  maxMarks?: number
  /** 预录最近一至两个关键帧区间，调用 pin 后停止淘汰旧帧。 */
  rolling?: boolean
  /** 从上一帧推进一步并核对结果；不一致时抛错。 */
  replay: (frame: Frame, index: number) => void
  /** 可选的只读观测，如接触对；返回值不能引用随后会被改写的视图。 */
  observe?: (frame: Frame) => Sample
  progress?: (index: number, target: number) => void
}

interface Snapshot<Sample> {
  index: number
  bytes: Uint8Array
  previous?: Sample
  current?: Sample
}

/**
 * 已有固定步循环和专用指令格式时使用。首帧只拍快照，后续每推进一步调用一次 capture。
 * 帧归时间轴所有，不能再修改。自动快照等比稀疏化，含尾帧最多六份，另加手动标记。
 * finish 后可反复 seek；leave 恢复录制末帧，传入 'start' 则回滚到首帧。两者均释放历史。
 */
export function createReplayTape<Frame, Sample = never>(options: ReplayTapeOptions<Frame, Sample>) {
  const { memory, keyInterval, maxSteps, maxMarks = 2, observe, progress, replay } = options
  const bytes = memory instanceof Uint8Array ? memory : new Uint8Array(memory)
  let rolling = options.rolling ?? false
  if (!bytes.byteLength || !Number.isSafeInteger(keyInterval) || keyInterval < 1
    || !Number.isSafeInteger(maxSteps) || maxSteps < 1 || (rolling && maxSteps <= keyInterval * 2)
    || !Number.isSafeInteger(maxMarks) || maxMarks < 0) {
    throw new RangeError('Invalid replay limits')
  }
  const frames: Frame[] = []
  const snapshots: Snapshot<Sample>[] = []
  const manual: number[] = []
  let spare: Uint8Array | undefined
  let stride = keyInterval
  let index = -1
  let previous: Sample | undefined
  let current: Sample | undefined
  let finished = false
  let closed = false

  function active() {
    if (closed || index < 0) {
      throw new Error('Replay tape is closed or empty')
    }
  }
  function checkIndex(at: number) {
    if (!Number.isInteger(at) || at < 0 || at >= frames.length) {
      throw new RangeError('Invalid replay index')
    }
  }
  function save() {
    if (!snapshots.some(s => s.index === index)) {
      const copy = spare ?? new Uint8Array(bytes.byteLength)
      spare = undefined
      copy.set(bytes)
      snapshots.push({ index, bytes: copy, previous, current })
    }
  }
  function restore(snapshot: Snapshot<Sample>) {
    bytes.set(snapshot.bytes)
    index = snapshot.index
    previous = snapshot.previous
    current = snapshot.current
  }
  function nearest(to: number) {
    checkIndex(to)
    let best = snapshots[0]!
    for (const snapshot of snapshots) {
      if (snapshot.index <= to && snapshot.index > best.index) {
        best = snapshot
      }
    }
    return best
  }
  function marked(at: number) {
    return at % keyInterval === 0 || manual.includes(at) || (finished && at === frames.length - 1)
  }
  function finish() {
    active()
    if (!finished) {
      save()
      finished = true
    }
  }
  function sample(frame: Frame) {
    previous = current
    current = observe?.(frame)
  }
  function seekSlice(to: number, limit: number) {
    active()
    if (!finished) {
      throw new Error('Finish recording before seeking')
    }
    checkIndex(to)
    if (!Number.isSafeInteger(limit) || limit < 1) {
      throw new RangeError('Invalid replay step budget')
    }
    if (to < index || to > index + 1) {
      const key = nearest(to)
      if (to < index || key.index > index) {
        restore(key)
      }
    }
    // 分段边界也是有效状态。保留该处前后两帧观测，允许中途改向或换目标。
    const end = Math.min(to, index + limit)
    try {
      while (index < end) {
        const frame = frames[++index]!
        replay(frame, index)
        if (index >= end - 1) {
          sample(frame)
        }
        progress?.(index, to)
      }
    }
    catch (error) {
      restore(nearest(frames.length - 1))
      throw error
    }
    return index === to
  }
  function roll() {
    frames.splice(0, keyInterval)
    for (let i = snapshots.length - 1; i >= 0; i--) {
      const snapshot = snapshots[i]!
      snapshot.index -= keyInterval
      if (snapshot.index < 0) {
        spare = snapshot.bytes
        snapshots.splice(i, 1)
      }
    }
    for (let i = manual.length - 1; i >= 0; i--) {
      const at = manual[i]! - keyInterval
      if (at < 0) {
        manual.splice(i, 1)
      }
      else {
        manual[i] = at
      }
    }
  }
  return {
    get index() { return index },
    get length() { return frames.length - 1 },
    get replay() { return finished && !closed },
    get closed() { return closed },
    get snapshotBytes() { return (snapshots.length + Number(!!spare)) * bytes.byteLength },
    get frames(): readonly Frame[] { return frames },
    get marks(): readonly number[] { return manual },
    get previous() { return index > 0 ? previous : undefined },
    get current() { return current },
    get canMark() { return index >= 0 && !marked(index) && manual.length < maxMarks },
    get keys() {
      const last = frames.length - 1
      return last < 0 ? 0 : 1 + Math.floor(last / keyInterval) + manual.length + Number(finished && last % keyInterval !== 0 && !manual.includes(last))
    },
    marked,
    nearest(to: number) { return nearest(to).index },
    pin() { rolling = false },
    capture(frame: Frame) {
      if (closed || finished) {
        throw new Error('Not recording')
      }
      if (rolling && index === keyInterval * 2) {
        roll()
      }
      frames.push(frame)
      index = frames.length - 1
      sample(frame)
      if (index > stride * 4) {
        stride *= 2
        for (let i = snapshots.length - 1; i >= 0; i--) {
          const at = snapshots[i]!.index
          if (at % stride && !manual.includes(at)) {
            snapshots.splice(i, 1)
          }
        }
      }
      if (index % stride === 0) {
        save()
      }
      if (index === maxSteps) {
        finish()
      }
    },
    mark() {
      active()
      if (marked(index) || manual.length >= maxMarks) {
        return false
      }
      save()
      manual.push(index)
      return true
    },
    finish,
    /** 最多重演 limit 步。返回 false 时让出执行权，随后传入相同目标继续。 */
    seekSlice,
    seek(to: number) {
      seekSlice(to, maxSteps)
    },
    leave(target: 'start' | 'end' = 'end') {
      active()
      if (target === 'start' || finished) {
        restore(nearest(target === 'start' ? 0 : frames.length - 1))
      }
      frames.length = snapshots.length = manual.length = 0
      spare = previous = current = undefined
      index = -1
      closed = true
    },
  }
}
