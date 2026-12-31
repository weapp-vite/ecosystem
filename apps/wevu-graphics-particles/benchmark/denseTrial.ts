import type { Camera3D } from '@wevu/pixijs/3d'
import type { Phases, Reading } from './denseDiagnostic'
import type { Driver } from './scheduling'
import initLarge from '@wevu/pixijs/dense3d-large.wasm?init'
import { createInterpolatedRigidBatch3D } from '@wevu/pixijs/physics'
import { capacityTrial } from './denseCapacity'
import { fixedWorld, loads, phaseCosts, range, verifyStamp } from './denseDiagnostic'
import { runDenseWorker } from './denseWorker'

interface Reply { step: number, sample: Reading, profile: Phases, error?: string }
type Update = (title: string, row?: string) => void
const workerPath = 'workers/diagnostic.js'

/** 全程只有一个在途命令；每次切换 Worker 前必须先退出旧实例。 */
function probeClient() {
  const worker = wx.createWorker(workerPath)
  let pending: { resolve: (reply: Reply) => void, reject: (reason: unknown) => void } | undefined
  let failure: unknown
  let stopped = false
  function fail(reason: unknown) {
    failure = reason
    pending?.reject(reason)
  }
  worker.onError?.(event => fail(event.error ?? event))
  worker.onProcessKilled?.(() => fail('Worker 已回收'))
  worker.onMessage((message) => {
    const reply = ('message' in message ? message.message : message) as Reply
    if (reply.error) {
      fail(reply.error)
    }
    else {
      pending?.resolve(reply)
    }
  })
  async function call(op: string, options: Record<string, number | boolean> = {}) {
    if (failure) {
      throw failure
    }
    const started = Date.now()
    const timer = setInterval(() => {
      if (Date.now() - started > 15000) {
        fail(`诊断 Worker 超时：${op}`)
      }
    }, 1000)
    try {
      return await new Promise<Reply>((resolve, reject) => {
        pending = { resolve, reject }
        worker.postMessage({ op, ...options })
      })
    }
    finally {
      clearInterval(timer)
      pending = undefined
    }
  }
  return {
    stop() {
      if (!stopped) {
        stopped = true
        fail('压测中止')
        worker.terminate()
      }
    },
    async prepare(count: number, probe: boolean, target: number) {
      await call('start', { count, stage: Number(probe) })
      await this.advance(target)
    },
    async advance(target: number, progress?: (step: number) => void) {
      let step = 0
      while (step < target) {
        const reply = await call('advance', { target, late: !!progress })
        if (!(reply.step > step && reply.step <= target)) {
          throw new Error('Worker 未按预期推进')
        }
        step = reply.step
        progress?.(step)
      }
    },
    async read(debug = false, late = false) {
      return (await call('measure', { debug, late })).sample
    },
    async phase(stage: number) {
      return (await call('profile', { stage })).profile
    },
  }
}

type Client = ReturnType<typeof probeClient>

async function compareThreads(client: Client, count: number, warm: number, rounds: number, pause: () => Promise<void>) {
  await client.prepare(count, false, warm)
  const main = fixedWorld(await initLarge({}), count)
  await pause()
  while (main.march(warm, 12) < warm) {
    await pause()
  }
  const snapshot = main.save()
  const run = () => main.measure(snapshot, false)
  const expected = run().stamp
  verifyStamp((await client.read()).stamp, expected)
  const local: number[] = []
  const remote: number[] = []
  for (let i = 0; i < rounds; i++) {
    await pause()
    const a = i % 2 ? undefined : run()
    const b = await client.read()
    const page = a ?? run()
    verifyStamp(page.stamp, expected)
    verifyStamp(b.stamp, expected)
    local.push(page.ms)
    remote.push(b.ms)
  }
  return { text: `${count} 体 · 主 ${range(local)} · Worker ${range(remote)} · ${Math.ceil(5000 / count)} 步/组`, expected, remote }
}

async function profileStages(client: Client, warm: number, rounds: number, expected: string, update: Update) {
  await client.prepare(10000, true, warm)
  const labels = ['探针总求解', '排序建格', '盒 SAT', '盒流形', '球相关', '冲量及位置修正', '扫描等余项']
  const values = labels.map(() => [] as number[])
  const stages = [0, 1, 2, 3, 4, 5, 6]
  let passes = ''
  for (let i = -1; i < rounds; i++) {
    update(i < 0 ? '预热分阶段探针' : `四轮求解分解 · ${i + 1}/${rounds}`)
    const rows: Phases[] = []
    for (const stage of stages) {
      const row = await client.phase(stage)
      verifyStamp(row.stamp, expected)
      rows[stage] = row
    }
    stages.reverse()
    passes = rows[0]!.passes.join('\n')
    const costs = phaseCosts(rows)
    if (i >= 0) {
      costs.forEach((ms, index) => values[index]!.push(ms))
    }
  }
  return `阶段估计 · 原序重放，差分可受噪声影响\n${labels.map((name, i) => `${name} ${range(values[i]!)}${values[i]!.some(v => v <= 0) ? '（含计时噪声）' : ''}`).join('\n')}\n各轮：主轴(0/1/2) / 窄相 / 盒对 / 盒流形 / 接触 / 重扫\n${passes}`
}

