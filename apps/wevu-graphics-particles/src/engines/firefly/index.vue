<script setup lang="ts">
import { onHide, onResize, onUnload, ref } from 'wevu'
import { useArcadeScreen } from '../arcade'
import { canvasTouch } from '../canvasTouch'
import { createNight, height, width } from './game'
import { createPainter } from './paint'

definePageJson({ navigationStyle: 'default', navigationBarTitleText: '萤火守夜', navigationBarBackgroundColor: '#081f29', navigationBarTextStyle: 'white', disableScroll: true })
const { page, inset, project, layout, record, save } = useArcadeScreen('firefly.best.v1', width, height)
const game = createNight()
const flat = ref(false)
const phase = ref(game.phase)
const health = [1, 2, 3, 4, 5]
const hp = ref(5)
const score = ref(0)
const power = ref(1)
const wave = ref(1)
const seconds = ref(60)
const kills = ref(0)
const best = ref(record(0))
const paused = ref(false)
const error = ref('')
const backend = ref('')
const fps = ref(0)
const ready = ref(false)
let pointer: number | undefined
let unloaded = false
let toggleFrame: (() => void) | undefined
let surface: ReturnType<typeof page.mount> | undefined
function fieldSize() {
  const info = wx.getWindowInfo?.() ?? wx.getSystemInfoSync()
  const available = info.windowHeight - Number.parseFloat(inset.value) - 180
  const scale = Math.min((info.windowWidth - 16) / width, Math.max(120, available) / height)
  return { width: `${width * scale}px`, height: `${height * scale}px` }
}
const size = ref(fieldSize())
onResize(() => {
  size.value = fieldSize()
  wx.nextTick(page.refresh)
})
function release() {
  pointer = undefined
  game.stop()
}
function sync() {
  phase.value = game.phase
  hp.value = game.hp
  wave.value = game.wave
  seconds.value = Math.ceil(game.remaining)
  power.value = game.power
  kills.value = game.kills
  score.value = game.score
  best.value = record(game.score)
}
function action() {
  if (!ready.value) {
    return
  }
  release()
  if (game.phase === 'playing') {
    paused.value = !paused.value
  }
  else {
    game.start()
    paused.value = false
    fps.value = 0
  }
  sync()
  toggleFrame?.()
}
function mount() {
  if (unloaded) {
    return
  }
  const fallback = flat.value
  surface = page.mount(fallback ? '#night2d' : '#night', node => createPainter(node, game, page.invalidate, fallback), (renderer, assets) => {
    backend.value = renderer.backend
    ready.value = true
    let stop: (() => void) | undefined
    toggleFrame = () => {
      assets.invalidate()
      if (paused.value || game.phase !== 'playing') {
        stop?.()
        stop = undefined
        save()
        return
      }
      let elapsed = 0
      let frames = 0
      let nextHud = 0
      stop = assets.onFrame((dt) => {
        game.advance(Math.min(dt, 0.05))
        if (dt > 0) {
          elapsed += dt
          frames++
        }
        if (game.phase !== 'playing') {
          release()
          sync()
          save()
          stop = undefined
          return false
        }
        nextHud -= dt
        if (nextHud <= 0) {
          sync()
          nextHud = 0.15
        }
        if (elapsed >= 1) {
          fps.value = Math.round(frames / elapsed)
          backend.value = renderer.backend
          elapsed = frames = 0
        }
      })
    }
    return {
      layout(bounds) {
        release()
        layout(bounds)
      },
      dispose() {
        stop?.()
        toggleFrame = undefined
        ready.value = false
        release()
      },
    }
  }, (reason) => {
    if (!fallback) {
      paused.value = game.phase === 'playing'
      flat.value = true
      wx.nextTick(mount)
    }
    else {
      error.value = `无法打开林地：${String(reason)}`
    }
  })
}
mount()
function handle(kind: 'start' | 'move' | 'end', event: WechatMiniprogram.TouchEvent) {
  if (paused.value || game.phase !== 'playing') {
    return
  }
  const touch = canvasTouch(kind, event, pointer)
  if (touch === undefined) {
    return
  }
  if (kind === 'end' || !touch) {
    release()
    return
  }
  const local = surface?.point({ changedTouches: [touch] })
  if (!local) {
    return
  }
  const { x, y } = project(local)
  if (kind === 'start') {
    pointer = touch.identifier ?? -1
  }
  game.moveTo(x, y)
}
onHide(() => {
  release()
  if (game.phase === 'playing' && !paused.value) {
    action()
  }
})
onUnload(() => {
  unloaded = true
  record(game.score)
  save()
  game.dispose()
})
</script>

