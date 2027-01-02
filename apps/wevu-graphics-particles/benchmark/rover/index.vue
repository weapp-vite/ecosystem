<script setup lang="ts">
import { onHide, onReady, onShow, onUnload, ref } from 'wevu'
import { frameDrivers } from '../scheduling'
import { paintRover } from './draw'
import { advice, createDrive, pedals, roads, turns } from './lab'

definePageJson({ navigationBarTitleText: '山脊试车场', navigationBarBackgroundColor: '#10192f', navigationBarTextStyle: 'white' })
const index = ref(0)
const running = ref(false)
const side = ref(false)
const fault = ref('')
let scene = createDrive(0)
const report = ref(scene.report())
let canvas: WechatMiniprogram.Canvas | undefined, ctx: CanvasRenderingContext2D | undefined
let ready = false
let visible = true
let closed = false
let serial = 0
let stop: (() => void) | undefined
function draw() {
  if (ctx) {
    paintRover(ctx, scene, side.value)
  }
}
function sync() {
  report.value = scene.report()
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
  if (!canvas || stop || closed || !visible || scene.stopped) {
    return
  }
  running.value = true
  let last = Date.now()
  let carry = 0
  let published = last
  stop = frameDrivers(canvas, Date.now)[0]!.start(() => {
    try {
      const now = Date.now()
      carry += Math.min(100, Math.max(0, now - last)) * 0.12
      last = now
      const n = Math.floor(carry)
      if (!n) {
        return
      }
      carry -= n
      scene.steps(n)
      draw()
      if (scene.stopped) {
        pause()
      }
      if (!running.value || now - published >= 100) {
        sync()
        published = now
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
    .select('#track')
    .fields({ node: true, size: true })
    .exec(([box]) => {
      if (seq !== serial || closed) {
        return
      }
      try {
        const node = box?.node
        if (!node || !box.width || !box.height) {
          throw new Error('无法读取试车画布')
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
    switch (key) {
      case 'mode': {
        pause()
        const next = createDrive(which)
        scene.dispose()
        scene = next
        index.value = which
        fault.value = ''
        break
      }
      case 'gear':
      case 'turn':
        scene.select(key, which)
        break
      case 'test':
        pause()
        scene.brakeTest()
        run()
        break
      case 'run':
        if (running.value) {
          pause()
        }
        else {
          if (scene.stopped) {
            scene.reset()
          }
          run()
        }
        break
      case 'camera':
        side.value = !side.value
        break
      case 'reset':
        pause()
        scene.reset()
        fault.value = ''
        break
      case 'step':
        pause()
        scene.steps(which)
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
  scene.dispose()
})
</script>

<template>
  <view class="desk">
    <view class="bar">
      <view class="speed"><text class="figure">{{ report.kmh }}</text> km/h</view>
      <text class="clock">{{ report.position }} · {{ report.seconds }}</text>
      <text class="kicker">{{ report.status }}</text>
    </view>
    <view class="row library"><button v-for="(label, i) in roads" :id="`mode${i}`" :key="label" :class="{ chosen: index === i }" @tap="action('mode', i)">{{ label }}</button></view>
    <canvas id="track" type="2d" class="track" :disable-scroll="true" />
    <view v-if="fault" class="row"><text>{{ fault }}</text><button id="retry" @tap="mount">重试</button></view>
    <view class="bar"><text class="clock">{{ report.metric }}</text><text class="kicker">{{ report.tick ? `${report.grounded}/4 轮接地` : '悬挂待测' }}</text></view>
    <view class="row drive"><button id="run" class="accent" @tap="action('run')">{{ running ? '暂停' : report.stopped ? '重开' : '行驶' }}</button><button v-if="!report.stopped" id="jump" @tap="action('step', 120)">＋1 秒</button><button v-if="!report.stopped" id="step" @tap="action('step', 1)">单步</button><button id="reset" @tap="action('reset')">重置</button></view>
    <view v-if="!report.stopped" class="row"><button v-for="(label, i) in pedals" :id="`gear${i}`" :key="label" :class="{ chosen: report.pedal === i }" @tap="action('gear', i)">{{ label }}</button></view>
    <view v-if="!report.stopped" class="row"><button v-for="(label, i) in turns" :id="`turn${i}`" :key="label" :class="{ chosen: report.turn === i }" @tap="action('turn', i)">{{ label }}</button></view>
    <view class="gauges"><view v-for="t in report.tires" :key="t.name" class="gauge"><text>{{ t.name }}</text><view class="scale"><view class="fill" :style="{ width: `${t.percent}%` }" /></view><text class="load">{{ t.state }}</text></view></view>
    <view class="row library"><button id="camera" @tap="action('camera')">{{ side ? '跟车视角' : '侧面视角' }}</button><button v-if="index === 0 || index === 2" id="test" @tap="action('test')">测刹距 · 8 m/s</button></view>
    <view class="caption">{{ report.stopped ? '本轮结束。可切换路面、重置或重新行驶。' : report.braking ? '测试会自动制动。点任意踏板或方向键可接管。' : advice[index] }}</view>
  </view>
</template>

<style src="../showcase/studio.css"></style>

<style>
.speed { font-size: 12px; color: #a7b9d7; }
.figure { font-size: 22px; font-weight: 600; color: #f5f8ff; }
.track { display: block; width: 100%; height: 444.667rpx; margin: 10px 0; }
.drive { margin-top: 12px; }
.gauges { display: flex; gap: 12px; padding: 12px; margin: 12px 0; background: #192b45; border-radius: 10px; }
.gauge { flex: 1; min-width: 0; font-size: 12px; color: #a7b9d7; }
.scale { height: 5px; margin: 6px 0; background: #344965; border-radius: 3px; }
.fill { height: 5px; background: #7ee6cf; border-radius: 3px; }
.load { color: #f5f8ff; }
</style>
