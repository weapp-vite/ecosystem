import type { Command, Received, Reply, Request } from './denseProfile'
import { verifyStamp } from './denseDiagnostic.ts'
import { profileWorld, sampleSeries } from './denseProfile.ts'

interface Channel {
  postMessage: (command: Request) => void
  onMessage: (receive: (data: Reply) => void) => void
  onError: (fail: (reason: unknown) => void) => void
  terminate: () => void
}

type Mode = 'page' | 'pageSplit' | 'worker' | 'workerSplit' | 'two'
const names = { page: '页面整步', pageSplit: '页面分段', worker: '单在途整步', workerSplit: '单在途分段', two: '双在途整步' }
const order: Mode[] = ['page', 'worker', 'two', 'workerSplit', 'pageSplit']

/** 每组单独排空。只用页面发收时间计算往返，绝不拿 Worker 的绝对时间减页面时间。 */
function channelClient(channel: Channel) {
  let seq = 0
  let error: Error | undefined
  let receive: ((reply: Reply) => void) | undefined
  let abort: ((reason: unknown) => void) | undefined
  function fail(reason: unknown) {
    error ??= new Error(String(reason))
    abort?.(error)
  }
  channel.onError(fail)
  channel.onMessage((reply) => {
    if (receive) {
      receive(reply)
    }
    else {
      fail('收到未请求的 Worker 回包')
    }
  })
  function check() {
    if (error) {
      throw error
    }
  }
  return {
    check,
    stop() {
      fail('诊断已停止')
      channel.terminate()
    },
    async batch(command: Command, n = 1, depth = 1, consume?: (data: Received) => void) {
      check()
      const first = seq + 1
      const sent = new Float64Array(depth)
      let received = 0
      let last = Date.now()
      const watchdog = setInterval(() => {
        if (Date.now() - last > 15000) {
          fail(`Worker 超时：${command.op}`)
        }
      }, 1000)
      try {
        return await new Promise<Reply>((resolve, reject) => {
          abort = reject
          function post() {
            const id = ++seq
            sent[id % depth] = Date.now()
            channel.postMessage({ ...command, id })
          }
          receive = (reply) => {
            try {
              const end = Date.now()
              const rtt = end - sent[reply.id % depth]!
              if (reply.error || reply.id !== first + received || reply.id > seq || !(rtt >= 0 && rtt <= 15000) || end < last) {
                throw new Error(reply.error || 'Worker 步序、时钟或响应时间异常')
              }
              last = end
              if (seq < first + n - 1) {
                post()
              }
              consume?.({ ...reply, rtt })
              if (++received === n) {
                resolve(reply)
              }
            }
            catch (reason) {
              fail(reason)
            }
          }
          for (let i = 0; i < Math.min(n, depth); i++) {
            post()
          }
        })
      }
      finally {
        clearInterval(watchdog)
        receive = abort = undefined
      }
    },
  }
}

type Notify = (stage: string, completed: number, row?: string) => void