<template>
  <view class="night" :style="{ paddingBottom: inset }">
    <view class="hud">
      <view><text class="caption">生命</text><view class="hearts"><view v-for="n in health" :key="n" class="pip" :class="{ lit: n <= hp }" /></view></view>
      <view class="middle"><text class="caption">第 {{ wave }} / 3 波</text><text class="timer">{{ seconds }} s</text></view>
      <view class="right"><text class="caption">得分</text><text class="score">{{ score }}</text></view>
    </view>
    <view class="field" :style="size">
      <canvas v-if="flat" id="night2d" type="2d" class="forest" :disable-scroll="true" @touchstart="handle('start', $event)" @touchmove.stop="handle('move', $event)" @touchend="handle('end', $event)" @touchcancel="release" />
      <canvas v-else id="night" type="webgl" class="forest" :disable-scroll="true" @touchstart="handle('start', $event)" @touchmove.stop="handle('move', $event)" @touchend="handle('end', $event)" @touchcancel="release" />
    </view>
    <view class="foot">
      <text v-if="error" class="hint">{{ error }}</text>
      <text v-else-if="phase === 'ready'" class="hint">按住跟随指尖，松手停止 · 坚持 60 秒</text>
      <text v-else-if="paused" class="hint">已暂停 · {{ backend }} · {{ fps ? `${fps} FPS` : '采样中' }}</text>
      <text v-else-if="phase === 'playing'" class="hint">击退 {{ kills }} · 火力 {{ power }} 级 · 晶石回血，满血升级</text>
      <text v-else class="hint">{{ phase === 'won' ? '守到天亮' : '萤火熄灭' }} · 击退 {{ kills }} · 最高分 {{ best }}</text>
      <button id="action" :disabled="!ready" @tap="action">{{ !ready ? '正在点灯' : phase === 'ready' ? '开始守夜' : paused ? '继续守夜' : phase === 'playing' ? '暂停' : '再来一局' }}</button>
    </view>
  </view>
</template>

<style>
page, .night { height: 100%; color: #fff5c5; background: #081f29; }
.night { box-sizing: border-box; display: flex; flex-direction: column; align-items: center; justify-content: space-evenly; }
.hud { display: flex; align-items: center; justify-content: space-between; width: 90%; height: 66px; }
.hud > view { width: 31%; }
.caption { display: block; font-size: 13px; color: #99d8c4; }
.middle { text-align: center; }
.right { text-align: right; }
.timer, .score { font-size: 23px; font-weight: bold; line-height: 30px; }
.timer { color: #ffdb76; }
.hearts { display: flex; align-items: center; height: 30px; }
.pip { width: 12px; height: 16px; margin-right: 4px; background: #27494e; border-radius: 8px; }
.lit { background: #ff7990; }
.field { overflow: hidden; background: #123d41; border-radius: 16px; }
.forest { display: block; width: 100%; height: 100%; }
.foot { height: 94px; text-align: center; }
.hint { display: block; font-size: 14px; line-height: 32px; color: #c6e9cd; }
.foot button { width: 218px; height: 46px; margin: 6px auto 0; font-size: 18px; font-weight: bold; line-height: 46px; color: #122b32; background: #ffdb76; border-radius: 23px; }
</style>
