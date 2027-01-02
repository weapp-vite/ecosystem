<script setup lang="ts">
import type { canvasTouch } from '../src/engines/canvasTouch'
import { onHide, onLoad, onReady, onShow, onUnload, ref } from 'wevu'
import { useCanvasBounds } from './canvasBounds'
import { runTiers } from './tierRun'
import { modeLabel } from './tierStats'

definePageJson({ navigationBarTitleText: 'P20-8 物理分级', navigationBarBackgroundColor: '#10192f', navigationBarTextStyle: 'white' })
const viewport = useCanvasBounds('#tiers')
const full = ref(false)
const title = ref('正在准备万体场景')
const fps = ref('—')
const rate = ref('—')
const details = ref('每次切换从相同种子重新开始')
const result = ref('')
const hint = ref('')
const running = ref(false)
const ready = ref(false)
const device = wx.getDeviceInfo()
const platform = `${device.platform} · ${device.model} · ${device.system} · SDK ${wx.getAppBaseInfo?.().SDKVersion ?? '未知'}`
let session: ReturnType<typeof runTiers> | undefined
let canvas: WechatMiniprogram.Canvas | undefined
let short = false
let awake = false
let visible = true

function release() {
  session?.stop()
  session = undefined
  running.value = ready.value = false
  if (awake) {
    wx.setKeepScreenOn({ keepScreenOn: false })
    awake = false
  }
}
function fail(reason: unknown) {
  release()
  title.value = '已中断 · 样本无效'
  result.value = String(reason)
}
function start(mode: boolean) {
  if (!canvas || !visible) {
    return
  }
  release()
  full.value = mode
  running.value = true
  fps.value = rate.value = '—'
  result.value = hint.value = ''
  title.value = '准备相同初态'
  details.value = '正在加载 Worker 与物理内核'
  try {
    if (wx.canIUse('setKeepScreenOn')) {
      wx.setKeepScreenOn({ keepScreenOn: true })
      awake = true
    }
    session = runTiers(canvas, mode, short ? 1400 : 30000, {
      warm(step) {
        title.value = `精确预热 ${step}/60`
      },
      hint(text) {
        hint.value = text
      },
      data(value) {
        ready.value = true
        fps.value = value.fps
        rate.value = value.rate
        details.value = value.details
        title.value = `${modeLabel(mode)} · ${value.seconds.toFixed(1)} 秒`
        if (value.report) {
          release()
          title.value = short ? '短测完成 · 不作性能结论' : '采样完成'
          result.value = value.report
        }
      },
      fail,
    })
  }
  catch (error) {
    fail(error)
  }
}
function touch(e: Parameters<typeof canvasTouch>[1]) {
  const box = viewport.current
  const p = e.changedTouches?.[0] ?? e.touches?.[0]
  if (box && p) {
    session?.touch((p.x ?? (p.clientX! - box.left)) / box.width, (p.y ?? (p.clientY! - box.top)) / box.height)
  }
}
function push() {
  session?.push()
}
function remote() {
  session?.remote()
}
function copy() {
  wx.setClipboardData({ data: `P20-8 · ${platform}\n${title.value}\n${result.value}` })
}
onLoad((query) => {
  full.value = query?.mode === 'full'
  short = query?.short === '1'
})
function attach() {
  wx.createSelectorQuery().select('#tiers').fields({ node: true, size: true, rect: true }).exec(([item]) => {
    if (!visible) {
      return
    }
    if (!item?.node) {
      fail('没有可用的 WebGL 画布')
      return
    }
    viewport.attach(item)
    canvas = item.node
    start(full.value)
  })
}
onReady(attach)
onShow(() => {
  const missed = !visible && !canvas
  visible = true
  if (missed) {
    attach()
  }
})
onHide(() => {
  visible = false
  if (running.value) {
    fail('切到后台，请重新开始')
  }
})
onUnload(() => {
  visible = false
  release()
})
</script>

<template>
  <view class="desk">
    <view class="bar">
      <text class="kicker">WEVU / P20-8</text>
      <text class="clock">10,000 体 · 目标 60 Hz</text>
    </view>
    <view class="title">{{ title }}</view>
    <view class="row modes">
      <button id="lod" :class="{ chosen: !full }" @tap="start(false)">分级模式</button>
      <button id="full" :class="{ chosen: full }" @tap="start(true)">P20-3 全量</button>
    </view>
    <canvas id="tiers" type="webgl" class="field" :disable-scroll="true" @touchstart="touch" />
    <view class="bar counters">
      <view>渲染提交 FPS<view class="number">{{ fps }}</view></view>
      <view>新物理快照 Hz<view class="number">{{ rate }}</view></view>
    </view>
    <view class="summary report live">{{ details }}</view>
    <view class="row">
      <button id="remote" :disabled="!ready" @tap="remote">远场唤醒</button>
      <button id="push" :disabled="!ready" @tap="push">推选中体</button>
      <button v-if="running" id="stop" class="warn" @tap="fail('手动停止')">停止</button>
      <button v-else id="run" @tap="start(full)">重测</button>
    </view>
    <view class="caption">{{ hint || (full ? '轻触选择刚体，点“推选中体”施力。' : '触摸刚体切换焦点，切换模式会重新预热。') }}</view>
    <view v-if="result" class="row">
      <button id="copy" class="accent" @tap="copy">复制完整报告</button>
    </view>
    <view v-if="result" class="summary report">{{ result }}</view>
    <view v-else class="caption">{{ full ? '所有刚体每步持续施力。' : '焦点带受力，近中场沿深度回正。中场每 8 步、远场每 32 步更新一次；远场减速休眠，碰撞或输入可唤醒。' }} 渲染含 GPU 插值，不代表万体物理步频。</view>
  </view>
</template>

<style src="./showcase/studio.css"></style>

<style>
.modes { margin-bottom: 20rpx; }
.field { display: block; width: 100%; height: 345rpx; background: #10192f; }
.counters { margin-top: 12px; font-size: 13px; color: #b4c7e2; }
.counters > view { flex: 1; }
.number { font: 600 26px monospace; line-height: 36px; color: #7ee6cf; }
.report { margin-top: 10px; white-space: pre-wrap; }
.live { min-height: 60px; }
.row button[disabled] { color: #93a5c0; }
</style>