/** 正序后按原步号逆序重放。每次只让一端推进，避免主线程与 Worker 同时跑满。 */
export function compareExecution(channel: Channel, count: number, short: boolean, update: Notify) {
  const client = channelClient(channel)
  const warm = short ? 6 : 60
  const steps = short ? 4 : 20
  let stopped = false
  function stop() {
    if (!stopped) {
      stopped = true
      client.stop()
    }
  }
  async function pause() {
    await new Promise<void>(resolve => setTimeout(resolve, 0))
    client.check()
  }
  async function bridge(payload: boolean) {
    const op = payload ? 'pose' : 'empty'
    const bytes = payload ? count * 28 : 0
    let total = 0
    await client.batch({ op }, steps, 1, ({ data, rtt }) => {
      if ((data?.byteLength ?? 0) !== bytes) {
        throw new Error('空载对照的回包长度异常')
      }
      total += rtt
    })
    return (total / steps).toFixed(2)
  }
  async function run(load: (imports: Record<string, never>) => Promise<{ exports: unknown }>) {
    try {
      update('Worker 建场', 0)
      const remote = Date.now()
      await client.batch({ op: 'init', count })
      const page = Date.now()
      const instance = await load({})
      client.check()
      const main = profileWorld(instance, count)
      const ready = Date.now()
      let step = 0
      while (step < warm) {
        update(`Worker 预热 ${step}/${warm}`, 0)
        const reply = await client.batch({ op: 'warm', target: warm })
        if (!(reply.step! > step && reply.step! <= warm)) {
          throw new Error('Worker 未按约定预热')
        }
        step = reply.step!
      }
      step = 0
      while (step < warm) {
        update(`页面预热 ${step}/${warm}`, 0)
        await pause()
        step = main.warm(warm)
      }
      const memory = (instance.exports as { memory: { buffer: ArrayBuffer } }).memory.buffer.byteLength
      update('回包校准', 0, `实例化与建场：页面 ${ready - page} ms · Worker 请求至就绪 ${page - remote} ms · 页面线性内存 ${memory / 1024} KiB`)
      await client.batch({ op: 'empty' })
      await client.batch({ op: 'pose' })
      const bridgeBefore = `${await bridge(false)} / ${await bridge(true)}`
      let stamp = ''
      let completed = 0
      for (const reverse of [false, true]) {
        const round = reverse ? '反序' : '正序'
        const byMode = new Map<Mode, ReturnType<ReturnType<typeof sampleSeries>['finish']>>()
        for (const mode of reverse ? order.slice().reverse() : order) {
          const split = mode === 'pageSplit' || mode === 'workerSplit'
          const label = `${round} · ${names[mode]}`
          update(label, completed)
          await pause()
          const series = sampleSeries(count, warm, steps, split)
          if (mode === 'page' || mode === 'pageSplit') {
            main.reset()
            for (let i = 0; i < steps; i++) {
              await pause()
              const reply = main.run(split ? 'split' : 'fused', i + 1)
              series.add({ ...reply, rtt: 0 }, true)
            }
          }
          else {
            const reply = await client.batch({ op: 'reset' })
            if (reply.step !== warm) {
              throw new Error('未恢复 Worker 快照')
            }
            await client.batch({ op: split ? 'split' : 'fused' }, steps, mode === 'two' ? 2 : 1, data => series.add(data))
          }
          const row = series.finish()
          if (!stamp) {
            stamp = row.stamp
            update(label, 0, `第 ${warm + 1}–${warm + steps} 步 · 首尾位姿摘要 ${row.firstPose}/${row.lastPose} · 候选/接触均值 ${row.candidates.toFixed(1)}/${row.contacts.toFixed(1)}`)
          }
          verifyStamp(row.stamp, stamp)
          byMode.set(mode, row)
          update(label, ++completed, `${label} · ${row.text}`)
        }
        const local = byMode.get('page')!.kernel
        const remote = byMode.get('worker')!.kernel
        // 毫秒时钟下，过短的组只报告原始样本，不给出虚假的加速比。
        const insufficient = [...byMode.values()].some(row => row.kernel * steps < 5)
        const comparison = insufficient
          ? '整组内核不足 5 个时钟刻度，不比较倍率'
          : `内核 Worker/页面 ${(remote / local).toFixed(2)}× · 分段相对整步：页面 ${(byMode.get('pageSplit')!.kernel - local).toFixed(2)} ms · Worker ${(byMode.get('workerSplit')!.kernel - remote).toFixed(2)} ms`
        update(`${round}校验通过`, completed, `${round} · ${comparison}`)
      }
      const large = await bridge(true)
      const small = await bridge(false)
      client.check()
      update('物理输出一致', completed, `无物理单在途往返均值 · 空包 / ${count * 28} B 回包\n前测 ${bridgeBefore} ms · 后测 ${small} / ${large} ms\n10 组首尾位姿摘要及逐步候选、接触一致。`)
    }
    finally {
      stop()
    }
  }
  return { run, stop }
}
