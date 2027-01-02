<script setup lang="ts">
import { useSolverRun } from './useSolverRun'

definePageJson({ navigationBarTitleText: 'P20-5 增量碰撞', navigationBarBackgroundColor: '#10192f', navigationBarTextStyle: 'white' })
const note = '正式成绩含积分至打包，不含通信与渲染。新旧补检顺序不同，允许轨迹分化。速度单测不含快照恢复。时间单位 ms/步，越低越好。80 ms 是阶段目标，不代表 60 FPS。万体末态门槛：动能相对差绝对值 <5%，穿透 P99 <0.01、峰值 <0.05。'
const { title, device, active, progress, result, settings, begin, copy, interrupt } = useSolverRun('P20-5', '万体增量碰撞对照', note)
</script>

<template>
  <view class="desk">
    <view class="bar">
      <text class="kicker">WEVU / P20-5</text>
      <text class="clock">{{ progress }}%</text>
    </view>
    <view class="title">{{ title }}</view>
    <view class="caption">{{ device }}</view>
    <progress :percent="progress" active-color="#7ee6cf" background-color="#21324f" stroke-width="5" />
    <view class="summary report">{{ settings }}</view>
    <view class="row">
      <button v-if="active" id="stop" class="warn" @tap="interrupt('手动停止')">停止诊断</button>
      <button v-else id="run" :class="{ accent: !result }" @tap="begin">{{ result ? '重新诊断' : '开始万体对照' }}</button>
      <button v-if="result" id="copy" class="accent" @tap="copy">复制完整报告</button>
    </view>
    <view v-if="result" class="summary report">{{ result }}</view>
    <view v-else class="summary">{{ active ? '请保持前台。每步核对 f64 状态与位姿，切后台会中断。' : '首轮建格，中途和末轮按位移补检。同一内核另测速度剪枝，逐步核对增量和重建两种索引。' }}</view>
    <view class="caption">{{ note }}</view>
  </view>
</template>

<style src="./showcase/studio.css"></style>

<style>
progress { margin: 16px 0; }
.summary { margin-top: 14px; }
.report { white-space: pre-wrap; }
</style>
