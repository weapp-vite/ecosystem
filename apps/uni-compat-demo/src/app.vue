<script setup lang="ts">
import { onLaunch } from '@dcloudio/uni-app'
import { installUniGlobal } from '@weapp-vite/compat/uni'

installUniGlobal()

defineAppJson({
  pages: [
    'pages/index/index',
  ],
  window: {
    navigationBarTitleText: 'Uni Compat Demo',
  },
})

onLaunch(() => {
  // 应用启动时已挂载全局 uni 兼容对象
})
</script>

<style>
page {
  font-size: 28rpx;
  color: #1f2937;
  background-color: #f7f8fa;
}
</style>
