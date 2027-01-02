import type { Progress } from '../solverBreakdown'

declare const worker: {
  onMessage: (listener: (message: { id: number, short: boolean }) => void) => void
  postMessage: (message: object) => void
}

type Trial = Generator<Progress, Progress> | AsyncGenerator<Progress, Progress>

/** 微信 Worker 不依赖定时器，页面每确认一次才推进一个切片。 */
export function measure(create: (short: boolean) => Promise<Trial>) {
  let job: Trial | undefined
  let sequence = 0
  worker.onMessage(async ({ id, short }) => {
    try {
      if (id !== ++sequence) {
        throw new Error('求解取样请求乱序')
      }
      if (id === 1) {
        job = await create(short)
      }
      if (!job) {
        throw new Error('未初始化求解器')
      }
      const { value, done } = await job.next()
      worker.postMessage({ id, ...value, finished: !!done })
      if (done) {
        job = undefined
      }
    }
    catch (error) {
      job = undefined
      worker.postMessage({ id, error: String(error) })
    }
  })
}
