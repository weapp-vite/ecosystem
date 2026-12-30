<script setup lang="ts">
import type { Bridge } from './game'
import { createPhysicsWasmLoader } from '@wevu/pixijs/physics-wasm'
import init from '@wevu/pixijs/physics.wasm?init'
import { onHide, ref } from 'wevu'
import { useArcadeScreen } from '../arcade'
import { canvasTouch } from '../canvasTouch'
import { createBridge } from './game'
import { createPainter, width } from './paint'
import { canvasHeight, grabRail, height } from './rails'

definePageJson({ navigationStyle: 'default', navigationBarTitleText: '云谷吊桥', navigationBarBackgroundColor: '#fff4d8', disableScroll: true })
const { page, inset, project, layout, record, save } = useArcadeScreen('bridge.best.v1', width, height)
const error = ref('')
let game: Bridge | undefined
let paused = false
let pointer: number | undefined
let side = 0
let railDrag: ReturnType<typeof grabRail>
const native = ref(false)
const left = ref(0)
const right = ref(0)
const locked = ref(true)
const rolling = ref(false)
let refresh: (() => void) | undefined

function active(scene: Bridge) {
  return scene.phase === 'setup' || scene.phase === 'rolling'
}
function syncControls(scene: Bridge) {
  left.value = Math.round(scene.settings[0]! * 100)
  right.value = Math.round(scene.settings[1]! * 100)
  locked.value = paused || !active(scene)
  rolling.value = scene.phase === 'rolling'
}
function adjust(index: number, value: number) {
  if (game && !locked.value) {
    game.adjust(index, value / 100)
    syncControls(game)
  }
}
function slide(index: number, event: { detail: { value: number } }) {
  adjust(index, event.detail.value)
}
function launch() {
  if (game && !locked.value) {
    game.launch()
    syncControls(game)
  }
}
function cancel() {
  railDrag = undefined
  pointer = undefined
}
function toggleMode() {
  cancel()
  native.value = !native.value
  refresh?.()
  wx.nextTick(page.refresh)
}
function fail(reason: unknown) {
  error.value = `无法架桥：${String(reason)}`
}
const surface = page.mount('#bridge', createPainter, (painter, assets) => {
  let stop: (() => void) | undefined
  refresh = () => {
    if (!game) {
      return
    }
    syncControls(game)
    painter.update(game, record(game.score), paused, native.value)
    assets.invalidate()
    if (paused || !active(game)) {
      stop?.()
      stop = undefined
      save()
    }
    else if (!stop) {
      stop = assets.onFrame((seconds) => {
        if (!game) {
          return false
        }
        game.advance(Math.min(0.05, seconds))
        painter.update(game, record(game.score), false, native.value, seconds)
        if (!active(game)) {
          syncControls(game)
          cancel()
          stop = undefined
          save()
          return false
        }
      })
    }
  }
  void createBridge(createPhysicsWasmLoader(init)).then((scene) => {
    if (!assets.active) {
      scene.dispose()
      return
    }
    game = scene
    refresh?.()
  }).catch(fail)
  return {
    layout(size) {
      cancel()
      layout(size, native.value ? height : canvasHeight)
    },
    dispose() {
      stop?.()
      cancel()
      save()
      game?.dispose()
      game = refresh = undefined
    },
  }
}, fail)
function handle(phase: 'start' | 'move' | 'end', event: WechatMiniprogram.TouchEvent) {
  if (!game || (phase === 'start') !== (pointer === undefined)) {
    return
  }
  const touch = canvasTouch(phase, event, pointer)
  if (touch === null) {
    cancel()
    return
  }
  if (!touch) {
    return
  }
  const point = surface.point({ changedTouches: [touch] })
  if (!point) {
    cancel()
    return
  }
  const { x, y } = project(point)
  if (phase === 'start') {
    if (x < 0 || x > width || y < 0 || y > (native.value ? height : canvasHeight)) {
      return
    }
    if (paused || !active(game)) {
      if (x < 66 || x > 274 || y < 320 || y > (paused ? 423 : 379)) {
        return
      }
      if (paused) {
        if (y > 380) {
          game.retry()
        }
        paused = false
      }
      else {
        game.next()
      }
      refresh?.()
      return
    }
    if (x >= 283 && y <= 60) {
      paused = true
      refresh?.()
      return
    }
    if (!native.value && y >= height) {
      railDrag = grabRail(game.settings, x, y)
      if (!railDrag) {
        return
      }
    }
    else {
      side = x < 170 ? 0 : 1
      const tip = game.tips[side]!
      if ((x - tip.x) ** 2 + (y - tip.y) ** 2 > 28 ** 2) {
        return
      }
    }
    pointer = touch.identifier ?? -1
  }
  if (railDrag) {
    game.adjust(railDrag.side, railDrag.at(x))
  }
  else {
    game.lift(side, y)
  }
  syncControls(game)
  if (phase === 'end') {
    cancel()
  }
}
onHide(() => {
  cancel()
  if (game && active(game)) {
    paused = true
    refresh?.()
  }
})
</script>

