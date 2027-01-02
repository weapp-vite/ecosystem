import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Worker } from 'node:worker_threads'
import { compareExecution } from '../benchmark/denseCompare.ts'
import { sampleSeries } from '../benchmark/denseProfile.ts'
import load from './checkDenseWorker.mjs'

function setup(t, transform = data => data) {
  const thread = new Worker(new URL('./checkDenseWorker.mjs', import.meta.url), { workerData: 'profile' })
  t.after(() => thread.terminate())
  const rows = []
  const session = compareExecution({
    onMessage: receive => thread.on('message', data => receive(transform(data))),
    onError: fail => thread.on('error', fail),
    postMessage: request => thread.postMessage(request),
    terminate: () => thread.terminate(),
  }, 10000, true, (label, done, text) => {
    if (text) {
      rows.push({ label, done, text })
    }
  })
  return { session, rows }
}

test('two real WASM instances produce matching sampled poses and counts in both orders over a structured clone channel', async (t) => {
  const { session, rows } = setup(t)
  await session.run(load)
  const groups = rows.filter(row => row.text.includes('位姿复制'))
  assert.deepEqual(groups.map(r => r.done), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
  assert.equal(groups.filter(r => r.text.includes('碰撞求解')).length, 4)
  assert.equal(groups.filter(r => r.text.includes('Worker 步间空窗')).length, 6)
  assert.deepEqual(groups.slice(0, 5).map(r => r.label.split(' · ')[1]), groups.slice(5).reverse().map(r => r.label.split(' · ')[1]))
  assert.match(rows.at(-1).text, /280000 B .*\n.*\n10 组首尾位姿摘要及逐步候选、接触一致/)
})

for (const change of ['first', 'last', 'pairs', 'sequence']) {
  test(`cannot certify non-matching ${change} in the second outstanding stream`, async (t) => {
    let samples = 0
    const { session, rows } = setup(t, (data) => {
      if (data.sample && ++samples > 4) {
        const i = samples - 4
        if ((change === 'first' && i === 1) || (change === 'last' && i === 4)) {
          new Float32Array(data.data)[7] += 1
        }
        if (change === 'pairs' && i === 2) {
          data.sample.candidates++
        }
        if (change === 'sequence' && i === 2) {
          data.id--
        }
      }
      return data
    })
    await assert.rejects(session.run(load), change === 'sequence' ? /步序/ : /物理输出不一致/)
    assert.equal(rows.at(-1).done, 2)
  })
}

test('abort while warming cannot publish a summary or leave a running channel', async (t) => {
  const { session, rows } = setup(t)
  const task = session.run(load)
  session.stop()
  await assert.rejects(task, /已停止/)
  assert.deepEqual(rows, [])
})

test('queue residual uses local intervals, not the offset between independent clocks', () => {
  const series = sampleSeries(1, 60, 2, true)
  const sample = { candidates: 9, contacts: 3, check: 0, copy: 1, kernel: 150, force: 0, integrate: 12, solve: 129, pack: 8, total: 151 }
  const data = new ArrayBuffer(28)
  const start = 1930000000000
  series.add({ id: 1, data, rtt: 301, sample: { ...sample, step: 61, started: start, ended: start + 151 } })
  assert.throws(() => series.finish(), /不完整/)
  const next = { ...sample, step: 62, started: start + 153, ended: start + 304 }
  assert.throws(() => series.add({ id: 2, data, rtt: 307, sample: { ...next, solve: 151 } }), /计时/)
  assert.throws(() => series.add({ id: 2, data: new ArrayBuffer(24), rtt: 307, sample: next }), /长度/)
  series.add({ id: 2, data, rtt: 307, sample: next })
  const { text } = series.finish()
  assert.match(text, /余项 1.00/)
  assert.match(text, /往返 304.00 · 往返余量 153.00 · Worker 步间空窗 2.00/)
})

test('sub-millisecond steps can certify matching samples but cannot claim a zero cost kernel', () => {
  const trial = sampleSeries(1, 6, 2, false)
  const sample = { candidates: 3, contacts: 2, force: 0, check: 0, kernel: 0, copy: 0, total: 0 }
  for (const i of [1, 2]) {
    trial.add({ id: i, data: new ArrayBuffer(28), rtt: 1, sample: { ...sample, step: i + 6, started: i, ended: i } })
  }
  const { text } = trial.finish()
  assert.match(text, /内核 低于时钟分辨率/)
  assert.doesNotMatch(text, /Infinity|NaN/)
})
