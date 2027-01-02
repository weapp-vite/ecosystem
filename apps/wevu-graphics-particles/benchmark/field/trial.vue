<script setup lang="ts">
import type { RunMode } from './runTrial'
import { onHide, onLoad, onReady, onUnload, ref } from 'wevu'
import { runTrial, stages } from './runTrial'

definePageJson({ navigationBarTitleText: 'P20 联合压测', navigationBarBackgroundColor: '#10192f', navigationBarTextStyle: 'white' })
const info = wx.getDeviceInfo()
const device = `${info.platform} · ${info.model} · ${info.system} · SDK ${wx.getAppBaseInfo?.().SDKVersion ?? '未知'}`
const title = ref('性能与稳定性')
const progress = ref('')
const rows = ref(['5 × 60 秒', '12 秒', '12 秒', '12 秒'])
const current = ref(-1)
const active = ref(false)
const result = ref('')
const note = ref('')
const square = ref(false)
const legend = '间隔 P99 < 20 ms、慢帧率 < 0.1%、每秒至少 59 次提交。万体按每分钟判断，图形按每项判断。仅统计新画面提交，非屏幕刷新率或 GPU 执行耗时。逻辑纹理不等于进程内存。往返余量为往返减去本步 Worker 耗时（最低为零），双步在途时包含等待上一物理步，不代表纯传输延迟。'
const parts: string[] = []
let auto: RunMode | undefined
let stop: (() => void) | undefined
let generation = 0
let warnings = 0
let watching = false
let awake = false
let partial = ''
function warn() {
  warnings++
}
function release() {
  generation++
  stop?.()
  stop = undefined
  if (watching) {
    wx.offMemoryWarning(warn)
    watching = false
  }
  if (awake) {
    wx.setKeepScreenOn({ keepScreenOn: false })
    awake = false
  }
}
function finish(status: string, error = '') {
  if (!active.value) {
    return
  }
  title.value = status
  const warning = watching ? `${warnings} 次` : '接口不可用'
  result.value = [error, `内存告警：${warning}`, ...parts, partial].filter(Boolean).join('\n\n')
  progress.value = ''
  current.value = -1
  active.value = false
  release()
}
function interrupt(reason: unknown) {
  finish('已中断 · 样本不完整', `${stages[current.value]}：${String(reason)}`)
}
function begin(mode: RunMode) {
  if (active.value) {
    return
  }
  const id = ++generation
  const short = mode === 'short'
  const graphics = mode === 'graphics'
  active.value = true
  partial = ''
  parts.length = 0
  result.value = ''
  warnings = 0
  title.value = '准备画布'
  current.value = graphics ? 1 : 0
  square.value = !graphics
  const gpu = short ? '1.8 秒' : '12 秒'
  rows.value = [graphics ? '未运行' : short ? '5 × 0.6 秒' : '5 × 60 秒', gpu, gpu, gpu]
  note.value = `${short ? '短测，不判耐久' : graphics ? '仅图形' : '完整测试'}${graphics ? '' : ` · 480×480 · 10000 体 WASM · 1/60 秒 × 4 轮 · 预热 ${short ? 12 : 60} 步`}\n图形 384×288 · 每项预热 ${short ? 0.25 : 1} 秒 · 采样 ${gpu}`
  wx.createSelectorQuery().select('#surface').fields({ node: true }).exec(([item]) => {
    if (id !== generation) {
      return
    }
    if (!item?.node) {
      interrupt('未获取到 WebGL 画布')
      return
    }
    if (wx.canIUse('onMemoryWarning') && typeof wx.onMemoryWarning === 'function' && typeof wx.offMemoryWarning === 'function') {
      wx.onMemoryWarning(warn)
      watching = true
    }
    if (wx.canIUse('setKeepScreenOn')) {
      wx.setKeepScreenOn({ keepScreenOn: true })
      awake = true
    }
    stop = runTrial(item.node, mode, {
      progress(index, seconds, report) {
        current.value = index
        title.value = stages[index]!
        square.value = index === 0
        const total = index === 0 ? (short ? 3 : 300) : (short ? 1.8 : 12)
        progress.value = seconds ? `${seconds} / ${total} 秒` : '预热中'
        if (report) {
          partial = report
        }
      },
      record(index, summary, detail) {
        rows.value[index] = summary
        partial = ''
        parts.push(`${stages[index]} · ${summary}\n${detail}`)
      },
      finish,
      fail: interrupt,
    })
  })
}
function copy() {
  wx.setClipboardData({ data: `P20 · ${device}\n${note.value}\n${title.value}\n${legend}\n${result.value}` })
}
onLoad((query) => {
  const mode = query?.mode
  if (mode === 'full' || mode === 'graphics' || mode === 'short') {
    auto = mode
  }
})
onReady(() => {
  if (auto) {
    begin(auto)
  }
})
onHide(() => interrupt('已切到后台，请回到前台重测'))
onUnload(release)
</script>

<template>
  <view class="desk">
    <view class="bar">
      <text class="kicker">WEVU / P20</text>
      <text class="clock">{{ active ? progress : 'WASM + WebGL' }}</text>
    </view>
    <view class="title">{{ title }}</view>
    <view class="caption">{{ device }}</view>
    <canvas id="surface" type="webgl" class="board" :class="{ idle: !active, square: active && square }" :aria-label="title" />
    <view v-for="(label, i) in stages" :key="label" class="readout stage" :class="{ live: i === current }">
      <text>{{ label }}</text>
      <text>{{ rows[i] }}</text>
    </view>
    <view v-if="active" class="row">
      <button id="stop" class="warn" @tap="interrupt('手动停止')">停止测试</button>
    </view>
    <view v-else>
      <view v-if="result" class="row">
        <button id="copy" class="accent" @tap="copy">复制完整报告</button>
      </view>
      <view class="row">
        <button id="full" :class="{ accent: !result }" @tap="begin('full')">完整测试</button>
        <button id="short" @tap="begin('short')">联合短测</button>
        <button id="graphics" @tap="begin('graphics')">仅测图形</button>
      </view>
    </view>
    <view class="caption">{{ active ? '请保持前台，切到后台将终止采样。' : '完整测试约 6 分钟；若已有万体报告，选「仅测图形」约 39 秒。' }}</view>
    <view v-if="note" class="caption report">{{ note }}</view>
    <view v-if="result" class="summary report">{{ result }}</view>
    <view class="caption">{{ legend }}</view>
  </view>
</template>

<style src="../showcase/studio.css"></style>

<style>
.board.idle { height: 0; margin: 0; }
.board.square { width: 64vw; height: 64vw; margin: 8px auto; }
.stage { padding: 8px 0; border-bottom: 1px solid #21324f; }
.stage text:last-child { flex: 1; text-align: right; }
.live { color: #7ee6cf; }
.report { margin-top: 15px; white-space: pre-wrap; }
</style>
