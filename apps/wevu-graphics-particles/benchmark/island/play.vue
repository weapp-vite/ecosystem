<script setup lang="ts">
import { createIslandProject, readIslandProject } from '@wevu/pixijs/landscape'
import { onLoad, ref } from 'wevu'
import { forecast, previewKey, useIslandStage, weather } from './stage'

definePageJson({ navigationBarTitleText: '潮汐岛 · 漫游', navigationBarBackgroundColor: '#10192f', navigationBarTextStyle: 'white' })
const summary = ref('')
const error = ref('')
let island: ReturnType<typeof readIslandProject> | undefined
const stage = useIslandStage(() => island, undefined, true)
const { clock, visible, running, failure, load } = stage
onLoad((query) => {
  try {
    const local = query?.preview === '1'
    island = local ? readIslandProject(wx.getStorageSync(previewKey)) : createIslandProject()
    summary.value = `${local ? '当前场景' : '示例'} · ${forecast[weather.indexOf(island.climate.weather)]} · 水位 ${island.water.level.toFixed(2)}`
  }
  catch (e) { error.value = `场景无法打开：${String(e)}` }
})
function act(key: string) {
  if (key === 'back') {
    wx.navigateBack({ fail: () => wx.redirectTo({ url: '/island/index' }) })
  }
  else if (key === 'run') {
    if (running.value) {
      stage.pause()
    }
    else { stage.play() }
  }
  else if (key === 'reset') {
    stage.resetClock()
    stage.resetView()
  }
  else { stage.orbit(key === 'left' ? 0.12 : -0.12) }
}
</script>

<template>
  <view class="desk">
    <view class="bar"><text class="kicker">{{ summary }}</text><text class="clock">{{ clock }} · {{ visible }} 株</text></view>
    <canvas v-if="!error" id="stage" type="webgl" class="board" />
    <view v-if="error || failure" class="row"><text>{{ error || failure }}</text><button v-if="!error" @tap="load">重试</button></view>
    <view v-else class="row"><button id="left" @tap="act('left')">左转</button><button id="run" @tap="act('run')">{{ running ? '暂停' : '播放' }}</button><button id="right" @tap="act('right')">右转</button><button id="reset" @tap="act('reset')">从头看</button></view>
    <view class="row"><button id="back" class="accent" @tap="act('back')">返回世界工坊</button></view>
  </view>
</template>

<style src="../showcase/studio.css"></style>

<style>
.board { height: 460rpx; }
</style>
