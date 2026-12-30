<script setup lang="ts">
import { onHide, onResize, onUnload, ref } from 'wevu'
import { useArcadeScreen } from '../arcade'
import { canvasTouch } from '../canvasTouch'
import { createFlight, total } from './game'
import { mountScene } from './projected'
import { createCourse } from './scene'

definePageJson({ navigationStyle: 'default', navigationBarTitleText: '星翼穿梭', navigationBarBackgroundColor: '#090e24', navigationBarTextStyle: 'white', disableScroll: true })
const { page, inset, record, save } = useArcadeScreen('flight.best.v1', 340, 460)
const game = createFlight()
function fieldSize() {
  const info = wx.getWindowInfo?.() ?? wx.getSystemInfoSync()
  const scale = Math.min((info.windowWidth - 16) / 340, Math.max(100, info.windowHeight - Number.parseFloat(inset.value) - 144) / 460)
  return { width: `${340 * scale}px`, height: `${460 * scale}px` }
}
const size = ref(fieldSize())
onResize(() => {
  size.value = fieldSize()
  wx.nextTick(page.refresh)
})
const phase = ref(game.phase)
const score = ref(0)
const best = ref(record(0))
const passed = ref(0)
const shields = ref(3)
const notice = ref('')
const paused = ref(false)
const error = ref('')
const ready = ref(false)
let pointer: number | undefined
let dx = 0
let dy = 0
let locate: ReturnType<typeof createCourse>['locate'] | undefined
let run: (() => void) | undefined
let stop: (() => void) | undefined
function release() {
  pointer = undefined
}
function sync() {
  phase.value = game.phase
  score.value = game.score
  best.value = record(game.score)
  passed.value = game.passed
  shields.value = game.shields
}
function pause() {
  release()
  stop?.()
  stop = undefined
  paused.value = true
  save()
}
function action() {
  if (!ready.value) {
    return
  }
  if (game.phase === 'flying' && !paused.value) {
    pause()
    return
  }
  if (game.phase !== 'flying') {
    game.start()
    notice.value = '拖动飞船，穿过亮环'
    sync()
  }
  paused.value = false
  run?.()
}
const surface = page.mount('#flight', node => mountScene(node, page.invalidate, r => createCourse(r, game)), (course, assets) => {
  locate = course.locate
  ready.value = true
  run = () => {
    stop = assets.onFrame((dt) => {
      game.advance(Math.min(dt, 0.05))
      if (passed.value !== game.passed || shields.value !== game.shields) {
        const loss = shields.value - game.shields
        if (loss) {
          notice.value = loss === 2 ? '撞上红晶 · 护盾 −2' : '漏过航门 · 护盾 −1'
        }
        else if (game.score > score.value) {
          notice.value = `${game.streak} 连穿 · +${game.score - score.value}`
        }
        sync()
      }
      if (game.phase !== 'flying') {
        release()
        save()
        stop = undefined
        return false
      }
    })
  }
  return { layout: release, dispose() {
    pause()
    locate = run = undefined
    ready.value = false
  } }
}, (reason) => {
  error.value = `需要 WebGL：${String(reason)}`
})
function steer(kind: 'start' | 'move' | 'end', event: WechatMiniprogram.TouchEvent) {
  if (paused.value || game.phase !== 'flying') {
    return
  }
  const touch = canvasTouch(kind, event, pointer)
  if (touch === undefined) {
    return
  }
  if (!touch || kind === 'end') {
    release()
    return
  }
  const p = surface.point({ changedTouches: [touch] })
  const world = p && locate?.(p.x, p.y)
  if (!world) {
    return
  }
  if (kind === 'start') {
    pointer = touch.identifier ?? -1
    dx = game.x - world[0]
    dy = game.y - world[1]
  }
  game.steer(world[0] + dx, world[1] + dy)
}
onHide(() => {
  if (game.phase === 'flying') {
    pause()
  }
})
onUnload(save)
</script>

<template>
  <view class="screen" :style="{ paddingBottom: inset }">
    <view class="hud"><text>护盾 {{ shields }}</text><text>航门 {{ passed }} / {{ total }}</text><text>{{ score }} 分</text></view>
    <canvas id="flight" class="sky" :style="size" type="webgl" :disable-scroll="true" @touchstart="steer('start', $event)" @touchmove.stop="steer('move', $event)" @touchend="steer('end', $event)" @touchcancel="release" />
    <text v-if="error" class="tip">{{ error }}</text>
    <text v-else-if="phase === 'ready'" class="tip">任意处拖动 · 穿过青环，避开红晶</text>
    <text v-else-if="phase === 'flying'" class="tip">{{ paused ? '航行暂停' : notice }}</text>
    <text v-else class="tip">{{ phase === 'won' ? '抵达星港' : '护盾耗尽' }} · 最高 {{ best }} 分</text>
    <button id="launch" :disabled="!ready" @tap="action">{{ phase === 'ready' ? '起飞' : phase === 'flying' ? paused ? '继续' : '暂停' : '再飞一次' }}</button>
  </view>
</template>

<style>
page { background: #090e24; }
.screen { height: 100vh; box-sizing: border-box; display: flex; flex-direction: column; align-items: center; color: #eaf7ff; }
.hud { display: flex; justify-content: space-between; width: 90%; line-height: 48px; font-size: 15px; font-weight: 700; color: #7df5de; }
.sky { border-radius: 18px; background: #131735; }
.tip { font-size: 14px; line-height: 40px; color: #ccd9f6; }
#launch { width: 62%; color: #101833; background: #ffcc76; font-size: 17px; font-weight: 700; border-radius: 28px; line-height: 44px; margin: 0; }
</style>
