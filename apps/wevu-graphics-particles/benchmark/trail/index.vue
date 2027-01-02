<script setup lang="ts">
import { onHide, onReady, onShow, onUnload, ref } from 'wevu'
import { frameDrivers } from '../scheduling'
import { paintTrail } from './draw'
import { createTrail, directions, hints, routes } from './lab'

definePageJson({
  navigationBarTitleText: '云脊步道 · 角色控制',
  navigationBarBackgroundColor: '#10192f',
  navigationBarTextStyle: 'white',
})
const index = ref(0)
const running = ref(false)
let finger: { x: number, y: number } | undefined
const fault = ref('')
let scene = createTrail(0)
const report = ref(scene.report())
let canvas: WechatMiniprogram.Canvas | undefined, ctx: CanvasRenderingContext2D | undefined
let ready = false
let visible = true
let closed = false
let serial = 0
let stop: (() => void) | undefined
function draw() {
  if (ctx) {
    paintTrail(ctx, scene)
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
  if (!canvas || stop || closed || !visible) {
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
      if (now - published >= 100) {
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
    .select('#trail')
    .fields({ node: true, size: true })
    .exec(([box]) => {
      if (seq !== serial || closed) {
        return
      }
      try {
        const node = box?.node
        if (!node || !box.width || !box.height) {
          throw new Error('无法读取步道画布')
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
function orbit(e: { touches?: { x?: number, y?: number, clientX?: number, clientY?: number }[] }, start: boolean) {
  const p = e.touches?.[0]
  if (!p) {
    finger = undefined
    return
  }
  const x = p.clientX ?? p.x
  const y = p.clientY ?? p.y
  if (x === undefined || y === undefined || !Number.isFinite(x) || !Number.isFinite(y)) {
    return
  }
  if (!start && finger) {
    scene.camera.orbit((x - finger.x) * 0.012, (y - finger.y) * 0.008)
    scene.camera.update(0)
    draw()
    sync()
  }
  finger = { x, y }
}
function action(key: string, n = 0) {
  if (closed) {
    return
  }
  try {
    switch (key) {
      case 'mode': {
        pause()
        const next = createTrail(n)
        scene.dispose()
        scene = next
        index.value = n
        fault.value = ''
        break
      }
      case 'move':
        scene.direct(n)
        break
      case 'run':
        if (running.value) {
          pause()
        }
        else {
          run()
        }
        break
      case 'jump':
        scene.jump()
        if (!running.value) {
          scene.steps(30)
        }
        break
      case 'step':
        pause()
        scene.steps(n)
        break
      case 'reset':
        pause()
        scene.reset()
        fault.value = ''
        break
      case 'wall':
        scene.camera.orbit(Math.PI / 2 - scene.camera.yaw, 0)
        scene.camera.update(0)
        break
      case 'home':
        scene.camera.reset()
        break
      case 'zoom':
        scene.camera.zoom(n)
        scene.camera.update(0.05)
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
  finger = undefined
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
    <view class="bar"><text class="heading">{{ routes[index] }} · {{ report.status }}</text><text class="clock">第 {{ report.tick }} 步</text><text class="kicker">{{ running ? '运行中' : '暂停' }}</text></view>
    <view class="row library"><button v-for="(label, i) in routes" :id="`mode${i}`" :key="label" :class="{ chosen: index === i }" @tap="action('mode', i)">{{ label }}</button></view>
    <canvas id="trail" type="2d" class="trail" :disable-scroll="true" @touchstart="orbit($event, true)" @touchmove="orbit($event, false)" />
    <view v-if="fault" class="row"><text>{{ fault }}</text><button id="retry" @tap="mount">重试</button></view>
    <view class="bar"><text class="clock">{{ report.metric }}</text><text class="kicker">{{ report.occluded ? '遮挡避让' : '跟随镜头' }} · {{ report.length }}</text></view>
    <view class="row controls"><button id="run" class="chosen" @tap="action('run')">{{ running ? '暂停' : '运行' }}</button><button id="jump" class="accent" @tap="action('jump')">跳跃</button><button id="second" @tap="action('step', 120)">＋1 秒</button><button id="step" @tap="action('step', 1)">单步</button><button id="reset" @tap="action('reset')">重置</button></view>
    <view class="row"><button v-for="(label, i) in directions" :id="`dir${i}`" :key="label" :class="{ chosen: report.direction === i }" @tap="action('move', i)">{{ label }}</button></view>
    <view class="row library"><button id="side" @tap="action('wall')">侧视</button><button id="near" @tap="action('zoom', -1)">拉近</button><button id="far" @tap="action('zoom', 1)">拉远</button><button id="home" @tap="action('home')">镜头复位</button></view>
    <view class="panel">
      <view class="bar"><text>前进 {{ report.travel }}</text><text>足高 {{ report.height }}</text><text>最高 {{ report.high }}</text></view>
      <view class="summary">{{ hints[index] }}</view>
    </view>
    <view class="caption">拖动画面环视。方向点按保持，暂停时跳跃推进 0.25 秒。</view>
  </view>
</template>

<style src="../showcase/studio.css"></style>

<style>
.heading { font-size: 17px; font-weight: 600; }
.trail { display: block; width: 100%; height: 444.667rpx; margin: 10px 0; }
.controls { margin-top: 12px; }
.panel { padding: 13px; margin-top: 12px; font-size: 12px; color: #becee4; background: #192b45; border-radius: 10px; }
.panel .summary { margin-top: 8px; color: #e1ebfb; }
</style>
