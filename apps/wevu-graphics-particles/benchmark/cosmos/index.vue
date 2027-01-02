<script setup lang="ts">
import { onHide, onReady, onShow, onUnload, ref } from 'wevu'
import { frameDrivers } from '../scheduling'
import { paintSpace } from './draw'
import { createLab, gestures, scenes } from './lab'

definePageJson({
  navigationBarTitleText: '星核 · 三维物理实验室',
  navigationBarBackgroundColor: '#10192f',
  navigationBarTextStyle: 'white',
})
const index = ref(0)
const tabs = ['凸包', '网格', '破碎', '软体']
const actions = ['施加冲量', '改变坡度', '主动击碎', '纵深推动']
const note = ref('')
const fault = ref('')
const playing = ref(false)
const wire = ref(false)
const view = ref('斜视')
let scene = createLab(0)
const report = ref(scene.report())
let heading = 0.56
let pitch = 0.39
let camera: WechatMiniprogram.Canvas | undefined
let ctx: CanvasRenderingContext2D | undefined
let stop: (() => void) | undefined
let ready = false
let visible = true
let closed = false
let serial = 0
let drag: { x: number, y: number, a: number, b: number } | undefined
function draw() {
  if (ctx) {
    paintSpace(ctx, scene, heading, pitch, wire.value)
  }
}
function refresh() {
  report.value = scene.report()
}
function pause() {
  stop?.()
  stop = undefined
  playing.value = false
}
function fail(e: unknown) {
  pause()
  fault.value = String(e)
  refresh()
}
function run() {
  if (!camera || !visible || closed || stop) {
    return
  }
  playing.value = true
  let prev = Date.now()
  let published = prev
  const until = scene.world.tick + 480
  stop = frameDrivers(camera, Date.now)[0]!.start(() => {
    const now = Date.now()
    try {
      scene.advance(Math.max(0, (now - prev) / 1000))
      prev = now
      draw()
      if (now - published > 140) {
        refresh()
        published = now
      }
      if (scene.world.tick >= until) {
        pause()
        refresh()
        note.value = '本轮观察结束，可重置或继续。'
      }
    }
    catch (e) {
      fail(e)
    }
  })
}
function mount() {
  if (!ready || !visible || closed || camera) {
    return
  }
  const id = ++serial
  wx.createSelectorQuery()
    .select('#space')
    .fields({ node: true, size: true })
    .exec(([b]) => {
      if (id !== serial || closed) {
        return
      }
      try {
        if (!b?.node || !b.width || !b.height) {
          throw new Error('无法获取画布')
        }
        b.node.width = 720
        b.node.height = 464
        ctx = b.node.getContext('2d')
        if (!ctx) {
          throw new Error('需要 Canvas 2D')
        }
        camera = b.node
        fault.value = ''
        draw()
        refresh()
      }
      catch (e) {
        ctx = camera = undefined
        fail(e)
      }
    })
}
interface TouchEvent {
  touches?: { clientX?: number, clientY?: number, x?: number, y?: number }[]
}
function orbit(e: TouchEvent, start: boolean) {
  const p = e.touches?.[0]
  if (!p) {
    return
  }
  const x = p.clientX ?? p.x
  const y = p.clientY ?? p.y
  if (x === undefined || y === undefined || !Number.isFinite(x) || !Number.isFinite(y)) {
    return
  }
  if (start) {
    drag = { x, y, a: heading, b: pitch }
    return
  }
  if (!drag) {
    return
  }
  heading = drag.a + (x - drag.x) * 0.012
  pitch = Math.min(1.55, Math.max(-1.4, drag.b + (y - drag.y) * 0.012))
  view.value = '自由'
  draw()
}
function preset(n: number) {
  heading = n === 0 ? 0.56 : 0
  pitch = n === 0 ? 0.39 : n === 1 ? 0 : Math.PI / 2
  view.value = ['斜视', '正视', '俯视'][n]!
}
function action(k: string, i = 0) {
  if (closed) {
    return
  }
  note.value = ''
  try {
    switch (k) {
      case 'mode': {
        pause()
        const next = createLab(i)
        scene.dispose()
        scene = next
        index.value = i
        preset(0)
        fault.value = ''
        break
      }
      case 'play':
        if (playing.value) {
          pause()
        }
        else {
          run()
        }
        break
      case 'step':
        pause()
        scene.steps(i)
        break
      case 'pulse':
        note.value = scene.pulse()
        if (!playing.value) {
          scene.steps(12)
        }
        break
      case 'reset':
        pause()
        scene.restart()
        fault.value = ''
        break
      case 'wire':
        wire.value = !wire.value
        break
      case 'view':
        preset(i)
        break
    }
    draw()
    refresh()
  }
  catch (e) {
    fail(e)
  }
}
function leave() {
  visible = false
  serial++
  pause()
  drag = undefined
  camera = ctx = undefined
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
    <view class="bar"><text class="title37">{{ scenes[index] }}</text><text class="clock">第 {{ report.tick }} 步</text><text class="kicker">{{ playing ? '运行中' : '暂停' }} · {{ view }}</text></view>
    <view class="row library"><button v-for="(label, i) in tabs" :id="`mode${i}`" :key="label" :class="{ chosen: index === i }" @tap="action('mode', i)">{{ label }}</button></view>
    <canvas id="space" type="2d" class="space" :disable-scroll="true" @touchstart="orbit($event, true)" @touchmove="orbit($event, false)" />
    <view v-if="fault" class="row"><text>{{ fault }}</text><button id="retry" @tap="mount">重试</button></view>
    <view class="row library"><button id="oblique" @tap="action('view', 0)">斜视</button><button id="front" @tap="action('view', 1)">正视</button><button id="top" @tap="action('view', 2)">俯视</button><button id="wire" :class="{ chosen: wire }" @tap="action('wire')">线框</button></view>
    <view class="row"><button id="play" class="chosen" @tap="action('play')">{{ playing ? '暂停' : '运行' }}</button><button id="pulse" class="accent" @tap="action('pulse')">{{ actions[index] }}</button><button id="single" @tap="action('step', 1)">单步</button><button id="jump" @tap="action('step', 30)">＋30 步</button></view>
    <view class="caption">{{ gestures[index] }}</view>
    <view class="meter37">
      <view class="bar"><text class="title37">{{ report.secondary }}</text><text class="kicker">{{ report.bodyCount }} 刚体</text></view>
      <view class="readout"><text>峰值冲量</text><text>{{ report.primary }}</text></view>
      <view class="readout"><text>刚体 / 网格接触</text><text>{{ report.hits }} / {{ report.meshHits }}</text></view>
      <view v-if="index === 3" class="readout"><text>软体接触 / 单元接触</text><text>{{ report.softHits }} / {{ report.cells }}</text></view>
      <view class="readout"><text>{{ report.tracking }}</text><button id="reset" class="reset" @tap="action('reset')">重置</button></view>
    </view>
    <view class="caption">{{ note || '拖动画面转动视角。固定步长 1/120 秒，暂停时施力推进 12 步。' }}</view>
  </view>
</template>

<style src="../showcase/studio.css"></style>

<style>
.title37 { font-size: 17px; font-weight: 600; }
.space { display: block; width: 100%; height: 444.667rpx; margin: 10px 0; }
.meter37 { padding: 13px; margin-top: 12px; background: #192a45; border: 1px solid #304363; border-radius: 11px; }
.reset { padding: 0 21px; margin: 0; font-size: 13px; line-height: 34px; color: #dce9ff; background: #304965; border-radius: 6px; }
</style>
