<script setup lang="ts">
import { createVfxPlayer } from '@wevu/pixijs/vfx'
import { onLoad, ref } from 'wevu'
import nebula from './nebula.json'
import { previewKey, useVfxStage } from './stage'

definePageJson({ navigationBarTitleText: '星潮 · 播放器', navigationBarBackgroundColor: '#10192f', navigationBarTextStyle: 'white' })
const error = ref('')
const summary = ref('')
const source = ref('内置示例')
let player = createVfxPlayer(nebula)
let stage: ReturnType<typeof useVfxStage>
function update() {
  const { project, frame } = player
  summary.value = `${Math.floor(frame.frame)} / ${project.lastFrame} F · ${frame.count} 粒子 · ${project.layers.length} 层`
}
function advance(seconds: number) {
  player.advance(seconds)
  update()
  if (!player.playing) {
    stage.pause()
  }
}
stage = useVfxStage(() => player.frame, advance, () => player.pause())
const { failure, running, load } = stage
function act(name: string) {
  if (name === 'back') {
    wx.navigateBack({ fail: () => wx.redirectTo({ url: '/vfx/index' }) })
    return
  }
  if (name === 'play' && !player.playing) {
    player.play()
    stage.play()
  }
  else {
    player.pause()
    stage.pause()
    if (name === 'reset') {
      player.seek(0)
    }
    if (name === 'step') {
      player.seek(Math.floor(player.frame.frame) + 1)
    }
  }
  update()
  stage.render()
}
onLoad((query) => {
  try {
    if (query?.preview === '1') {
      source.value = '当前项目'
      player = createVfxPlayer(wx.getStorageSync(previewKey))
    }
    player.seek(Math.min(player.project.lastFrame, Math.max(0, Number(query?.frame ?? 54))))
    update()
  }
  catch (caught) {
    error.value = String(caught)
  }
})
</script>

<template>
  <view class="desk">
    <view class="bar"><text class="kicker">VFX / {{ source }}</text><text class="clock">{{ summary }}</text></view>
    <canvas v-if="!error" id="stage" type="webgl" class="board preview" />
    <view v-if="error || failure" class="row"><text>{{ error || failure }}</text><button v-if="!error" @tap="load">重试</button></view>
    <view class="row">
      <button id="back" @tap="act('back')">返回工坊</button>
      <button id="play" class="accent" :disabled="!!error || !!failure" @tap="act('play')">{{ running ? '暂停' : '播放' }}</button>
      <button id="step" :disabled="!!error" @tap="act('step')">单步</button>
      <button id="reset" :disabled="!!error" @tap="act('reset')">回起点</button>
    </view>
    <view class="caption">独立读取特效 JSON。播放、暂停和定位均不依赖编辑器状态。</view>
  </view>
</template>

<style src="../showcase/studio.css"></style>

<style>
.preview { height: 431.25rpx; }
</style>
