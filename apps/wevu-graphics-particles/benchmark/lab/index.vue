<script setup lang="ts">
import { useStudio } from '../showcase/useStudio'
import { coupling } from './coupling'
import { forge } from './forge'
import { ink, lens } from './ink'

definePageJson({ navigationBarTitleText: '联动实验室', navigationBarBackgroundColor: '#10192f', navigationBarTextStyle: 'white' })
const topics = ['矢量图版', '光圈合成', '形变光照', '混合物理']
const instructions = ['点按画面移动太阳。单步检查局部更新，连续点击「回收」测试图集重建。', '拖动光圈改变遮罩与图层的合成位置。', '切换材质和投影，点按画面改变形变幅度。', '点按画面施加冲量，播放或单步查看粒子与刚体相互推动。']
const { heading, unit, action, options, message, playing, clock, dragAction, open, play, step, setAction, pick } = useStudio([ink, lens, forge, coupling], ['ink', 'lens', 'forge', 'coupling'], 'lab/index')
</script>

<template>
  <view class="desk">
    <view class="bar">
      <text class="kicker">WEVU / LAB 0{{ unit + 1 }}</text>
      <text class="clock">WebGL · {{ clock }}</text>
    </view>
    <view class="title">{{ heading }}</view>
    <canvas id="space" type="webgl" class="board" :aria-label="heading" :disable-scroll="dragAction === action" @touchstart="pick" @touchmove="pick" />
    <view class="row">
      <button v-for="(name, idx) in options" :id="`mode${idx}`" :key="name" :class="{ chosen: action === idx }" @tap="setAction(idx)">{{ name }}</button>
    </view>
    <view class="summary">{{ message }}</view>
    <view class="row">
      <button id="play" class="accent" @tap="play">{{ playing ? '暂停' : '播放' }}</button>
      <button id="step" @tap="step(false)">单步</button>
      <button id="reset" @tap="step(true)">回到起点</button>
    </view>
    <view class="caption">{{ instructions[unit] }}</view>
    <view class="readout">切换实验</view>
    <view class="row library">
      <button v-for="(name, idx) in topics" :id="`lab${idx}`" :key="name" :class="{ chosen: unit === idx }" @tap="open(idx)">{{ name }}</button>
    </view>
  </view>
</template>

<style src="../showcase/studio.css"></style>
