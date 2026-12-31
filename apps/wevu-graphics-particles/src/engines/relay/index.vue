<script setup lang="ts">
import type { Relay } from './paint'
import { createPhysicsWasmLoader } from '@wevu/pixijs/physics-wasm'
import init from '@wevu/pixijs/physics.wasm?init'
import { onHide, ref } from 'wevu'
import { useArcadeScreen } from '../arcade'
import { canvasTouch } from '../canvasTouch'
import { createRelay } from './game'
import { createPainter, height, width } from './paint'

definePageJson({ navigationStyle: 'default', navigationBarTitleText: '星轨弹珠', navigationBarBackgroundColor: '#101532', navigationBarTextStyle: 'white', disableScroll: true })
const { page, inset, project, layout, record, save } = useArcadeScreen('relay.best.v1', width, height)
const error = ref('')
let game: Relay | undefined
let pointer: number | undefined
let launching = false
let paused = false
let refresh: (() => void) | undefined

function cancel() {
  pointer = undefined
  launching = false
}
function fail(reason: unknown) {
  error.value = `弹珠台启动失败：${String(reason)}`
}
const surface = page.mount('#relay', createPainter, (painter, assets) => {
  let stop: (() => void) | undefined
  refresh = () => {
    if (!game) {
      return
    }
    painter.update(game, record(game.score), paused)
    assets.invalidate()
    if (paused || game.phase !== 'playing') {
      stop?.()
      stop = undefined
      save()
    }
    else if (!stop) {
      stop = assets.onFrame((seconds) => {
        if (!game) {
          return false
        }
        game.advance(Math.min(seconds, 0.05))
        painter.update(game, record(game.score), false, seconds)
        if (game.phase !== 'playing') {
          cancel()
          stop = undefined
          save()
          return false
        }
      })
    }
  }
  void createRelay(createPhysicsWasmLoader(init)).then((scene) => {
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
      layout(size)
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
  const { clientX, clientY } = touch
  const point = surface.point({ changedTouches: [{ clientX, clientY }] }) ?? surface.point({ changedTouches: [touch] })
  if (!point) {
    cancel()
    return
  }
  const { x, y } = project(point)
  if (phase === 'start') {
    if (paused || (game.phase !== 'ready' && game.phase !== 'playing')) {
      if (x < 65 || x > 275 || y < 320 || y > (paused ? 424 : 380)) {
        return
      }
      if (paused) {
        if (y > 380) {
          game.reset()
        }
        paused = false
      }
      else if (game.phase === 'clear') {
        game.launch()
      }
      else {
        game.reset()
      }
      refresh?.()
      return
    }
    if (x >= 282 && x <= width && y >= 6 && y <= 66) {
      paused = true
      refresh?.()
      return
    }
    if (x < 0 || x > width || y < 75 || y > height) {
      return
    }
    pointer = touch.identifier ?? -1
    launching = game.phase === 'ready'
  }
  game.move(x)
  if (phase === 'end') {
    if (launching) {
      game.launch()
      refresh?.()
    }
    cancel()
  }
  else if (launching) {
    refresh?.()
  }
}
onHide(() => {
  cancel()
  if (game?.phase === 'playing') {
    paused = true
    refresh?.()
  }
})
</script>

<template>
  <view class="relay" :style="{ paddingBottom: inset }">
    <canvas id="relay" type="2d" class="board" :disable-scroll="true" aria-label="星轨弹珠，轻触发球，左右滑动接球，击碎全部砖块" @touchstart="handle('start', $event)" @touchmove="handle('move', $event)" @touchend="handle('end', $event)" @touchcancel="cancel" />
    <text v-if="error" class="error">{{ error }}</text>
  </view>
</template>

<style>
page, .relay { height: 100%; background: #101532; }
.relay { box-sizing: border-box; }
.board { display: block; width: 100%; height: 100%; }
.error { position: absolute; top: 30%; left: 10%; width: 80%; color: #ffdfac; background: #101532; }
</style>
