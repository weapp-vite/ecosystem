<script setup lang="ts">
import type { LevelEvent } from '@wevu/pixijs/world'
import type { BoardPhase, BoardView } from './board'
import { createGameLevel } from '@wevu/pixijs/world'
import { onLoad, ref } from 'wevu'
import { previewKey, useBoard } from './board'
import { islands } from './islands'

definePageJson({ navigationBarTitleText: '关卡试玩', navigationBarBackgroundColor: '#10192f', navigationBarTextStyle: 'white' })
const source = ref('示例资源')
const status = ref('点地面移动，点闸门开路')
const event = ref('等待触发事件')
const actions = ref(0)
const running = ref(true)
const failure = ref('')
function dispatch(item: LevelEvent) {
  actions.value++
  event.value = `${item.name} · ${item.id} · ${item.when}`
}
const harbor = islands()
let scene = createGameLevel(harbor, dispatch)
let json: unknown = harbor
let previous = ''
function update() {
  const { status: state, position, path } = scene
  const label = state === 'moving' ? `寻路中 · ${path.length - 1} 格` : state === 'arrived' ? '已抵达' : state === 'blocked' ? '目标被挡 · 请选择其他格' : '点地面移动，点闸门开路'
  const next = `${label} · (${Math.round(position.x)}, ${Math.round(position.y)})`
  if (previous !== next) {
    previous = status.value = next
  }
}
function input(phase: BoardPhase, x: number, y: number, view: BoardView) {
  if (phase !== 'start' || !running.value || failure.value) {
    return
  }
  const id = view.pick(x, y)
  if (id && scene.tap(id)) {
    update()
    return
  }
  const hit = scene.pieces.find(p => p.id === id)
  const point = hit?.position ?? view.ground(x, y)
  if (point) {
    const cell = { x: Math.round(point.x), y: Math.round(point.y) }
    if (cell.x >= 0 && cell.y >= 0 && cell.x < scene.asset.columns && cell.y < scene.asset.rows) {
      scene.moveTo(cell)
      update()
    }
  }
}
const board = useBoard(scene, input, undefined, update)
const { handle, load, failure: renderError } = board
function reset() {
  try {
    scene = createGameLevel(json, dispatch)
    board.replace(scene)
    running.value = true
    actions.value = 0
    event.value = '等待触发事件'
    failure.value = previous = ''
    update()
    board.play(true)
  }
  catch (error) {
    running.value = false
    board.play(false)
    failure.value = `关卡加载失败：${String(error)}`
  }
}
function pause() {
  running.value = !running.value
  board.play(running.value)
}
function back() {
  wx.navigateBack({ fail: () => wx.redirectTo({ url: '/world/index' }) })
}
onLoad((query) => {
  if (query?.preview === '1') {
    source.value = '当前项目'
    json = wx.getStorageSync(previewKey)
  }
  if (json !== harbor) {
    reset()
  }
  else {
    update()
    board.play(true)
  }
})
</script>

<template>
  <view class="desk">
    <view class="bar"><text class="kicker">WORLD / PLAY</text><text class="clock">{{ source }}</text></view>
    <view class="title">{{ status }}</view>
    <canvas v-if="!failure" id="board" class="board play-board" type="webgl" :disable-scroll="true" @touchstart="handle('start', $event)" @touchend="handle('end', $event)" @touchcancel="handle('cancel', $event)" />
    <view v-if="renderError" class="row"><text>{{ renderError }}</text><button @tap="load">重试</button></view>
    <view class="summary">{{ failure || event }}</view>
    <view class="row">
      <button id="back" @tap="back">返回编辑</button>
      <button id="pause" :disabled="!!failure" @tap="pause">{{ running ? '暂停' : '继续' }}</button>
      <button id="reset" class="accent" @tap="reset">重新开始</button>
    </view>
    <view class="caption">事件 {{ actions }} 次 · 浅色圆点为 AI 路线；移动取决于碰撞层，不取决于瓦片颜色。</view>
  </view>
</template>

<style src="../showcase/studio.css"></style>

<style>
.play-board { height: 460rpx; }
</style>
