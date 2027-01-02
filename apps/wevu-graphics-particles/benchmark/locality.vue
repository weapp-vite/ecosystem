<script setup lang="ts">
import { useSolverRun } from './useSolverRun'

definePageJson({ navigationBarTitleText: 'P20-4 SI 分段诊断', navigationBarBackgroundColor: '#10192f', navigationBarTextStyle: 'white' })
const note = '正式成绩含积分至打包，不含通信与渲染。分段差值按相同现场逐项启用，受毫秒时钟量化影响。80 ms 是阶段目标，不代表 60 FPS。万体末态门槛：动能相对差绝对值 <5%，穿透 P99 <0.01、峰值 <0.05。'
const { title, device, active, progress, result, settings, begin, copy, interrupt } = useSolverRun('P20-4', '万体补检与流形复用', note)
</script>

<template>
  <view class="desk">
    <view class="bar">
      <text class="kicker">WEVU / P20-4</text>
      <text class="clock">{{ progress }}%</text>
    </view>
    <view class="title">{{ title }}</view>
    <view class="caption">{{ device }}</view>
    <progress :percent="progress" active-color="#7ee6cf" background-color="#21324f" stroke-width="5" />
    <view class="summary report">{{ settings }}</view>
    <view class="row">
      <button v-if="active" id="stop" class="warn" @tap="interrupt('手动停止')">停止诊断</button>
      <button v-else id="run" :class="{ accent: !result }" @tap="begin">{{ result ? '重新诊断' : '开始万体诊断' }}</button>
      <button v-if="result" id="copy" class="accent" @tap="copy">复制完整报告</button>
    </view>
    <view v-if="result" class="summary report">{{ result }}</view>
    <view v-else class="summary">{{ active ? '请保持前台。每步核对 f64 状态与位姿，切后台会中断。' : '同一初态，交替对比 P20-3 和 P20-4。分别测量格键复用、盒体分离证据与速度剪枝。' }}</view>
    <view class="caption">{{ note }}</view>
  </view>
</template>

<style src="./showcase/studio.css"></style>

<style>
progress { margin: 16px 0; }
.summary { margin-top: 14px; }
.report { white-space: pre-wrap; }
</style>
