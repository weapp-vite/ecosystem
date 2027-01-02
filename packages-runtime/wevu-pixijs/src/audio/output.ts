import type { AudioMixer } from './mixer'

interface OutputBuffer {
  getChannelData: (channel: number) => Float32Array
}

interface OutputSource<Destination = never> {
  buffer: OutputBuffer | null
  onended?: ((...args: never[]) => void) | null
  // 浏览器和微信的目标节点类型不同，只将同一个上下文的 destination 传回宿主。
  connect: (destination: Destination) => void
  disconnect: () => void
  start: (when: number) => void
  stop: () => void
}

/** 浏览器 AudioContext 和微信 createWebAudioContext 的立体声输出子集。 */
export interface WebAudioOutputContext<Destination = unknown> {
  readonly currentTime: number
  readonly destination: Destination
  readonly state: string
  resume: () => Promise<unknown>
  createBuffer: (channels: number, frames: number, sampleRate: number) => OutputBuffer
  createBufferSource: () => OutputSource<NoInfer<Destination>>
}

export interface WebAudioOutputOptions {
  /** 每个声道一块的帧数，至少 10 毫秒且最多 16384 帧；默认约 20 毫秒。 */
  blockSize?: number
  /** 启动后的补帧失败会停止输出并通知此回调；省略时记录警告。 */
  onError?: (error: unknown) => void
}

/** 只管理本次输出创建的节点，不接管混音器和宿主上下文。 */
export interface WebAudioOutput {
  /** 已提交播放队列且宿主正在运行。 */
  readonly running: boolean
  /** 累计成功提交的混音帧数，包含已排队但未播放的帧，停止时不清零。 */
  readonly submittedFrames: number
  /** 在用户手势中调用；必要时恢复上下文，启动失败时拒绝。 */
  start: () => Promise<void>
  /** 取消尚未完成的启动，丢弃已排队的音频；可以重新启动。 */
  stop: () => void
  /** 永久停止输出。调用方关闭宿主上下文前应先释放输出。 */
  dispose: () => void
}

interface Playback {
  sources: Set<OutputSource>
  nextTime: number
  starting?: Promise<void>
}

const queueDepth = 3

function warn(error: unknown) {
  // eslint-disable-next-line no-console
  console.warn('Web Audio output failed', error)
}

function release(source: OutputSource, stop: boolean) {
  // 宿主可能已自行结束节点；停止失败仍须断开连接并继续回收其余节点。
  try {
    if (stop) {
      source.stop()
    }
  }
  catch (error) {
    warn(error)
  }
  try {
    source.disconnect()
  }
  catch (error) {
    warn(error)
  }
  try {
    source.onended = null
  }
  catch (error) {
    warn(error)
  }
}

/** 以宿主音频时钟连续排队三块立体声数据，播放完一块才复用其缓冲区。创建时不启动。 */
export function createWebAudioOutput<Destination>(
  mixer: Pick<AudioMixer, 'sampleRate' | 'render'>,
  context: WebAudioOutputContext<Destination>,
  options: WebAudioOutputOptions = {},
): WebAudioOutput {
  const { sampleRate } = mixer
  const { blockSize = Math.ceil(sampleRate / 50), onError = warn } = options
  if (!Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 192000) {
    throw new RangeError('Audio mixer sampleRate must be an integer from 8000 to 192000')
  }
  if (!Number.isInteger(blockSize) || blockSize < Math.ceil(sampleRate / 100) || blockSize > 16384) {
    throw new RangeError('Web Audio blockSize must cover at least 10 ms and be at most 16384 frames')
  }
  const duration = blockSize / sampleRate
  // 浏览器可能把 currentTime 舍入到 100 毫秒。超过容差仍不停收到结束事件时不能继续预排。
  const maxLead = queueDepth * duration + 0.1
  let playback: Playback | undefined
  let submittedFrames = 0
  let disposed = false

  function stop() {
    const current = playback
    playback = undefined
    if (current) {
      for (const source of current.sources) {
        release(source, true)
      }
      current.sources.clear()
    }
  }

  function submit(current: Playback, buffer: OutputBuffer) {
    if (current.nextTime > context.currentTime + maxLead) {
      throw new Error('Web Audio playback ran ahead of the context clock')
    }
    // start 后宿主可能移交底层数据，下一次混音必须重新取得通道视图。
    mixer.render(buffer.getChannelData(0), buffer.getChannelData(1))
    if (current !== playback) {
      return
    }
    const source = context.createBufferSource()
    let ended = false
    try {
      source.buffer = buffer
      source.connect(context.destination)
      source.onended = () => {
        ended = true
        if (current !== playback || !current.sources.delete(source)) {
          return
        }
        release(source, false)
        try {
          submit(current, buffer)
        }
        catch (error) {
          if (current === playback) {
            stop()
            onError(error)
          }
        }
      }
      // 回调迟到时从当前时刻续播，不追补过去的块，也不以 JS 回调间隔计时。
      const when = Math.max(context.currentTime, current.nextTime)
      source.start(when)
      if (ended) {
        throw new Error('Web Audio source ended synchronously during start')
      }
      current.nextTime = when + duration
      submittedFrames += blockSize
    }
    catch (error) {
      release(source, false)
      throw error
    }
    if (current === playback) {
      current.sources.add(source)
    }
    else {
      release(source, true)
    }
  }

  async function prime(current: Playback) {
    try {
      const state = context.state
      if (state === 'closed') {
        throw new Error('Web Audio context is closed')
      }
      await (state === 'running' ? undefined : context.resume())
      if (current !== playback) {
        return
      }
      if (context.state !== 'running') {
        throw new Error('Web Audio context did not resume')
      }
      for (let i = current.sources.size; i < queueDepth; i++) {
        if (current !== playback) {
          break
        }
        submit(current, context.createBuffer(2, blockSize, sampleRate))
      }
    }
    catch (error) {
      if (current === playback) {
        stop()
        throw error
      }
    }
    finally {
      current.starting = undefined
    }
  }

  return {
    get running() { return !!playback?.sources.size && context.state === 'running' },
    get submittedFrames() { return submittedFrames },
    start() {
      if (disposed) {
        return Promise.reject(new Error('Web Audio output is disposed'))
      }
      const current: Playback = playback ??= { sources: new Set<OutputSource>(), nextTime: 0 }
      return current.starting ??= prime(current)
    },
    stop,
    dispose() {
      disposed = true
      stop()
    },
  }
}
