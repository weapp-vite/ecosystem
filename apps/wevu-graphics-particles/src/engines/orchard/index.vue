<script setup lang="ts">
import type { Orchard } from './paint'
import { createPhysicsWasmLoader } from '@wevu/pixijs/physics-wasm'
import init from '@wevu/pixijs/physics.wasm?init'
import { onHide, ref } from 'wevu'
import { useArcadeScreen } from '../arcade'
import { canvasTouch } from '../canvasTouch'
import { createOrchard } from './game'
import { createPainter, height, top, width } from './paint'

definePageJson({ navigationStyle: 'default', navigationBarTitleText: '果园邮局', navigationBarBackgroundColor: '#fff5da', disableScroll: true })
const { page, inset, layout, project, record, save } = useArcadeScreen('orchard.best.v1', width, height)
const error = ref('')
let pointer: number | undefined
let paused = false
let game: Orchard | undefined
let refresh: (() => void) | undefined
function fail(reason: unknown) {
  error.value = `果箱打开失败：${String(reason)}`
}
const surface = page.mount('#orchard', createPainter, (painter, assets) => {
  let stop: (() => void) | undefined
  refresh = () => {
    if (!game) {
      return
    }
    painter.update(game, record(game.score), paused, pointer !== undefined)
    assets.invalidate()
    if (paused || game.over) {
      stop?.()
      stop = undefined
      save()
    }
    else if (!stop) {
      stop = assets.onFrame((dt) => {
        if (!game) {
          return false
        }
        game.advance(Math.min(dt, 0.05))
        painter.update(game, record(game.score), paused, pointer !== undefined)
        if (game.over) {
          pointer = undefined
          stop = undefined
          save()
          return false
        }
      })
    }
  }
  void createOrchard(createPhysicsWasmLoader(init)).then((scene) => {
    if (!assets.active) {
      scene.dispose()
      return
    }
    game = scene
    refresh?.()
  }).catch(fail)
  return {
    layout(size) {
      pointer = undefined
      layout(size)
    },
    dispose() {
      save()
      stop?.()
      game?.dispose()
      game = refresh = pointer = undefined
    },
  }
}, fail)
function cancel() {
  pointer = undefined
  refresh?.()
}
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
    if (paused || game.over) {
      if (x >= 65 && x <= 275 && y >= 314 && y <= (paused ? 414 : 369)) {
        if (game.over || y > 369) {
          game.reset()
        }
        paused = false
        refresh?.()
      }
      return
    }
    if (x >= 286 && x <= width && y >= 5 && y <= 63) {
      paused = true
      refresh?.()
      return
    }
    if (x < 0 || x > width || y < top || y > top + 480) {
      return
    }
    pointer = touch.identifier ?? -1
  }
  game.move(x)
  if (phase === 'end') {
    pointer = undefined
    game.drop()
  }
  refresh?.()
}
onHide(() => {
  pointer = undefined
  if (game && !game.over) {
    paused = true
    refresh?.()
  }
})
</script>

<template>
  <view class="orchard" :style="{ paddingBottom: inset }">
    <canvas id="orchard" type="2d" class="board" :disable-scroll="true" aria-label="果园邮局，左右拖动，松手投果，相同水果碰撞升级" @touchstart="handle('start', $event)" @touchmove="handle('move', $event)" @touchend="handle('end', $event)" @touchcancel="cancel" />
    <text v-if="error" class="error">{{ error }}</text>
  </view>
</template>

<style>
page, .orchard { height: 100%; background: #fff5da; }
.orchard { box-sizing: border-box; }
.board { display: block; width: 100%; height: 100%; }
.error { position: absolute; top: 30%; left: 10%; width: 80%; color: #87331f; background: #fff5da; }
</style>
