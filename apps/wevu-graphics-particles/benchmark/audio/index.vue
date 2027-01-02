<script setup lang="ts">
import type { AudioBus, WebAudioOutput } from '@wevu/pixijs/audio'
import { createWebAudioOutput } from '@wevu/pixijs/audio'
import { onHide, onReady, onUnload, ref } from 'wevu'
import { useCanvasBounds } from '../canvasBounds'
import { createHarbor, probeStereo, rate } from './harbor'

definePageJson({ navigationBarTitleText: '潮汐混音台', navigationBarBackgroundColor: '#10192f', navigationBarTextStyle: 'white' })
const names = ['主输出', '环境声', '信号音']
const room = createHarbor(wx)
const { mixer, buses } = room
const space = useCanvasBounds('#space')
const realtime = typeof wx.createWebAudioContext === 'function'
const backend = ref(realtime ? 'Web Audio' : '离线 PCM · 无扬声器输出')
const running = ref(false)
const starting = ref(false)
const weather = ref('海浪')
const progress = ref('')
const levels = ref(buses.map(bus => Math.round(bus.volume * 100)))
const muted = ref(buses.map(bus => bus.muted))
const left = ref(0)
const right = ref(0)
const elapsed = ref(0)
const active = ref(0)
const pool = ref(0)
const stolen = ref(0)
const reused = ref(0)
const marker = ref('left: 25%; top: 50%')
const point = ref('左 3.0')
const message = ref('点启动，再拖动信号源。建议低音量戴耳机试听。')
const result = ref('')
const failure = ref('')
let context: WechatMiniprogram.WebAudioContext | undefined
let output: WebAudioOutput | undefined
let timer: ReturnType<typeof setInterval> | undefined
let generation = 0
let lastPing = 0
let finished = false
let lastSubmission = 0
let stalled = 0
const offline = realtime ? undefined : [new Float32Array(1200), new Float32Array(1200)] as const

function display() {
  active.value = mixer.activeVoices
  pool.value = mixer.poolSize
  stolen.value = mixer.steals
  reused.value = mixer.reuses
  elapsed.value = Math.floor(mixer.renderedFrames / rate * 10) / 10
  left.value = running.value ? Math.round(100 * mixer.peakLeft) : 0
  right.value = running.value ? Math.round(100 * mixer.peakRight) : 0
  weather.value = room.rain ? '雨幕' : '海浪'
  progress.value = room.fade < 1 && active.value ? `淡入 ${Math.round(100 * room.fade)}%` : ''
}
function pause() {
  generation++
  if (timer !== undefined) {
    clearInterval(timer)
    timer = undefined
  }
  output?.stop()
  mixer.pause()
  starting.value = running.value = false
  display()
}
function fail(error: unknown) {
  if (!finished) {
    pause()
    failure.value = `音频输出失败：${String(error)}`
  }
}
function tick() {
  if (!running.value) {
    return
  }
  if (mixer.paused || (output && !output.running)) {
    pause()
    message.value = '音频通道中断 · 恢复后点启动继续'
    return
  }
  if (offline) {
    mixer.render(offline[0], offline[1])
  }
  else if (output) {
    if (output.submittedFrames === lastSubmission) {
      if (++stalled > 30) {
        fail('宿主未继续消费音频缓冲')
        return
      }
    }
    else {
      lastSubmission = output.submittedFrames
      stalled = 0
    }
  }
  display()
}
async function start() {
  if (starting.value || running.value || finished) {
    return
  }
  const id = ++generation
  starting.value = true
  failure.value = ''
  try {
    room.start()
    if (realtime) {
      context ??= wx.createWebAudioContext()
      output ??= createWebAudioOutput(mixer, context, { blockSize: 960, onError: fail })
      await output.start()
      if (generation !== id) {
        return
      }
    }
    starting.value = false
    running.value = true
    message.value = '点声场发出脉冲，越靠近中央，信号越响。'
    stalled = 0
    tick()
    if (running.value) {
      timer = setInterval(tick, 50)
    }
  }
  catch (error) {
    if (id === generation) {
      fail(error)
    }
  }
}
function level(index: number, delta: number) {
  const bus: AudioBus = buses[index]!
  if (delta) {
    const next = Math.max(0, Math.min(100, levels.value[index]! + delta))
    levels.value[index] = next
    bus.fadeTo(next / 100, running.value ? 0.05 : 0)
  }
  else {
    bus.setMuted(!bus.muted)
    muted.value[index] = bus.muted
  }
  message.value = `${names[index]} · ${bus.muted ? '已静音' : `${levels.value[index]}%`}`
}
function ping() {
  if (running.value) {
    room.ping()
    lastPing = Date.now()
    message.value = `定位脉冲 · ${point.value}`
    display()
  }
}
function move(event: { type: string, touches?: { clientX: number, clientY: number }[] }) {
  const touch = event.touches?.[0]
  const rect = space.current
  if (!touch || !rect) {
    return
  }
  const u = Math.min(1, Math.max(0, (touch.clientX - rect.left) / rect.width))
  const v = Math.min(1, Math.max(0, (touch.clientY - rect.top) / rect.height))
  if (!Number.isFinite(u + v)) {
    return
  }
  const x = (u - 0.5) * 12
  const y = (v - 0.5) * 8
  marker.value = `left: ${u * 100}%; top: ${v * 100}%`
  point.value = `${Math.abs(x) < 0.1 ? '中' : x < 0 ? '左' : '右'} ${Math.hypot(x, y).toFixed(1)}`
  room.move(x, y)
  if (event.type === 'touchstart' || Date.now() - lastPing >= 300) {
    ping()
  }
}
function action(name: string) {
  switch (name) {
    case 'start':
      if (running.value || starting.value) {
        pause()
        message.value = '已暂停 · 音频时钟冻结'
      }
      else {
        void start()
      }
      break
    case 'stop':
      pause()
      room.stop()
      message.value = '已停止 · 声部已归还对象池'
      break
    case 'switch':
      message.value = room.change() ? '海浪和雨幕交叉渐变 · 1 秒' : '当前没有可用声部'
      break
    case 'burst':
      room.burst()
      message.value = '已请求 12 个短音效 · 环境声优先保留'
      break
    case 'probe': {
      const probe = probeStereo()
      result.value = `${probe.passed ? '通过' : '未通过'} · 左 ${probe.left.toFixed(3)} / 右 ${probe.right.toFixed(3)} · 淡出${probe.silent ? '归零' : '异常'} · 抢占 ${probe.steals}`
      break
    }
  }
  display()
}
onReady(() => {
  wx.createSelectorQuery().select('#space').boundingClientRect().exec(([rect]) => {
    if (rect?.width && rect.height && !finished) {
      space.attach(rect)
    }
  })
})
onHide(() => {
  if (running.value || starting.value) {
    pause()
    message.value = '离开页面后已暂停，点启动继续。'
  }
})
onUnload(() => {
  finished = true
  pause()
  output?.dispose()
  mixer.dispose()
  if (context) {
    void context.close().catch((error: unknown) => {
      // eslint-disable-next-line no-console
      console.warn('关闭音频上下文失败', error)
    })
  }
})
</script>

