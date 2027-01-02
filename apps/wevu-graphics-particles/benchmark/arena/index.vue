<script setup lang="ts">
import { onHide, onReady, onShow, onUnload, ref } from 'wevu'
import { canvasTouch } from '../../src/engines/canvasTouch'
import { useCanvasBounds } from '../canvasBounds'
import { frameDrivers } from '../scheduling'
import { createSession, defaultAddress } from './connection'
import { height, width } from './match'
import { drawArena } from './panel'

definePageJson({ navigationBarTitleText: '星港 · 脉冲对战', navigationBarBackgroundColor: '#10192f', navigationBarTextStyle: 'white' })
const game = createSession()
const info = ref(game.report())
const message = ref('')
const failure = ref('')
const lobby = ref(false)
const endpoint = ref(defaultAddress)
const code = ref('')
const delays = [0, 100, 200] as const
let pointer: number | undefined
const bounds = useCanvasBounds('#arena', () => {
  pointer = undefined
})
let canvas: CanvasRenderingContext2D | undefined
let cancel: (() => void) | undefined
let visible = true
let ready = false
let revision = 0
let last = 0
let scheduled = false

function update() {
  const next = game.report()
  if ((Object.keys(next) as (keyof typeof next)[]).some(k => next[k] !== info.value[k])) {
    info.value = next
  }
}
function draw() {
  if (canvas) {
    drawArena(canvas, game.frame, game.id, game.destination)
  }
}
function advance(timestamp?: number) {
  const now = timestamp ?? Date.now()
  game.update(now)
  draw()
  if (now - last >= 100) {
    last = now
    update()
  }
}
function stop() {
  revision++
  scheduled = false
  cancel?.()
  cancel = undefined
  last = 0
  canvas = undefined
  pointer = undefined
}
function mount() {
  if (!ready || !visible || scheduled || canvas) {
    return
  }
  scheduled = true
  const id = ++revision
  wx.createSelectorQuery()
    .select('#arena')
    .fields({ node: true, rect: true, size: true })
    .exec(([box]) => {
      if (!visible || revision !== id) {
        return
      }
      scheduled = false
      try {
        if (!box?.node || !box.width || !box.height) {
          throw new Error('无法获取对战画布')
        }
        bounds.attach(box)
        box.node.width = width * 2
        box.node.height = height * 2
        const context: CanvasRenderingContext2D = box.node.getContext('2d')
        if (!context) {
          throw new Error('需要 Canvas 2D')
        }
        context.scale(2, 2)
        canvas = context
        failure.value = ''
        draw()
        cancel = frameDrivers(box.node, Date.now)[0]!.start((timestamp) => {
          if (visible && revision === id) {
            advance(timestamp)
          }
        })
      }
      catch (e) {
        stop()
        failure.value = String(e)
      }
    })
}
function act(key: string, i = 0) {
  message.value = ''
  try {
    if (key === 'practice' || key === 'create' || key === 'join') {
      game.start(key, endpoint.value.trim(), code.value.trim())
      lobby.value = false
      last = 0
    }
    else if (key === 'leave') {
      game.leave()
      lobby.value = true
    }
    else if (key === 'config') {
      lobby.value = !lobby.value
    }
    else if (key === 'interrupt') {
      game.interrupt()
    }
    else if (key === 'delay') {
      game.delay(delays[i]!)
    }
    else if (key === 'fire') {
      game.fire()
    }
    update()
    draw()
  }
  catch (e) {
    message.value = String(e)
  }
}
function handle(phase: 'start' | 'move' | 'end' | 'cancel', event: Parameters<typeof canvasTouch>[1]) {
  const box = bounds.current
  if (!box || phase === 'cancel') {
    pointer = undefined
    return
  }
  const finger = canvasTouch(phase, event, pointer)
  if (finger === undefined) {
    return
  }
  if (!finger) {
    pointer = undefined
    return
  }
  if (phase === 'start') {
    pointer = finger.identifier ?? -1
  }
  if (phase === 'end') {
    pointer = undefined
  }
  const x = ((finger.x ?? finger.clientX! - box.left) * width) / box.width
  const y = ((finger.y ?? finger.clientY! - box.top) * height) / box.height
  if (Number.isFinite(x + y)) {
    game.move({ x: Math.max(0, Math.min(width, x)), y: Math.max(0, Math.min(height, y)) })
    message.value = ''
  }
}
function address(event: { detail: { value: string } }) {
  endpoint.value = event.detail.value
}
function invitation(event: { detail: { value: string } }) {
  code.value = event.detail.value
}
onReady(() => {
  ready = true
  act('practice')
  mount()
})
onShow(() => {
  visible = true
  mount()
})
onHide(() => {
  visible = false
  stop()
  game.suspend()
})
onUnload(() => {
  visible = false
  stop()
  game.leave()
})
</script>