async function compareLoad(client: Client, warm: number, rounds: number, expected: string, early: number[], short: boolean, update: Update) {
  const off: number[] = []
  const on: number[] = []
  for (let i = 0; i < rounds; i++) {
    for (const debug of [!!(i % 2), !(i % 2)]) {
      const row = await client.read(debug)
      verifyStamp(row.stamp, expected)
      const samples = debug ? on : off
      samples.push(row.solve)
    }
  }
  update('万体负载演化', `碰撞调试 · 只计求解，开关接触数与流形写入\n关 ${range(off)} · 开 ${range(on)}`)
  // 从第 warm + 1 步继续；与 P8-33 真机的实际步数对齐，不按理想 60 Hz 推算。
  const target = warm + (short ? 18 : 1610)
  let next = 0
  const start = Date.now()
  await client.advance(target, (step) => {
    if (Date.now() >= next) {
      update(`万体负载演化 · ${step - warm}/${target - warm} 步`)
      next = Date.now() + 1500
    }
  })
  const elapsed = (Date.now() - start) / 1000
  let lateStamp = ''
  const again: number[] = []
  const late: number[] = []
  for (let i = 0; i < rounds; i++) {
    for (const last of [!!(i % 2), !(i % 2)]) {
      const row = await client.read(false, last)
      if (last) {
        lateStamp ||= row.stamp
        late.push(row.ms)
      }
      else {
        again.push(row.ms)
      }
      verifyStamp(row.stamp, last ? lateStamp : expected)
    }
  }
  update('准备诊断内核', `万体 · 额外推进 ${target - warm - 1} 步 / ${elapsed.toFixed(1)} s\n初态早测 ${range(early)} · 初态复测 ${range(again)} · 晚态复测 ${range(late)}\n候选/接触/位姿摘要（统一初态施力）\n${expected} → ${lateStamp}`)
}

export function diagnosticTrial(canvas: WechatMiniprogram.Canvas, driver: Driver, short: boolean, update: Update) {
  let closed = false
  let cancel: (() => void) | undefined
  let client: Client | undefined
  function pause() {
    return new Promise<void>((resolve, reject) => {
      const stop = driver.start(() => {
        stop()
        cancel = undefined
        resolve()
      })
      cancel = () => {
        stop()
        reject(new Error('压测中止'))
      }
      if (closed) {
        cancel()
      }
    })
  }
  async function run() {
    const passed: number[] = []
    for (const count of loads) {
      update(`联合采样 · ${count} 体`)
      await pause()
      const renderer = createInterpolatedRigidBatch3D(canvas, count)
      try {
        renderer.resize(480, 480)
        const z = count / 200
        const distance = Math.max(8, z)
        const camera: Camera3D = { position: [5 + 2.6 * distance, 5 + 1.1 * distance, z + 0.7 * distance], target: [5, 5, z] }
        const text = await new Promise<string>((resolve, reject) => {
          const stop = runDenseWorker(renderer, camera, driver, resolve, reject, false, { workerPath, trial: capacityTrial(count, short, passed) })
          cancel = () => {
            stop()
            reject(new Error('压测中止'))
          }
        })
        update('联合采样', text)
      }
      finally {
        cancel = undefined
        renderer.dispose()
      }
    }
    update('准备固定快照', short ? '短测不判定容量' : `接近 60 Hz 的实测档位：${passed.join(' / ') || '无'}`)
    await pause()
    client = probeClient()
    const warm = short ? 6 : 60
    const rounds = short ? 2 : 6
    try {
      for (const count of loads) {
        update(`主线程与 Worker · ${count} 体`)
        const { text, expected, remote } = await compareThreads(client, count, warm, rounds, pause)
        update('同快照对照', text)
        if (count === 10000) {
          await compareLoad(client, warm, rounds, expected, remote, short, update)
          const stages = await profileStages(client, warm, rounds, expected, update)
          update('采样结束', stages)
        }
      }
    }
    finally {
      client.stop()
      client = undefined
    }
  }
  return {
    run,
    stop() {
      closed = true
      cancel?.()
      client?.stop()
    },
  }
}
