<script setup lang="ts">
import { useStudio } from '../showcase/useStudio'
import { cast } from './cast'
import { collisions } from './collisions'
import { actor, daylight, optics } from './lighting'
import { typecase } from './typecase'

definePageJson({ navigationBarTitleText: '进阶实验', navigationBarBackgroundColor: '#10192f', navigationBarTextStyle: 'white' })
const topics = ['动态字库', '连续碰撞', '适配渲染', '投影图集', '屏幕空间', '角色联动']
const instructions = [
  '播放以轮换字形。点按画布回收闲置页，对比不同显存预算下的采样比例。',
  '旋杆在一个物理步内扫过半圈。对比普通和连续检测，或观察不同组粒子相撞。',
  '拖动角色穿过视锥边缘。低预算模式强制减少骨骼额度，比较实际绘制与剔除。',
  '拖动光源位置，比较近远两级、三级投影与六面点光阴影。',
  '观察球体在地面的倒影、接触暗部与光束遮挡；点按可移动光源。',
  '拖动左侧角色的手腕。右侧骨架使用不同的骨长，披风固定在肩部并与身体碰撞。',
]
const { heading, unit, action, options, message, playing, clock, dragAction, open, play, step, setAction, pick } = useStudio([typecase, collisions, actor, daylight, optics, cast], ['cache', 'contact', 'actor', 'sun', 'screen', 'rig'], 'field/index')
</script>

<template>
  <view class="desk">
    <view class="bar">
      <text class="kicker">WEVU / FIELD 0{{ unit + 1 }}</text>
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
    <view class="caption">{{ instructions[unit] }}</view>
    <view class="readout">切换实验</view>
    <view class="row library topics">
      <button v-for="(name, idx) in topics" :id="`field${idx}`" :key="name" :class="{ chosen: unit === idx }" @tap="open(idx)">{{ name }}</button>
    </view>
  </view>
</template>

<style src="../showcase/studio.css"></style>

<style>
.topics, .modes { flex-wrap: wrap; }
.topics button { flex: 1 0 28%; }
.modes button { flex: 1 0 17%; }
</style>
