<script setup lang="ts">
import type { WasmWorld2D } from '@wevu/pixijs/physics-wasm'
import type { Reading } from './endurance'
import { createParticleBatch2D } from '@wevu/pixijs/2d'
import { createWasmRigidWorld2D } from '@wevu/pixijs/physics-wasm'
import init from '@wevu/pixijs/physics.wasm?init'
import { onHide, onReady, onShow, onUnload, ref } from 'wevu'
import { physicsSheet } from '../../benchmark/physicsRenderer'
import { frameDrivers } from '../../benchmark/scheduling'
import { createStage, stages } from './endurance'
import sizes from './generated/sizes.json'
import { labLoader } from './load'
import { verifyScenarios } from './scenarios'
import { checkNative } from './scene'

const info = wx.getDeviceInfo?.() ?? wx.getSystemInfoSync()
const clock = typeof globalThis === 'undefined' ? undefined : globalThis.performance
const now = typeof clock?.now === 'function' ? clock.now.bind(clock) : Date.now
const device = `${info.platform} · ${info.model} · ${info.system} · SDK ${wx.getAppBaseInfo?.().SDKVersion ?? '未知'}`
const details = `P4-17 · 480×480 · 60 Hz · 4 轮 SI · 网格 9px · 2000 体 6px / 3000 体 4px · 每段预热 2 秒 · 单帧上限 50ms · br ${sizes.br} B`
const header = '阶段 / FPS / 实际 Hz / P95 / P99 / 慢帧 / ms每步 / SI步数 / 丢时ms / 能量变化 / 候选 / 接触 / 内存告警累计'
const title = ref('加载物理内核与专项自检')
const diagnostics = ref<string[]>([])
const rows = ref<string[]>([])
const done = ref(false)
let world: WasmWorld2D | undefined
let canvas: WechatMiniprogram.Canvas | undefined
let atlas: ReturnType<typeof physicsSheet> | undefined
let cancel: (() => void) | undefined
let hidden = false
let stageIndex = 0
let warnings = 0
let restarts = 0
const monitor = typeof wx.onMemoryWarning === 'function' && typeof wx.offMemoryWarning === 'function'
function warning() {
  warnings++
}
function report(row: string) {
  if (!done.value) {
    diagnostics.value = [...diagnostics.value, row]
  }
}
function finish(message: string) {
  if (done.value) {
    return
  }
  done.value = true
  wx.setKeepScreenOn?.({ keepScreenOn: false })
  title.value = message
  cancel?.()
  world?.clear()
  world = canvas = atlas = undefined
  if (monitor) {
    wx.offMemoryWarning(warning)
  }
}
function stop() {
  finish('已停止')
}
function copy() {
  wx.setClipboardData({ data: [device, details, title.value, ...diagnostics.value, header, ...rows.value].join('\n') })
}
function fail(error: unknown) {
  finish(`未通过：${String(error)}`)
}
function run() {
  if (hidden || done.value || cancel || !canvas || !atlas || !world) {
    return
  }
  const stage = stages[stageIndex]
  if (!stage) {
    finish('耐久采样完成')
    return
  }
  try {
    const { count, name, windows } = stage
    wx.setKeepScreenOn?.({ keepScreenOn: true })
    const { bodies, tick } = createStage(world, stage, now)
    const drivers = frameDrivers(canvas, now)
    const driver = drivers.find(d => d.name === '画布尾') ?? drivers.find(d => d.name === '定时首')!
    let submitted = false
    const batch = createParticleBatch2D(canvas, atlas.sheet, {
      capacity: count,
      onTiming() {
        submitted = true
      },
    })
    const backend = batch.backend
    let unsubscribe: (() => void) | undefined
    let active = true
    const timeout = setTimeout(fail, stage.duration * windows + 30000, '帧时钟超时')
    cancel = () => {
      active = false
      cancel = undefined
      clearTimeout(timeout)
      unsubscribe?.()
      batch.dispose()
      world?.clear()
    }
    batch.resize(320, 320, 1.5)
    if (canvas.width !== 480 || canvas.height !== 480) {
      throw new Error('画布像素尺寸不符')
    }
    const size = count === 2000 ? 6 : 4
    const shape = { width: size, height: size, anchorX: 0.5, anchorY: 0.5 }
    for (let i = 0; i < count; i++) {
      batch.setFrame(i, atlas.frames[i % 4]!, shape)
    }
    batch.count = count
    let index = 0
    let first: Reading | undefined
    let maxDrift = 0
    let maxCost = 0
    let minHz = Infinity
    let minFps = Infinity
    let lost = 0
    const label = `${name} ${count} · ${backend} · ${driver.name}`
    title.value = label
    unsubscribe = driver.start(() => {
      if (!active) {
        return
      }
      try {
        const reading = tick()
        for (let i = 0; i < count; i++) {
          const b = bodies[i]!
          batch.x[i] = b.x
          batch.y[i] = b.y
          batch.rotation[i] = b.angle
        }
        batch.commit()
        submitted = false
        batch.render()
        if (!submitted || batch.backend !== backend) {
          throw new Error('WebGL 上下文或后端发生变化')
        }
        if (!reading) {
          return
        }
        first ??= reading
        index++
        const r = reading
        maxDrift = Math.max(maxDrift, Math.abs(r.energy))
        maxCost = Math.max(maxCost, r.stepMs)
        minHz = Math.min(minHz, r.hz)
        minFps = Math.min(minFps, r.fps)
        lost += r.droppedMs
        const line = [`${label} ${index}/${windows}`, r.fps.toFixed(1), r.hz.toFixed(1), r.p95.toFixed(1), r.p99.toFixed(1), `${r.slow.toFixed(1)}%`, r.stepMs.toFixed(2), `${r.si}/${r.steps}`, r.droppedMs.toFixed(1), `${r.energy.toFixed(2)}%`, r.pairs.toFixed(1), r.contacts.toFixed(1), monitor ? warnings : '不可用'].join(' / ')
        rows.value = [...rows.value, line]
        if (r.si !== r.steps) {
          throw new Error('压测中发生求解器回退')
        }
        if (index < windows) {
          title.value = `${label} · 已完成 ${index} 分钟`
          return
        }
        if (windows > 1) {
          const pass = maxDrift <= 2 && maxCost <= 14 && minHz >= 59.5 && minFps >= 59.5 && lost === 0
          report(`耐久${pass ? '达标' : '未达标'} · 分钟末最大能量偏差 ${maxDrift.toFixed(3)}% · 最高分钟均耗 ${maxCost.toFixed(2)} ms/步 · 最低 ${minFps.toFixed(1)} FPS / ${minHz.toFixed(1)} Hz · 丢时 ${lost.toFixed(1)} ms · 后台中断 ${restarts} 次`)
          report(`末分钟相对首分钟：物理 ${(r.stepMs - first.stepMs).toFixed(2)} ms/步，FPS ${(r.fps - first.fps).toFixed(1)}，实际 Hz ${(r.hz - first.hz).toFixed(1)}`)
        }
        cancel?.()
        stageIndex++
        void Promise.resolve().then(run)
      }
      catch (error) {
        fail(error)
      }
    })
  }
  catch (error) {
    fail(error)
  }
}

