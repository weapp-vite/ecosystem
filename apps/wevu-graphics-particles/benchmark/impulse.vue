<script setup lang="ts">
import { useSolverRun } from './useSolverRun'

definePageJson({ navigationBarTitleText: 'P20-3 3D 顺序冲量', navigationBarBackgroundColor: '#10192f', navigationBarTextStyle: 'white' })
const note = '普通与 SI 各做四轮，SI 另补检新接触，按步交替先后，计时仅含内核。持续施力会做功，动能仅比较末态。SI 与精确路径允许轨迹差异；有回退时不报告加速比。万体末态门槛：动能相对差绝对值 <5%，穿透 P99 <0.01、峰值 <0.05。'
const { title, device, active, progress, result, settings, begin, copy, interrupt } = useSolverRun('P20-3', '万体顺序冲量', note)
</script>

<template>
  <view class="desk">
    <view class="bar">
      <text class="kicker">WEVU / P20-3</text>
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
    <view v-else class="summary">{{ active ? '请保持前台。最后一段关闭 SI，验证精确回放。' : '相同初态、相同步数。对比每轮重新检测和步内流形复用，记录速度、接触和残留穿透。' }}</view>
    <view class="caption">{{ note }}</view>
  </view>
</template>

<style src="./showcase/studio.css"></style>

<style>
progress { margin: 16px 0; }
.summary { margin-top: 14px; }
.report { white-space: pre-wrap; }
</style>
