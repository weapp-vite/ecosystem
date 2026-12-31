<script setup lang="ts">
import type { DenseSummary } from './denseEndurance'
import { createInterpolatedRigidBatch3D } from '@wevu/pixijs/physics'
import { onHide, onLoad, onReady, onUnload, ref } from 'wevu'
import { compareWarmup, denseEndurance } from './denseEndurance'
import { runDenseWorker } from './denseWorker'
import { frameDrivers, realtimeFrames } from './scheduling'

definePageJson({ navigationBarTitleText: '万体联合压测', navigationBarTextStyle: 'black' })
const info = wx.getDeviceInfo()
const device = `P19 · ${info.platform} · ${info.model} · ${info.system} · SDK ${wx.getAppBaseInfo?.().SDKVersion ?? '未知'}`
const title = ref('准备画布')
const detail = ref('')
const result = ref('')
const done = ref(false)
const seconds = ref(0)
const short = ref(false)
const baseline = ref(false)
const single = ref(false)
const freeRunning = ref(false)
const compare = ref(false)
const fromStudio = ref(false)
let first: { summary: DenseSummary, text: string } | undefined
let verify: ReturnType<typeof compareWarmup> | undefined
let transition: ReturnType<typeof setTimeout> | undefined
let generation = 0
let renderer: ReturnType<typeof createInterpolatedRigidBatch3D> | undefined
let stop: (() => void) | undefined
let warnings = 0
let monitoring = false
let awake = false
let unloaded = false

