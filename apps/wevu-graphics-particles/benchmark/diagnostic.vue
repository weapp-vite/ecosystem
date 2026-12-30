<script setup lang="ts">
import { onHide, onLoad, onReady, onUnload, ref } from 'wevu'
import { diagnosticTrial } from './denseTrial'
import { frameDrivers } from './scheduling'

definePageJson({ navigationBarTitleText: '万体物理诊断', navigationBarTextStyle: 'black' })
const info = wx.getDeviceInfo()
const device = `${info.platform} · ${info.model} · ${info.system} · SDK ${wx.getAppBaseInfo?.().SDKVersion ?? '未知'}`
const title = ref('准备画布')
const detail = ref('')
const result = ref('')
const done = ref(false)
const short = ref(false)
const legend = '联合：新快照 ≥59 Hz、P99 <20 ms、慢帧 <0.1%（>33.3 ms）。固定快照：纯物理 ms/步，中位数 [最小, 最大]。'
let active: ReturnType<typeof diagnosticTrial> | undefined
let awake = false
let monitoring = false
let warnings = 0
let generation = 0

function warn() {
  warnings++
}
function stop() {
  generation++
  active?.stop()
  active = undefined
  if (monitoring) {
    wx.offMemoryWarning(warn)
    monitoring = false
  }
  if (awake) {
    wx.setKeepScreenOn({ keepScreenOn: false })
    awake = false
  }
}
function finish(status: string) {
  result.value = `内存告警：${monitoring ? warnings : '接口不可用'}\n${result.value}`
  title.value = status
  done.value = true
  stop()
}
function prepare() {
  const id = ++generation
  done.value = false
  result.value = ''
  warnings = 0
  title.value = '正在建场'
  wx.createSelectorQuery().select('#field').fields({ node: true }).exec(async ([item]) => {
    if (id !== generation) {
      return
    }
    try {
      if (!item?.node) {
        throw new Error('没有可用的 WebGL 画布')
      }
      const driver = frameDrivers(item.node, Date.now)[0]!
      detail.value = `${driver.name} · 480×480 · ${short.value ? '短测 6+12 步 / 2 轮对照' : '预热 60 步 + 采样 120 步 / 6 轮对照'}`
      if (wx.canIUse('onMemoryWarning') && typeof wx.onMemoryWarning === 'function' && typeof wx.offMemoryWarning === 'function') {
        wx.onMemoryWarning(warn)
        monitoring = true
      }
      if (wx.canIUse('setKeepScreenOn')) {
        wx.setKeepScreenOn({ keepScreenOn: true })
        awake = true
      }
      active = diagnosticTrial(item.node, driver, short.value, (label, row) => {
        if (id === generation) {
          title.value = label
          if (row) {
            result.value += `${row}\n\n`
          }
        }
      })
      await active.run()
      if (id === generation) {
        finish(short.value ? '短测完成 · 不判容量' : '诊断完成')
      }
    }
    catch (error) {
      if (id === generation) {
        finish(`诊断中止：${String(error)}`)
      }
    }
  })
}
function copy() {
  wx.setClipboardData({ data: `${device}
P8-34 · ${title.value} · ${detail.value}
大内核 · 1/60 秒 · 4 轮 · 外力取整至 1e-9 · ${legend}
${result.value}` })
}
onLoad((query) => {
  short.value = query?.mode === 'short'
})
onReady(prepare)
onHide(() => {
  if (!done.value) {
    finish('后台中断 · 请重测')
  }
})
onUnload(stop)
</script>

<template>
  <view class="study">
    <view class="stats"><text>P8-34 / 3D 物理诊断</text><text>{{ short ? '短测' : '六档对照' }}</text></view>
    <canvas id="field" class="surface" type="webgl" />
    <view class="stage">{{ title }}</view>
    <view v-if="done" class="tools">
      <button id="copy" class="active" @tap="copy">复制报告</button>
      <button id="again" @tap="prepare">重新测试</button>
    </view>
    <view v-else class="caption">请保持前台。联合采样后只测物理，画面不再更新。</view>
    <view class="caption">{{ device }}<view>{{ detail }}</view></view>
    <view class="report">{{ result }}</view>
    <view class="caption">{{ legend }}</view>
  </view>
</template>

<style src="../src/engines/study.css"></style>

<style>
.stage { margin-bottom: 12px; font-weight: 600; color: #61448f; }
.report, .caption { font-size: 13px; line-height: 1.7; overflow-wrap: anywhere; white-space: pre-wrap; }
</style>
