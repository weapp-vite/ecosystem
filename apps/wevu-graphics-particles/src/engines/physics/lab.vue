<script setup lang="ts">
import type { Experiment, Phase } from './experiments'
import { useGraphicsPageLite } from '@wevu/pixijs'
import { onHide, ref } from 'wevu'
import { canvasTouch } from '../canvasTouch'
import { useMotion } from '../motion'
import { createExperimentCanvas } from './experimentCanvas'
import { createExperiment, studies } from './experiments'

definePageJson({ navigationStyle: 'default', navigationBarTitleText: '物理实验台' })
const page = useGraphicsPageLite({ maxPixelRatio: 2 })
const { attach, paused, fps, toggle } = useMotion()
const active = ref(0)
const status = ref('')
const action = ref('')
const alternate = ref('')
const error = ref('')
let scene: Experiment | undefined
let select: ((index: number) => void) | undefined
let sx = 1
let sy = 1
let pointer: number | undefined

function cancelTouch() {
  if (pointer !== undefined) {
    scene?.touch('cancel', 0, 0)
    pointer = undefined
  }
}

function report(value: string, primary?: string, secondary?: string) {
  status.value = value
  if (primary) {
    action.value = primary
  }
  if (secondary) {
    alternate.value = secondary
  }
}

const surface = page.mount('#lab', createExperimentCanvas, (renderer, assets) => {
  select = (index) => {
    cancelTouch()
    active.value = index
    alternate.value = ''
    action.value = studies[index]!.action
    scene = createExperiment(index, report)
    renderer.set(scene)
    assets.invalidate()
  }
  select(active.value)
  attach(assets, dt => scene?.tick(dt))
  return {
    layout({ width, height }) {
      sx = 320 / width
      sy = 320 / height
    },
    dispose() {
      cancelTouch()
      select = scene = undefined
    },
  }
}, (reason) => {
  error.value = String(reason)
})

function handle(phase: Exclude<Phase, 'cancel'>, event: WechatMiniprogram.TouchEvent) {
  if (!scene || paused.value) {
    return
  }
  const touch = canvasTouch(phase, event, pointer)
  if (touch === null) {
    cancelTouch()
    return
  }
  if (!touch) {
    return
  }
  if (phase === 'end') {
    pointer = undefined
    scene.touch('end', 0, 0)
    return
  }
  // 部分宿主会同时提供视口坐标和同值的 x/y；不能把视口原点当作画布原点。
  const { clientX, clientY } = touch
  const point = surface.point({ changedTouches: [{ clientX, clientY }] }) ?? surface.point({ changedTouches: [touch] })
  if (point) {
    pointer = touch.identifier ?? -1
    scene.touch(phase, point.x * sx, point.y * sy)
  }
}

function choose(index: number) {
  if (active.value !== index) {
    select?.(index)
  }
}
function reset() {
  select?.(active.value)
}
function play(secondary = false) {
  if (!paused.value) {
    cancelTouch()
    if (secondary) {
      scene?.alternate?.()
    }
    else {
      scene?.action()
    }
  }
}
function pause() {
  cancelTouch()
  toggle()
}
onHide(cancelTouch)
</script>

<template>
  <view class="study">
    <view class="tools tabs">
      <button v-for="(tab, index) in studies" :id="`lab-${index}`" :key="tab.name" :class="{ active: active === index }" :aria-pressed="active === index" @tap="choose(index)">{{ tab.name }}</button>
    </view>
    <canvas id="lab" type="2d" class="surface" :disable-scroll="true" @touchstart="handle('start', $event)" @touchmove="handle('move', $event)" @touchend="handle('end', $event)" @touchcancel="cancelTouch" />
    <text v-if="error" class="caption">{{ error }}</text>
    <view v-else>
      <view class="stats"><text id="status">{{ status }}</text><text>{{ paused ? '已暂停' : `${fps} FPS` }}</text></view>
      <text class="caption">{{ studies[active].hint }}</text>
      <view class="tools controls">
        <button id="action" class="active" :disabled="paused" @tap="play(false)">{{ action }}</button>
        <button v-if="alternate" id="alternate" :disabled="paused" @tap="play(true)">{{ alternate }}</button>
        <button id="reset" @tap="reset">重置</button>
        <button id="pause" @tap="pause">{{ paused ? '继续' : '暂停' }}</button>
      </view>
    </view>
  </view>
</template>

<style src="../study.css"></style>

<style>
.tabs button { padding: 0; }
.surface { border-radius: 18rpx; }
.controls button { flex: 1 0 auto; }
.controls button[disabled] { opacity: 0.55; }
</style>