<template>
  <view class="desk">
    <view class="bar"><text class="kicker">TIDAL / 25</text><text class="clock">{{ backend }}</text></view>
    <view class="bar"><text class="title">{{ weather }} {{ progress }}</text><text class="clock">{{ elapsed }} s · 24 kHz</text></view>
    <view id="space" class="space" @touchstart="move" @touchmove.stop="move">
      <view class="horizon" /><view class="axis" />
      <text class="west">L</text><text class="east">R</text>
      <view class="ear" />
      <view class="source" :style="marker" />
      <text class="distance">{{ point }}</text>
    </view>
    <view class="meters">
      <view class="readout"><text>L</text><view class="track"><view class="fill" :style="`width:${left}%`" /></view><text class="peak">{{ left }}%</text></view>
      <view class="readout"><text>R</text><view class="track"><view class="fill" :style="`width:${right}%`" /></view><text class="peak">{{ right }}%</text></view>
    </view>
    <view class="row">
      <button id="start" class="accent" @tap="action('start')">{{ running ? '暂停' : starting ? '取消启动' : '启动' }}</button>
      <button id="swap" :disabled="!running" @tap="action('switch')">{{ weather === '海浪' ? '切到雨幕' : '切到海浪' }}</button>
      <button id="stop" @tap="action('stop')">停止</button>
    </view>
    <view v-for="(name, i) in names" :key="name" class="row strip">
      <text class="name">{{ name }}</text>
      <button :id="`down${i}`" @tap="level(i, -10)">−</button><text class="gain">{{ levels[i] }}%</text><button :id="`up${i}`" @tap="level(i, 10)">+</button>
      <button :id="`mute${i}`" :class="{ chosen: muted[i] }" @tap="level(i, 0)">{{ muted[i] ? '取消静音' : '静音' }}</button>
    </view>
    <view class="row">
      <button id="ping" :disabled="!running" @tap="ping">定位脉冲</button><button id="burst" :disabled="!running" @tap="action('burst')">连发 12 次</button><button id="probe" @tap="action('probe')">PCM 自检</button>
    </view>
    <view class="readout">声部 {{ active }}/8 · 池 {{ pool }} · 复用 {{ reused }} · 抢占 {{ stolen }}</view>
    <view class="caption">{{ failure || message }}</view>
    <view v-if="result" id="result" class="caption">{{ result }}</view>
  </view>
</template>

<style src="../showcase/studio.css"></style>

<style>
.space { position: relative; height: 270rpx; margin: 10px; overflow: hidden; color: #a7b9d7; background: #1b2c49; border-radius: 14px; }
.horizon, .axis, .source, .ear, .west, .east, .distance { position: absolute; }
.horizon { top: 50%; left: 0; width: 100%; height: 1px; background: #385575; }
.axis { top: 0; left: 50%; width: 1px; height: 100%; background: #385575; }
.ear, .source { top: 50%; left: 50%; width: 14px; height: 14px; margin: -7px; background: #7ee6cf; border-radius: 50%; }
.source { width: 22px; height: 22px; margin: -11px; background: #ffcc80; }
.west, .east, .distance { font: 600 12px monospace; }
.west { top: 12px; left: 14px; }
.east { top: 12px; right: 14px; }
.distance { right: 14px; bottom: 10px; color: #ffcc80; }
.meters { margin-bottom: 14px; }
.track { flex: 1; height: 7px; background: #21324f; border-radius: 4px; }
.fill { height: 7px; background: #7ee6cf; border-radius: 4px; }
.peak { width: 42px; text-align: right; }
.name, .gain { font-size: 14px; }
.name { width: 52px; }
.gain { width: 44px; text-align: center; }
.strip button:last-child { flex: 1.7; }
.row button[disabled] { color: #8796af; background: #192943; }
</style>
