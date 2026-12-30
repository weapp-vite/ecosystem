<script setup lang="ts">
import { onReady, ref } from 'wevu'

const status = ref('正在打开物理独立分包…')
onReady(() => {
  wx.redirectTo({
    url: '/kernel/run',
    fail(error) { status.value = error.errMsg },
  })
})
</script>

<template>
  <view class="study">
    <text class="caption">{{ status }}</text>
    <navigator url="/kernel/run" class="caption">进入 P4-17 耐久测试</navigator>
  </view>
</template>

<style src="../src/engines/study.css"></style>
