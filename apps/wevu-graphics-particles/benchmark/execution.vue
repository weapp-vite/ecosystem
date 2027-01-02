<script setup lang="ts">
import { useSolverRun } from './useSolverRun'

definePageJson({ navigationBarTitleText: 'P20-7 执行效率', navigationBarBackgroundColor: '#10192f', navigationBarTextStyle: 'white' })
const note = '各组先按原求解器预热。计时含积分、四轮 SI、双次补检与打包，不含渲染、消息和校验。纯 JS 由 O2 WASM 转译，不代表手写 JS。F32 从相同种子独立预热，轨迹可能分化，不参与排名。'
const { title, device, active, progress, result, settings, begin, copy, interrupt } = useSolverRun('P20-7', 'WASM 执行效率', note)
</script>

<template>
  <view class="desk">
    <view class="bar">
      <text class="kicker">WEVU / P20-7</text>
      <text class="clock">{{ progress }}%</text>
    </view>
    <view class="title">{{ title }}</view>
    <view class="caption">{{ device }}</view>
    <progress :percent="progress" active-color="#7ee6cf" background-color="#21324f" stroke-width="5" />
    <view class="summary report">{{ settings }}</view>
    <view class="row">
      <button v-if="active" id="stop" class="warn" @tap="interrupt('手动停止')">停止诊断</button>
      <button v-else id="run" :class="{ accent: !result }" @tap="begin">{{ result ? '重新诊断' : '开始六档对照' }}</button>
      <button v-if="result" id="copy" class="accent" @tap="copy">复制完整报告</button>
    </view>
    <view v-if="result" class="summary report">{{ result }}</view>
    <view v-else class="summary">{{ active ? '请保持前台，切到后台将中断。各组输出校验在计时之外。' : '比较编译档位、内联、矩阵 SAT、纯 JS 和单精度。结果按刚体数量分档，耗时越低越好。' }}</view>
    <view class="caption">{{ note }}</view>
  </view>
</template>

<style src="./showcase/studio.css"></style>

<style>
progress { margin: 16px 0; }
.summary { margin-top: 14px; }
.report { white-space: pre-wrap; }
</style>
