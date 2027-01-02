<script setup lang="ts">
import { onHide, onReady, onShow, onUnload, ref } from 'wevu'
import { frameDrivers } from '../scheduling'
import { paintLab } from './draw'
import { captions, createChamber, hints, modes } from './lab'

definePageJson({
  navigationBarTitleText: '棱镜工坊 · 物理实验室',
  navigationBarTextStyle: 'white',
  navigationBarBackgroundColor: '#10192f',
})
const tabs = ['多边形', '软体', '布料', '流体', '破碎']
const effects = ['弹起', '挤压', '吹风', '造浪', '击碎']
const index = ref(0)
const playing = ref(false)
const wire = ref(false)
const note = ref('')
const error = ref('')
let lab = createChamber(modes[0]!)
const reading = ref(lab.report())
let mounted = false
let visible = true
let closed = false
let token = 0
let touchEpoch = 0
let canvas: WechatMiniprogram.Canvas | undefined
let context: CanvasRenderingContext2D | undefined
let cancel: (() => void) | undefined
function draw() {
  if (context) {
    paintLab(context, lab, wire.value)
  }
}
function sync() {
  reading.value = lab.report()
}
function pause() {
  cancel?.()
  cancel = undefined
  playing.value = false
}
function failure(e: unknown) {
  pause()
  error.value = String(e)
  sync()
}
function play() {
  if (!canvas || !visible || cancel || closed) {
    return
  }
  let previous = Date.now()
  let sample = previous
  playing.value = true
  cancel = frameDrivers(canvas, Date.now)[0]!.start(() => {
    try {
      const now = Date.now()
      lab.advance(Math.max(0, (now - previous) / 1000))
      previous = now
      draw()
      if (now - sample >= 140) {
        sync()
        sample = now
      }
    }
    catch (e) {
      failure(e)
    }
  })
}
function mount() {
  if (!visible || !mounted || closed || canvas) {
    return
  }
  const revision = ++token
  wx.createSelectorQuery()
    .select('#prism')
    .fields({ node: true, size: true })
    .exec(([box]) => {
      if (revision !== token || closed) {
        return
      }
      try {
        if (!box?.node || !box.width || !box.height) {
          throw new Error('无法读取画布尺寸')
        }
        const node = box.node
        node.width = 720
        node.height = 448
        const ctx = node.getContext('2d')
        if (!ctx) {
          throw new Error('需要 Canvas 2D')
        }
        context = ctx
        canvas = node
        error.value = ''
        draw()
        sync()
      }
      catch (e) {
        canvas = context = undefined
        failure(e)
      }
    })
}
function pulse(x?: number, y?: number) {
  note.value = lab.pulse(x, y)
  if (!playing.value) {
    for (let i = 0; i < 12; i++) {
      lab.single()
    }
  }
}
interface Touch {
  x?: number
  y?: number
  clientX?: number
  clientY?: number
}
function touch(e: { touches?: Touch[], changedTouches?: Touch[] }) {
  const p = e.changedTouches?.[0] ?? e.touches?.[0]
  if (!p || !canvas) {
    return
  }
  const viewport = typeof p.clientX === 'number' && typeof p.clientY === 'number'
  const x = viewport ? p.clientX : p.x
  const y = viewport ? p.clientY : p.y
  if (x === undefined || y === undefined || !Number.isFinite(x) || !Number.isFinite(y)) {
    return
  }
  const revision = touchEpoch
  const scene = lab
  wx.createSelectorQuery()
    .select('#prism')
    .boundingClientRect()
    .exec(([r]) => {
      if (touchEpoch !== revision || scene !== lab || !r?.width || !r.height) {
        return
      }
      try {
        pulse(((viewport ? x - r.left : x) * 360) / r.width, ((viewport ? y - r.top : y) * 224) / r.height)
        draw()
        sync()
      }
      catch (error) {
        failure(error)
      }
    })
}
function action(name: string, i = 0) {
  if (closed) {
    return
  }
  note.value = ''
  try {
    switch (name) {
      case 'tab': {
        pause()
        const next = createChamber(modes[i]!)
        lab.dispose()
        lab = next
        index.value = i
        break
      }
      case 'reset':
        pause()
        touchEpoch++
        lab.reset()
        break
      case 'step':
        pause()
        for (let n = 0; n < i; n++) {
          lab.single()
        }
        break
      case 'push':
        pulse()
        break
      case 'play':
        if (playing.value) {
          pause()
        }
        else {
          play()
        }
        break
      case 'wire':
        wire.value = !wire.value
        break
    }
    draw()
    sync()
  }
  catch (e) {
    failure(e)
  }
}
function leave() {
  visible = false
  token++
  touchEpoch++
  pause()
  canvas = context = undefined
}
onReady(() => {
  mounted = true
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
    <view class="bar"><text class="heading">{{ captions[index] }}</text><text class="clock">{{ reading.tick }} 步 · 1/120 s</text><text class="kicker">{{ playing ? '运行中' : '已暂停' }}</text></view>
    <view class="row library"><button v-for="(label, i) in tabs" :id="`mode${i}`" :key="label" :class="{ chosen: i === index }" @tap="action('tab', i)">{{ label }}</button></view>
    <canvas id="prism" type="2d" class="prism" :disable-scroll="true" @touchstart="touch" />
    <view v-if="error" class="row"><text class="warn">{{ error }}</text><button id="retry" @tap="mount">重试</button></view>
    <view class="row"><button id="play" class="chosen" :disabled="!!error" @tap="action('play')">{{ playing ? '暂停' : '运行' }}</button><button id="push" class="accent" @tap="action('push')">{{ effects[index] }}</button><button id="single" @tap="action('step', 1)">单步</button><button id="jump" @tap="action('step', 30)">＋30 步</button></view>
    <view class="caption">{{ hints[index] }}</view>
    <view v-if="note" id="notice" class="message">{{ note }}</view>
    <view class="probe">
      <view class="bar"><text class="heading">{{ reading.reading }}</text><text class="kicker">{{ reading.particles }} 粒子</text></view>
      <view class="readout"><text>场内多边形 · 不含边墙</text><text>{{ reading.bodies }}</text></view>
      <view class="readout"><text>多边形接触 / 粒面接触</text><text>{{ reading.contacts }} / {{ reading.particleContacts }}</text></view>
      <view v-if="reading.detail" class="readout"><text>{{ index === 1 ? '最大边长变化' : '浮块水平位移' }}</text><text>{{ reading.detail }}</text></view>
      <view v-if="index === 4" class="readout"><text>破碎来源</text><text>{{ !reading.broken ? '尚未触发' : reading.impact ? '落地撞击' : '主动击碎' }}</text></view>
      <view class="row library"><button id="wire" :class="{ chosen: wire }" @tap="action('wire')">{{ wire ? '关闭线框' : '查看线框' }}</button><button id="reset" @tap="action('reset')">重置实验</button></view>
    </view>
    <view class="caption">暂停时施力会推进 12 步。接触次数按每个物理步首轮累计，不是帧率。</view>
  </view>
</template>

<style src="../showcase/studio.css"></style>

<style>
.heading { font-size: 17px; font-weight: 600; color: #f4f9ff; }
.prism { display: block; width: 100%; height: 429.333rpx; margin: 12px 0; }
.probe { padding: 14px; margin-top: 16px; background: #192b45; border: 1px solid #2c4362; border-radius: 10px; }
.message { margin-top: 8px; font-size: 13px; color: #ffcf89; }
</style>
