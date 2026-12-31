<script setup lang="ts">
import { useGraphicsPageLite } from '@wevu/pixijs'
import { onHide, onResize, ref } from 'wevu'
import { canvasTouch } from '../canvasTouch'
import { createHarbor, docks, maxPull } from './harbor'
import { createHarborScene } from './harborScene'
import { mountScene } from './projected'

definePageJson({ navigationStyle: 'default', navigationBarTitleText: '星港摆锤', navigationBarBackgroundColor: '#101A30', navigationBarTextStyle: 'white', disableScroll: true })
const page = useGraphicsPageLite({ frameClock: 'canvas', maxPixelRatio: 1.5 })
const game = createHarbor()
const phase = ref(game.phase)
const level = ref(0)
const shots = ref(0)
const strength = ref(0)
const paused = ref(false)
const ready = ref(false)
const error = ref('')
const names = docks.map(d => d.name)
let pointer: number | undefined
let origin = 0
let saved = 0
let scene: ReturnType<typeof createHarborScene> | undefined
let run: (() => void) | undefined
let stop: (() => void) | undefined
function fieldSize() {
  const info = wx.getWindowInfo?.() ?? wx.getSystemInfoSync()
  const bottom = info.safeArea ? Math.max(0, info.screenHeight - info.safeArea.bottom) : 0
  const scale = Math.min((info.windowWidth - 24) / 344, Math.max(140, info.windowHeight - bottom - 172) / 400)
  return { width: `${344 * scale}px`, height: `${400 * scale}px` }
}
const size = ref(fieldSize())
function sync() {
  phase.value = game.phase
  strength.value = Math.round(game.pull / maxPull * 100)
  page.invalidate()
}
function cancel() {
  if (pointer !== undefined) {
    game.aim(saved)
    pointer = undefined
    sync()
  }
}
function pause() {
  cancel()
  if (game.phase === 'swing') {
    stop?.()
    stop = undefined
    paused.value = true
  }
}
function reset(next = game.level) {
  pause()
  game.reset(next)
  level.value = next
  paused.value = false
  sync()
}
function action() {
  if (!ready.value || pointer !== undefined) {
    return
  }
  if (game.phase === 'clear') {
    if (game.level + 1 === docks.length) {
      shots.value = 0
    }
    reset((game.level + 1) % docks.length)
  }
  else if (game.phase === 'miss') {
    reset()
  }
  else if (game.phase === 'swing' && !paused.value) {
    pause()
  }
  else {
    if (game.phase === 'aim') {
      game.release()
      shots.value++
    }
    paused.value = false
    sync()
    run?.()
  }
}
onHide(pause)
onResize(() => {
  cancel()
  size.value = fieldSize()
  wx.nextTick(page.refresh)
})
const surface = page.mount('#harbor', node => mountScene(node, page.invalidate, r => createHarborScene(r, game)), (view, assets) => {
  scene = view
  run = () => {
    stop = assets.onFrame((dt) => {
      game.advance(dt)
      if (game.phase !== 'swing') {
        stop = undefined
        sync()
        return false
      }
    })
  }
  ready.value = true
  sync()
  return { dispose() {
    pause()
    scene = run = undefined
    ready.value = false
  } }
}, (reason) => {
  error.value = String(reason)
})
function steer(kind: 'start' | 'move' | 'end', event: WechatMiniprogram.TouchEvent) {
  if (game.phase !== 'aim' || !scene) {
    return
  }
  const touch = canvasTouch(kind, event, pointer)
  if (touch === undefined) {
    return
  }
  const p = touch && surface.point({ changedTouches: [touch] })
  const hit = p && scene.locate(p.x, p.y)
  if (hit) {
    if (kind === 'start') {
      pointer = touch!.identifier ?? -1
      origin = hit[0]
      saved = game.pull
    }
    game.aim(saved + origin - hit[0])
    sync()
  }
  if (kind === 'end') {
    pointer = undefined
    action()
  }
}
</script>

<template>
  <view class="harbor">
    <view class="status"><text>0{{ level + 1 }} / 03 · {{ names[level] }}</text><text class="count">已挥锤 {{ shots }} 次</text></view>
    <canvas id="harbor" type="webgl" class="port" :style="size" :disable-scroll="true" @touchstart="steer('start', $event)" @touchmove.stop="steer('move', $event)" @touchend="steer('end', $event)" @touchcancel="cancel" />
    <text v-if="error" class="tip">{{ error }}</text>
    <text v-else-if="phase === 'aim'" class="tip">向左拉锤蓄力 · 松手击落金箱</text>
    <text v-else-if="phase === 'clear'" class="tip">{{ level === 2 ? '三座星港全部通关' : '金箱已击落' }} · 共 {{ shots }} 锤</text>
    <text v-else-if="phase === 'miss'" class="tip">金箱还在高处，试试换个力度</text>
    <text v-else class="tip">{{ paused ? '已暂停' : '金箱下降一个箱高即过关' }}</text>
    <view class="controls">
      <button id="launch" :disabled="!ready" @tap="action">{{ phase === 'aim' ? `挥锤 · ${strength}%` : phase === 'clear' ? level === 2 ? '重新挑战' : '下一关' : phase === 'miss' ? '再试一次' : paused ? '继续' : '暂停' }}</button>
      <button id="reset" :disabled="!ready" @tap="reset()">重置</button>
    </view>
  </view>
</template>

<style>
page { background: #101a30; }
.harbor { color: #f7f8ff; text-align: center; }
.status, .controls { display: flex; align-items: center; justify-content: space-between; width: 93vw; margin: 0 auto; }
.status { height: 56px; font-size: 17px; font-weight: 700; color: #ffce72; }
.count { font-size: 14px; color: #a9c6d7; }
.port { margin: 0 auto; background: #131735; border-radius: 16px; }
.tip { display: block; font-size: 14px; line-height: 48px; color: #c6d9e9; }
.controls button { width: 30%; margin: 0; font-size: 17px; line-height: 46px; color: white; background: #29405d; border-radius: 14px; }
#launch { width: 66%; font-weight: bold; color: #251b14; background: #ffbe53; }
</style>
