<script setup lang="ts">
import type { BoardPhase, BoardView } from './board'
import { ref } from 'wevu'
import { useBoard } from './board'
import { islands } from './islands'
import { createWatch, modes } from './night'
import routes from './night.json'

definePageJson({ navigationBarTitleText: '灯塔夜巡', navigationBarBackgroundColor: '#10192f', navigationBarTextStyle: 'white' })

const asset = islands()
const paused = ref(false)
const hidden = ref(true)
const placing = ref(false)
const beacon = ref(0)
const debug = ref(false)
const opened = ref(false)
const regionCount = ref(0)
const alert = ref('')
const coords = ref('')
const hint = ref('')
const intercept = ref(false)
const labels = ref<string[]>([])
let watch = createWatch(asset, routes)
let last = ''

function refresh() {
  const actor = watch.game.position
  const count = Math.ceil(watch.beaconTime)
  if (count !== beacon.value) {
    beacon.value = count
  }
  const pos = `坐标 ${Math.round(actor.x)}, ${Math.round(actor.y)}`
  if (coords.value !== pos) {
    coords.value = pos
  }
  let chase = 0
  let bait = 0
  let search = 0
  let returning = 0
  let signature = ''
  for (const unit of watch.guards) {
    if (unit.targetId === asset.player) {
      chase++
    }
    else if (unit.targetId === 'beacon') {
      bait++
    }
    else if (unit.mode === 'search') {
      search++
    }
    else if (unit.mode === 'return') {
      returning++
    }
    signature += unit.mode + (unit.targetId ?? '') + Number(unit.blocked)
  }
  if (signature !== last) {
    last = signature
    labels.value = watch.guards.map(g => `${g.id}  ${g.blocked ? '受阻' : g.targetId === 'beacon' ? '追信标' : modes[g.mode]}`)
  }
  const title = paused.value ? '模拟已暂停' : chase ? `${chase} 台守卫正在追击你` : bait ? `${bait} 台守卫追踪信标` : search ? '搜查最后目击点' : returning ? '守卫归队中' : '沿线巡逻中'
  if (alert.value !== title) {
    alert.value = title
  }
  intercept.value = chase + bait > 0
  hidden.value = !watch.visible
  debug.value = watch.debug
  regionCount.value = watch.regions
  opened.value = watch.opened
  hint.value = placing.value ? '点一处可通行地面放置信标，再点按钮取消。' : watch.notice
}

function input(phase: BoardPhase, x: number, y: number, view: BoardView) {
  if (phase !== 'start' || paused.value) {
    return
  }
  const game = watch.game
  const id = view.pick(x, y)
  if (!placing.value && id && game.tap(id)) {
    refresh()
    return
  }
  const p = game.pieces.find(item => item.id === id)?.position ?? view.ground(x, y)
  if (!p) {
    return
  }
  const cell = { x: Math.round(p.x), y: Math.round(p.y) }
  if (cell.x < 0 || cell.x >= asset.columns || cell.y < 0 || cell.y >= asset.rows) {
    return
  }
  if (placing.value) {
    placing.value = false
    watch.lureAt(cell)
  }
  else {
    game.moveTo(cell)
  }
  refresh()
}

const board = useBoard(watch.game, input, () => ({ guides: watch.guides, showCollision: watch.debug }), refresh)
const { handle, failure, load } = board
function act(command: string) {
  switch (command) {
    case 'cloak':
      watch.hide(watch.visible)
      break
    case 'lure':
      placing.value = !placing.value
      break
    case 'mesh':
      watch.toggleMesh()
      break
    case 'gate':
      watch.openGate()
      break
    case 'pause':
      paused.value = !paused.value
      board.play(!paused.value)
      break
    case 'reset':
      watch = createWatch(asset, routes)
      last = ''
      paused.value = placing.value = false
      board.replace(watch.game)
      board.play(true)
      break
    case 'editor':
      wx.navigateBack({ fail: () => wx.redirectTo({ url: '/world/index' }) })
      return
  }
  refresh()
  board.draw()
}
refresh()
board.play(true)
</script>

<template>
  <view class="desk">
    <view class="bar"><text class="kicker">夜巡 / {{ hidden ? '隐身中' : '已现身' }}</text><text class="clock">{{ coords }}</text></view>
    <view class="bar"><text id="status" class="title subject" :class="{ tracking: intercept }">{{ alert }}</text><text class="clock">{{ regionCount }} 个区域</text></view>
    <canvas id="board" class="board watch" type="webgl" :disable-scroll="true" @touchstart="handle('start', $event)" @touchend="handle('end', $event)" @touchcancel="handle('cancel', $event)" />
    <view v-if="failure" class="row"><text>{{ failure }}</text><button @tap="load">重试</button></view>
    <view class="readout"><text v-for="(label, i) in labels" :key="i" class="unit">{{ label }}</text></view>
    <view id="hint" class="summary">{{ hint }}</view>
    <view class="row">
      <button id="cloak" class="accent" :disabled="paused" @tap="act('cloak')">{{ hidden ? '现身' : '隐身' }}</button>
      <button id="lure" :class="{ chosen: placing }" :disabled="paused" @tap="act('lure')">{{ placing ? '取消投放' : beacon ? `信标 ${beacon} 秒` : '投放信标' }}</button>
      <button id="gate" :disabled="opened || paused" @tap="act('gate')">{{ opened ? '已开闸' : '打开闸门' }}</button>
    </view>
    <view class="row">
      <button id="mesh" :class="{ chosen: debug }" @tap="act('mesh')">{{ debug ? '隐藏网格' : '导航网格' }}</button>
      <button id="pause" @tap="act('pause')">{{ paused ? '继续' : '暂停' }}</button>
      <button id="reset" @tap="act('reset')">重置</button>
      <button id="editor" @tap="act('editor')">地图工坊</button>
    </view>
    <view class="caption">点地面移动，点驿站自动前往。红线追击，黄线搜查，紫灯归队。守卫看不穿墙，隐身后只记得最后的位置。</view>
  </view>
</template>

<style src="../showcase/studio.css"></style>

<style>
.watch { height: 460rpx; }
.tracking { color: #ffaaa0; }
.unit { flex: 1; line-height: 32px; text-align: center; background: #21324f; border-radius: 7px; }
.row button[disabled] { color: #889bb7; background: #192943; }
</style>