<template>
  <view class="desk">
    <view class="bar"><text id="room" class="kicker subject">{{ info.room }}</text><text class="clock">{{ info.name }} · {{ info.phase }}</text></view>
    <canvas id="arena" class="arena" type="2d" :disable-scroll="true" @touchstart="handle('start', $event)" @touchmove.stop="handle('move', $event)" @touchend="handle('end', $event)" @touchcancel="handle('cancel', $event)" />
    <view v-if="failure" class="row"><text>{{ failure }}</text><button id="retry" @tap="mount">重试</button></view>
    <view class="bar"><text id="score" class="score">{{ info.score || '等待进入对局' }}</text><text class="clock">7 分制</text></view>
    <view class="readout"><text>{{ info.stats || '创建房间，或输入六位房间号。' }}</text></view>
    <view class="row"><button id="fire" class="accent" :disabled="!info.online || info.cooling" @tap="act('fire')">{{ info.cooling ? '充能中' : '发射脉冲' }}</button><button id="drop" :disabled="!info.online" @tap="act('interrupt')">断线演练</button><button id="leave" @tap="act('leave')">离开</button></view>
    <view class="row library"><button id="practice" :class="{ chosen: info.lag >= 0 && !lobby }" @tap="act('practice')">本机练习</button><button id="config" :class="{ chosen: lobby }" @tap="act('config')">{{ lobby ? '收起联机设置' : '多人联机' }}</button></view>
    <view v-if="lobby" class="config">
      <view class="row"><input id="endpoint" class="addr" :maxlength="160" :value="endpoint" placeholder="wss://…/arena" @input="address"></view>
      <view class="row"><button id="create" class="chosen" @tap="act('create')">创建房间</button><input id="invite" class="invite" type="number" :maxlength="6" :value="code" placeholder="房间号" @input="invitation"><button id="join" @tap="act('join')">加入</button></view>
      <view class="caption">本机地址只用于开发者工具本地联调。跨设备请填同一个合法 WSS 地址。</view>
    </view>
    <view v-else-if="info.lag >= 0" class="row library"><text class="lag">模拟往返</text><button v-for="(ms, i) in delays" :id="`lag${i}`" :key="ms" :class="{ chosen: info.lag === ms }" @tap="act('delay', i)">{{ ms }} ms</button></view>
    <view id="hint" class="caption">{{ message || info.hint || '轻触或拖动飞船，点发射锁定最近对手。白色箭头是你，击中得 1 分。' }}</view>
  </view>
</template>

<style src="../showcase/studio.css"></style>

<style>
.arena { display: block; width: 100%; height: 483rpx; margin: 10px 0; background: #070f24; }
.score { flex: 1; font-size: 14px; font-weight: 600; line-height: 22px; color: #e5edff; white-space: pre-wrap; }
.readout { margin: 3px 0 12px; }
.lag { font-size: 12px; color: #c2d2ee; }
.library { margin-top: 12px; }
.row button[disabled] { color: #91a2bf; background: #1b2943; }
.addr, .invite { box-sizing: border-box; width: 100%; height: 40px; padding: 0 9px; font-size: 13px; background: #21324f; border-radius: 7px; }
.invite { width: 34%; text-align: center; }
</style>
