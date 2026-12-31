<script setup lang="ts">
import { formats } from '../showcase/formats'
import { ribbons } from '../showcase/ribbons'
import { useStudio } from '../showcase/useStudio'

definePageJson({ navigationBarTitleText: '压缩资源', navigationBarBackgroundColor: '#10192f', navigationBarTextStyle: 'white' })
const topics = ['琉璃结', '潮汐缎带']
const { heading, unit, action, options, message, playing, clock, dragAction, open, play, step, setAction, pick } = useStudio([formats, ribbons], ['formats', 'ribbons'], 'codecs/index')

function library() {
  wx.redirectTo({ url: '/studio', fail: error => message.value = error.errMsg })
}
</script>

<template>
  <view class="desk">
    <view class="bar">
      <text class="kicker">WEVU / CODEC 0{{ unit + 1 }}</text>
      <text class="clock">WebGL · {{ clock }}</text>
    </view>
    <view class="title">{{ heading }}</view>
    <canvas id="space" type="webgl" class="board" :aria-label="heading" :disable-scroll="dragAction === action" @touchstart="pick" @touchmove="pick" />
    <view class="row modes">
      <button v-for="(name, idx) in options" :id="`mode${idx}`" :key="name" :class="{ chosen: action === idx }" @tap="setAction(idx)">{{ name }}</button>
    </view>
    <view class="summary">{{ message }}</view>
    <view class="row">
      <button id="play" class="accent" @tap="play">{{ playing ? '暂停' : '播放' }}</button>
      <button id="step" @tap="step(false)">单步</button>
      <button id="reset" @tap="step(true)">回到起点</button>
    </view>
    <view class="readout">独立解码分包</view>
    <view class="row library">
      <button v-for="(name, idx) in topics" :id="`codec${idx}`" :key="name" :class="{ chosen: unit === idx }" @tap="open(idx)">{{ name }}</button>
      <button id="library" @tap="library">返回工作台</button>
    </view>
  </view>
</template>

<style src="../showcase/studio.css"></style>

<style>
.modes { flex-wrap: wrap; }
.modes button { flex: 1 0 21%; }
</style>
