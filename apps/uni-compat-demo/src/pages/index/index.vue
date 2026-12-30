<script setup lang="ts">
import { onLoad, onPageScroll, onShow } from '@dcloudio/uni-app'
import { useNetwork, usePageScroll, useStorageSync, useVisible } from '@uni-helper/uni-use'
import { uni } from '@weapp-vite/compat/uni'

definePageJson({
  navigationBarTitleText: 'Uni Compat + WotUI + uni-use',
})

const count = useStorageSync('uni-compat-demo:count', 0)
const visible = useVisible()
const { isOnline, type: networkType } = useNetwork()
const { scrollTop } = usePageScroll({ onPageScroll })

onLoad(() => {
  // uni-app 页面生命周期通过 @dcloudio/uni-app -> @weapp-vite/compat/uni 转发至 wevu
})

onShow(() => {
  // 页面显示
})

function handleIncrement() {
  count.value = Number(count.value ?? 0) + 1
  void uni.showToast?.({
    title: `计数 ${count.value}`,
    icon: 'none',
  })
}
</script>

<template>
  <view class="page">
    <view class="section">
      <text class="title">
        weapp-vite Uni Compat Probe
      </text>
      <text class="meta">
        visible={{ visible }} | online={{ isOnline }} | net={{ networkType }} | scroll={{ scrollTop }}
      </text>
      <view class="tag-row">
        <wd-tag type="primary">
          wot-design-uni
        </wd-tag>
        <wd-tag type="success">
          @uni-helper/uni-use
        </wd-tag>
      </view>
    </view>

    <wd-divider>Wot Design Uni</wd-divider>

    <view class="section">
      <wd-button type="primary" block @click="handleIncrement">
        计数 +1（当前：{{ count }}）
      </wd-button>
    </view>
  </view>
</template>

<style>
.page {
  box-sizing: border-box;
  min-height: 100vh;
  padding: 24rpx;
}

.section {
  padding: 24rpx;
  margin-bottom: 24rpx;
  background-color: #fff;
  border-radius: 16rpx;
}

.title {
  display: block;
  margin-bottom: 12rpx;
  font-size: 34rpx;
  font-weight: 600;
}

.meta {
  display: block;
  margin-bottom: 16rpx;
  font-size: 24rpx;
  color: #6b7280;
}

.tag-row {
  display: flex;
  gap: 12rpx;
}
</style>