<template>
  <view class="bridge" :style="{ paddingBottom: inset }">
    <canvas id="bridge" class="board" type="2d" :disable-scroll="true" aria-label="云谷吊桥，调节左右吊索接平桥面，出发送件到对岸红旗" @touchstart="handle('start', $event)" @touchmove.stop="handle('move', $event)" @touchend="handle('end', $event)" @touchcancel="cancel" />
    <view class="panel">
      <view v-if="native" class="cable">
        <text>左索 {{ left }}%</text>
        <button :disabled="locked" aria-label="放松左索" @tap="adjust(0, left - 2)">−</button>
        <slider id="left-rope" class="track" :disabled="locked" :value="left" :min="0" :max="100" :step="1" :block-size="26" active-color="#ff835d" background-color="#567674" block-color="#fff4d8" @changing="slide(0, $event)" @change="slide(0, $event)" />
        <button :disabled="locked" aria-label="收紧左索" @tap="adjust(0, left + 2)">+</button>
      </view>
      <view v-if="native" class="cable">
        <text>右索 {{ right }}%</text>
        <button :disabled="locked" aria-label="放松右索" @tap="adjust(1, right - 2)">−</button>
        <slider id="right-rope" class="track" :disabled="locked" :value="right" :min="0" :max="100" :step="1" :block-size="26" active-color="#58d4bd" background-color="#567674" block-color="#fff4d8" @changing="slide(1, $event)" @change="slide(1, $event)" />
        <button :disabled="locked" aria-label="收紧右索" @tap="adjust(1, right + 2)">+</button>
      </view>
      <view class="buttons">
        <button class="switch" @tap="toggleMode">{{ native ? '用画布滑杆' : '用原生滑杆' }}</button>
        <button class="send" :disabled="locked || rolling" @tap="launch">{{ rolling ? '运送中' : '出发送件' }}</button>
      </view>
    </view>
    <text v-if="error" class="error">{{ error }}</text>
  </view>
</template>

<style>
page, .bridge { height: 100%; background: #153e40; }
.bridge { box-sizing: border-box; display: flex; flex-direction: column; }
.board { display: block; width: 100%; flex: 1; min-height: 0; }
.panel { flex: none; padding: 6px 12px 10px; color: #fff4d8; }
.cable { display: flex; align-items: center; height: 48px; font-size: 14px; font-weight: bold; }
.cable text { width: 82px; }
.track { flex: 1; margin: 0 12px; }
.cable button { flex: none; width: 40px; height: 40px; margin: 0; padding: 0; line-height: 40px; font-size: 22px; color: #fff4d8; background: #326361; border-radius: 50%; }
.buttons { display: flex; align-items: center; }
.switch { width: 35%; line-height: 44px; font-size: 14px; padding: 0; background: #326361; color: #fff4d8; border-radius: 22px; }
.send { width: 60%; margin: 0 auto; padding: 0; line-height: 44px; background: #e45b38; color: white; border-radius: 22px; }
.send[disabled] { background: #326361; color: #fff4d8; }
.error { position: absolute; top: 30%; left: 10%; width: 80%; color: #fff4d8; background: #153e40; }
</style>