function warn() {
  warnings++
}
function release() {
  generation++
  if (transition !== undefined) {
    clearTimeout(transition)
    transition = undefined
  }
  stop?.()
  stop = undefined
  if (monitoring) {
    wx.offMemoryWarning(warn)
    monitoring = false
  }
  if (awake) {
    wx.setKeepScreenOn({ keepScreenOn: false })
    awake = false
  }
  renderer?.dispose()
  renderer = undefined
}
function withWarnings(text: string) {
  return `内存告警：${monitoring ? warnings : '接口不可用'}\n${text}`
}
function finish(status: string, text: string) {
  result.value = text
  title.value = status
  done.value = true
  release()
}
function fail(error: unknown) {
  const completed = first ? `\n\n${first.text}` : ''
  finish('压测中断 · 样本不完整', `${withWarnings(String(error))}\n${result.value}${completed}`)
}
function complete(report: string, summary: DenseSummary, restart: () => void) {
  seconds.value = short.value ? first ? 6 : 3 : 300
  const text = withWarnings(report)
  if (!compare.value) {
    finish(short.value ? '短测完成 · 非耐久数据' : '五分钟采样完成', text)
    return
  }
  if (!first) {
    first = { summary, text: `P8-33 基线\n${text}` }
    // 先结束第一轮 Worker 与帧循环，下一轮必须从同一初态重新建场。
    release()
    title.value = '重建同一初态 · 即将预取'
    baseline.value = false
    result.value = ''
    transition = setTimeout(() => {
      transition = undefined
      restart()
    }, 0)
    return
  }
  const proof = verify?.report()
  if (!proof) {
    fail('缺少物理快照校验点，不能对照')
    return
  }
  const row = (name: string, sample: DenseSummary) => `${name} · ${sample.hz.toFixed(2)} Hz · Worker ${sample.worker.toFixed(2)} ms/步 · 最差段 P99 ${sample.worstP99} ms`
  const pair = `${row('基线', first.summary)}\n${row('预取', summary)}\n${proof}\n基线限 60 Hz；预取不限速。两者不能直接折算求解加速比。`
  finish('对照完成 · 非耐久数据', `${pair}\n\n${first.text}\n\n${single.value ? 'P8-36 单请求' : 'P8-37 双槽流水'}预取\n${text}`)
}
function run(canvas: WechatMiniprogram.Canvas) {
  const id = generation
  const offset = first ? 3 : 0
  seconds.value = offset
  warnings = 0
  result.value = ''
  title.value = '预热中 · 请保持前台'
  try {
    // 吞吐对照沿用画布 RAF；实时耐久按仿真步长供帧，避免 120 Hz 屏上无谓地加速世界。
    const mode = baseline.value ? 'profile' : single.value ? 'single' : freeRunning.value ? 'pipeline' : 'steady'
    const driver = mode === 'steady' ? realtimeFrames(Date.now) : frameDrivers(canvas, Date.now)[0]!
    const label = {
      profile: 'P8-33 基线 · 调试分段计时 · 提交后按 60 Hz 上限请求',
      single: 'P8-36 · 原始位姿 · 单在途预取，按提交释放空槽',
      pipeline: 'P8-37 · 原始位姿 · 双槽流水，按提交释放空槽',
      steady: 'P8-38 · 原始位姿 · 最多两步在途，四槽缓冲 · 到期唤醒',
    }[mode]
    detail.value = `${compare.value ? (first ? '2/2 · ' : '1/2 · ') : ''}${label}\n${driver.name} · 480×480 · ${short.value ? '短测 5 × 0.6 秒' : '耐久 5 × 60 秒'} · 固定步长 1/60 秒 · 4 轮求解`
    renderer = createInterpolatedRigidBatch3D(canvas, 10000)
    renderer.resize(480, 480)
    if (wx.canIUse('onMemoryWarning') && typeof wx.onMemoryWarning === 'function' && typeof wx.offMemoryWarning === 'function') {
      wx.onMemoryWarning(warn)
      monitoring = true
    }
    if (wx.canIUse('setKeepScreenOn')) {
      wx.setKeepScreenOn({ keepScreenOn: true })
      awake = true
    }
    const trial = denseEndurance(short.value, (elapsed, report) => {
      seconds.value = offset + elapsed
      title.value = '持续施力中 · 请保持前台'
      if (report) {
        result.value = report
      }
    }, mode)
    trial.verify = baseline.value ? verify?.baseline : verify?.prefetch
    stop = runDenseWorker(renderer, { position: [135, 60, 85], target: [5, 5, 50] }, driver, (report) => {
      if (generation === id) {
        complete(report, trial.summary!, () => run(canvas))
      }
    }, (error) => {
      if (generation === id) {
        fail(error)
      }
    }, false, { trial })
  }
  catch (error) {
    fail(error)
  }
}
const legend = `Date.now 墙钟，单位 ms。Hz = 预热后新快照提交数 / 实际秒数，非屏幕刷新率。帧间隔、往返：P50/P95/P99/最大值。慢帧 > 33.3 ms。
连续超预算只统计采样期内相邻物理步，不含预热。Worker 为施力至快照打包完成的整步耗时，通信排队估算为往返减 Worker（最低为零），两步在途时包含等待上一步求解，不含收包后等待绘制。等绘制为本快照收包至开始绘制的时间。最长帧各项取自同一快照；预取与绘制可重叠，不可相加。
实时节拍以 60 Hz 为目标，不补画丢失的时段。耐久要求每段 ≥59 Hz，帧间隔 P99 <20 ms、慢帧率 <0.1%。短测不判耐久。
与 ?baseline=1 同场景、同施力和求解轮数；纯位姿关闭接触调试、分段计时和差分。请在同一设备上用相同时长比较整步与提交率，差值不代表单独求解的提速。`
function backToStudio() {
  wx.navigateBack({ fail: error => title.value = error.errMsg })
}
function copy() {
  wx.setClipboardData({ data: `${device}
10000 体 · ${detail.value} · ${title.value}
WASM 持续施力 · 单线程逐步求解 · 预热 ${short.value ? 12 : 60} 步
${legend}
${result.value}` })
}
onLoad((query) => {
  fromStudio.value = query?.from === 'studio'
  single.value = query?.inflight === '1'
  compare.value = query?.mode === 'compare'
  freeRunning.value = compare.value || query?.pace === 'free'
  short.value = compare.value || query?.mode === 'short'
  baseline.value = compare.value || query?.baseline === '1'
})
function prepare() {
  if (unloaded || stop || transition !== undefined) {
    return
  }
  const id = ++generation
  first = undefined
  verify = compare.value ? compareWarmup() : undefined
  if (compare.value) {
    baseline.value = true
  }
  done.value = false
  wx.createSelectorQuery().select('#field').fields({ node: true }).exec(([item]) => {
    if (generation !== id || done.value || stop) {
      return
    }
    if (!item?.node) {
      fail('没有可用的 WebGL 画布')
      return
    }
    run(item.node)
  })
}
onReady(prepare)
onHide(() => {
  if (!done.value) {
    fail('已切到后台，请回到前台重测')
  }
})
onUnload(() => {
  unloaded = true
  release()
})
</script>

<template>
  <view class="study">
    <view class="stats">
      <button v-if="fromStudio" id="library" class="library" @tap="backToStudio">返回示例库</button>
      <text v-else>{{ baseline ? 'P8-33' : single ? 'P8-36' : freeRunning ? 'P8-37' : 'P8-38' }} / 10000 体</text>
      <text>5000 球 + 5000 旋转盒</text>
    </view>
    <canvas id="field" class="surface" type="webgl" />
    <view class="stats"><text>{{ title }}</text><text>{{ seconds }} / {{ compare ? 6 : short ? 3 : 300 }} 秒</text></view>
    <progress :percent="seconds * 100 / (compare ? 6 : short ? 3 : 300)" active-color="#61448f" stroke-width="5" />
    <view v-if="done" class="tools">
      <button id="copy" class="active" @tap="copy">复制报告</button>
      <button id="again" @tap="prepare">重新测试</button>
    </view>
    <view class="caption">{{ device }}<view>{{ detail }}</view></view>
    <view v-if="result" class="report">{{ result }}</view>
    <view class="caption">{{ legend }}</view>
  </view>
</template>

<style src="../src/engines/study.css"></style>

<style>
progress { margin: 12px 0; }
.report, .caption { font-size: 13px; line-height: 1.7; white-space: pre-wrap; }
</style>