async function prepare() {
  const source = labLoader(report, init)
  const load = () => {
    if (done.value) {
      throw new Error('测试已结束')
    }
    return source()
  }
  await verifyScenarios(load, report)
  if (done.value) {
    return
  }
  const classic = await createWasmRigidWorld2D({ load, gravityY: 90, fallback: false })
  checkNative(classic)
  report('常规内核与 TS 短程对齐，100 步能量和边界通过')
  if (done.value) {
    return
  }
  const native = await createWasmRigidWorld2D({ load, gravityY: 90, solver: 'sequential', fallback: false })
  if (done.value) {
    return
  }
  world = native
  report(`单实例 WASM 线性内存 ${world.memoryBytes / 1024} KiB；告警不代表进程占用，耗时变化不等于温度读数。`)
  wx.createSelectorQuery().select('#stage').fields({ node: true }).exec(([result]) => {
    if (done.value) {
      return
    }
    try {
      if (!result?.node) {
        throw new Error('无法获取 WebGL 画布')
      }
      canvas = result.node
      atlas = physicsSheet()
      run()
    }
    catch (error) {
      fail(error)
    }
  })
}
onReady(() => {
  if (monitor) {
    wx.onMemoryWarning(warning)
  }
  void prepare().catch(fail)
})
onHide(() => {
  hidden = true
  wx.setKeepScreenOn?.({ keepScreenOn: false })
  if (cancel) {
    restarts++
    cancel()
    report(`切后台，已丢弃${stages[stageIndex]!.name}未完成段，返回后重测该段`)
    rows.value = rows.value.slice(0, stages.slice(0, stageIndex).reduce((sum, s) => sum + s.windows, 0))
  }
})
onShow(() => {
  hidden = false
  run()
})
onUnload(stop)
</script>

<template>
  <view class="study">
    <view class="stats"><text>WEVU / P4-17</text><text>{{ rows.length }} / 7 已结束</text></view>
    <text id="title" class="heading">{{ title }}</text>
    <canvas v-if="!done" id="stage" type="webgl" class="surface" />
    <view class="tools">
      <button id="copy" class="active" @tap="copy">复制结果</button>
      <button v-if="!done" @tap="stop">提前停止</button>
    </view>
    <text v-if="!done" class="caption">约 5 分 18 秒，请保持前台。切回后重测当前段。</text>
    <text class="caption">{{ device }}</text>
    <text class="note">{{ details }}</text>
    <text v-for="row in diagnostics" :key="row" class="note">{{ row }}</text>
    <text class="note">{{ header }}</text>
    <text v-for="row in rows" :key="row" class="result">{{ row }}</text>
  </view>
</template>

<style src="../../src/engines/study.css"></style>

<style>
.heading { display: block; margin: 24rpx 0; font-size: 36rpx; font-weight: bold; }
.note, .result { display: block; margin: 16rpx 0; font-size: 24rpx; line-height: 1.6; overflow-wrap: anywhere; }
.result { padding-top: 12rpx; font-family: monospace; border-top: 1px solid #d9d0e6; }
</style>
