<script setup lang="ts">
import { useSolverRun } from './useSolverRun'

definePageJson({ navigationBarTitleText: 'P20-2 碰撞求解诊断', navigationBarBackgroundColor: '#10192f', navigationBarTextStyle: 'white' })
const note = '普通与顺序布局按步交替先后。每个实例单独建场，单位 ms。整轮和含建格索引直接计时，建格取索引减排序；SAT、流形、球和响应按重复差分估算，扫描等余项不是纯扫描。仅对照内核，不计渲染、消息和快照复制。'
const { title, device, active, progress, result, settings, begin, copy, interrupt } = useSolverRun('P20-2', '万体碰撞求解', note)
</script>

<template>
  <view class="desk">
    <view class="bar">
      <text class="kicker">WEVU / P20-2</text>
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
    <view v-else class="summary">{{ active ? '请保持前台。逐轮核对 f64 刚体与位姿；切到后台会停止。' : '一个 Worker，三套隔离实例。先比对普通内核和顺序布局，再看排序、候选、接触和冲量各占多少。' }}</view>
    <view class="caption">{{ note }}</view>
  </view>
</template>

<style src="./showcase/studio.css"></style>

<style>
progress { margin: 16px 0; }
.summary { margin-top: 14px; }
.report { white-space: pre-wrap; }
</style>
