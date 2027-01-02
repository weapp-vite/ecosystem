<script setup lang="ts">
import { onHide, onReady, onShow, onUnload, ref } from 'wevu'
import { paintSpace } from '../cosmos/draw'
import { frameDrivers } from '../scheduling'
import { controls, createExperiment, hints, titles } from './lab'

definePageJson({
  navigationBarTitleText: '临界速度 · 碰撞与约束',
  navigationBarBackgroundColor: '#10192f',
  navigationBarTextStyle: 'white',
})
const tabs = ['穿透', '自碰撞', '双软体', '断裂']
const flags = ['连续检测', '自接触', '组间接触', '允许断裂']
const index = ref(0)
const enabled = ref(true)
const running = ref(false)
const facing = ref(false)
const wire = ref(true)
const fault = ref('')
let lab = createExperiment(0)
const report = ref(lab.report())
let canvas: WechatMiniprogram.Canvas | undefined, ctx: CanvasRenderingContext2D | undefined
let ready = false
let visible = true
let closed = false
let serial = 0
let stop: (() => void) | undefined
function draw() {
  if (ctx) {
    paintSpace(ctx, lab, facing.value ? 0.78 : 0.15, facing.value ? 0.6 : 0.12, wire.value)
  }
}
function sync() {
  report.value = lab.report()
}
function pause() {
  stop?.()
  stop = undefined
  running.value = false
}
function fail(e: unknown) {
  pause()
  fault.value = String(e)
  sync()
}
function run() {
  if (!canvas || stop || closed || !visible) {
    return
  }
  if (lab.world.tick >= 150 || (index.value === 0 && lab.world.tick)) {
    lab.reset()
  }
  running.value = true
  let last = Date.now()
  let carry = 0
  stop = frameDrivers(canvas, Date.now)[0]!.start(() => {
    try {
      const now = Date.now()
      carry += Math.max(0, now - last)
      last = now
      const n = Math.min(Math.floor(carry / 25), 4)
      if (!n) {
        return
      }
      carry -= n * 25
      for (let j = 0; j < n; j++) {
        lab.step()
        if (index.value === 0 || lab.world.tick >= 150) {
          pause()
          break
        }
      }
      draw()
      if (!running.value || lab.world.tick - report.value.tick >= 5) {
        sync()
      }
    }
    catch (e) {
      fail(e)
    }
  })
}
function mount() {
  if (!visible || !ready || closed || canvas) {
    return
  }
  const seq = ++serial
  wx.createSelectorQuery()
    .select('#chamber')
    .fields({ node: true, size: true })
    .exec(([box]) => {
      if (seq !== serial || closed) {
        return
      }
      try {
        const node = box?.node
        if (!node || !box.width || !box.height) {
          throw new Error('无法读取实验画布')
        }
        node.width = 720
        node.height = 464
        ctx = node.getContext('2d')
        if (!ctx) {
          throw new Error('需要 Canvas 2D')
        }
        canvas = node
        fault.value = ''
        draw()
        sync()
      }
      catch (e) {
        canvas = ctx = undefined
        fail(e)
      }
    })
}
function action(key: string, which = 0) {
  if (closed) {
    return
  }
  try {
    if (key !== 'camera' && key !== 'lines' && key !== 'run') {
      pause()
    }
    switch (key) {
      case 'mode':
      case 'flag': {
        const active = key === 'mode' ? true : !enabled.value
        const chosen = key === 'mode' ? which : index.value
        const next = createExperiment(chosen, active)
        lab.dispose()
        lab = next
        index.value = chosen
        enabled.value = active
        fault.value = ''
        break
      }
      case 'run':
        if (running.value) {
          pause()
        }
        else {
          run()
        }
        break
      case 'camera':
        facing.value = !facing.value
        break
      case 'lines':
        wire.value = !wire.value
        break
      case 'reset':
        lab.reset()
        fault.value = ''
        break
      case 'step':
        lab.step()
        break
      case 'trigger':
        lab.trigger()
        break
      case 'gentle':
        lab.light()
        break
    }
    draw()
    sync()
  }
  catch (e) {
    fail(e)
  }
}
function leave() {
  visible = false
  serial++
  pause()
  sync()
  ctx = canvas = undefined
}
onReady(() => {
  ready = true
  wx.nextTick(mount)
})
onShow(() => {
  visible = true
  mount()
})
onHide(leave)
onUnload(() => {
  closed = true
  leave()
  lab.dispose()
})
</script>

<template>
  <view class="desk">
    <view class="bar"><text class="heading">{{ titles[index] }}</text><text class="clock">第 {{ report.tick }} 步</text><text class="kicker">{{ running ? '慢放中' : '暂停' }}</text></view>
    <view class="row library"><button v-for="(label, i) in tabs" :id="`mode${i}`" :key="label" :class="{ chosen: index === i }" @tap="action('mode', i)">{{ label }}</button></view>
    <canvas id="chamber" type="2d" class="chamber" :disable-scroll="true" />
    <view v-if="fault" class="row"><text>{{ fault }}</text><button id="retry" @tap="mount">重试</button></view>
    <view class="row"><button id="trigger" class="accent" @tap="action('trigger')">{{ controls[index] }}</button><button v-if="index === 3" id="gentle" @tap="action('gentle')">轻推</button><button id="run" @tap="action('run')">{{ running ? '暂停' : '慢放' }}</button><button id="step" @tap="action('step')">单步</button><button id="reset" @tap="action('reset')">重置</button></view>
    <view class="caption">{{ hints[index] }}</view>
    <view class="panel">
      <view class="bar"><text class="heading">{{ report.headline }}</text><text class="kicker">{{ report.load }}</text></view>
      <view class="readout"><text>{{ report.detail }}</text></view>
      <view class="readout"><text>{{ index === 0 ? '连续命中' : index === 3 ? '有效关节' : '软体接触' }}</text><text>{{ index === 0 ? report.stops : index === 3 ? report.joints : report.self + report.between }}</text></view>
      <view class="row"><button id="flag" :class="{ chosen: enabled }" @tap="action('flag')">{{ flags[index] }} · {{ enabled ? '开' : '关' }}</button><button id="lines" :class="{ chosen: wire }" @tap="action('lines')">线框</button><button id="camera" @tap="action('camera')">{{ facing ? '正视' : '侧视' }}</button></view>
    </view>
    <view class="caption">固定步长 1/120 秒。切换开关会重置当前实验，再次触发可比较结果。</view>
  </view>
</template>

<style src="../showcase/studio.css"></style>

<style>
.heading { font-size: 16px; font-weight: 600; color: #f3f7ff; }
.chamber { display: block; width: 100%; height: 444.667rpx; margin: 10px 0; }
.panel { padding: 14px; margin-top: 13px; background: #192b45; border: 1px solid #344861; border-radius: 10px; }
.panel .row { margin-top: 12px; }
.panel .row button:first-child { flex: 1.55; }
</style>
