<script setup lang="ts">
import { useGraphicsPageLite } from '@wevu/pixijs'
import { onHide, ref } from 'wevu'
import { createJointLab } from './jointLab'
import { mountScene } from './projected'

definePageJson({ navigationStyle: 'default', navigationBarTitleText: '关节实验室', navigationBarBackgroundColor: '#10172b', navigationBarTextStyle: 'white', disableScroll: true })
const page = useGraphicsPageLite({ maxPixelRatio: 1.5, frameClock: 'canvas' })
const ready = ref(false)
const error = ref('')
const phase = ref<'ready' | 'playing' | 'paused'>('ready')
const angle = ref(0)
let start: (() => void) | undefined
let stop: (() => void) | undefined
let lab: ReturnType<typeof createJointLab> | undefined

function pause() {
  if (phase.value === 'playing') {
    stop?.()
    stop = undefined
    phase.value = 'paused'
    if (lab) {
      angle.value = lab.angle()
    }
  }
}
function launch() {
  if (phase.value === 'playing') {
    pause()
  }
  else {
    start?.()
  }
}
function reset() {
  if (!lab) {
    return
  }
  pause()
  lab.reset()
  angle.value = lab.angle()
  phase.value = 'ready'
  page.invalidate()
}
onHide(pause)
page.mount('#joints', node => mountScene(node, page.invalidate, createJointLab), (scene, assets) => {
  lab = scene
  angle.value = scene.angle()
  start = () => {
    phase.value = 'playing'
    let elapsed = 0
    stop = assets.onFrame((dt) => {
      const step = Math.min(dt, 0.05)
      scene.advance(step)
      elapsed += step
      if (elapsed >= 0.1) {
        elapsed -= 0.1
        angle.value = scene.angle()
      }
    })
  }
  ready.value = true
  return { dispose() {
    pause()
    start = undefined
    lab = undefined
    ready.value = false
  } }
}, (reason) => {
  error.value = String(reason)
})
</script>

<template>
  <view class="lab">
    <view class="labels">
      <text class="hinge">铰链 · {{ angle }}°</text>
      <text class="spring">弹簧 · 伸缩</text>
    </view>
    <canvas id="joints" type="webgl" class="field" />
    <view class="labels">
      <text class="rope">绳索 · 限长</text>
      <text class="distance">刚杆 · 定长</text>
    </view>
    <view class="tip">{{ error || '观察左下绳索从松弛到绷紧，对比右下刚杆' }}</view>
    <view class="actions">
      <button id="launch" :disabled="!ready" @tap="launch">{{ phase === 'playing' ? '暂停' : phase === 'paused' ? '继续' : '开始实验' }}</button>
      <button id="reset" :disabled="!ready" @tap="reset">重置</button>
    </view>
  </view>
</template>

<style>
page { background: #10172b; }
.lab { width: 92vw; max-width: 64vh; margin: 2vh auto 0; text-align: center; }
.field { width: 92vw; height: 92vw; max-width: 64vh; max-height: 64vh; background: #131735; border-radius: 16px; }
.labels { display: flex; font-size: 15px; font-weight: 600; line-height: 6vh; }
.labels text { width: 50%; }
.hinge { color: #ff947a; }
.spring { color: #52ebcd; }
.rope { color: #ffc46b; }
.distance { color: #bfadff; }
.tip { color: #c4d5ef; font-size: 13px; margin: 1vh 0 3vh; }
.actions { display: flex; justify-content: space-between; }
.actions button { margin: 0; color: white; background: #304362; width: 34%; font-size: 16px; line-height: 44px; }
#launch { color: #10172b; background: #68efd4; width: 62%; font-weight: 600; }
</style>
