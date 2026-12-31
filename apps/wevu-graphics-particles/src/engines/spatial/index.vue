<script setup lang="ts">
import { useGraphicsPageLite } from '@wevu/pixijs'
import { createRenderer3D } from '@wevu/pixijs/3d'
import { ref } from 'wevu'
import { useMotion } from '../motion'
import { createStudies, scenes } from './scenes'

definePageJson({ navigationStyle: 'default', navigationBarTitleText: '灯光与动画' })
const page = useGraphicsPageLite({ maxPixelRatio: 1.5 })
const { attach, fps, paused, toggle } = useMotion()
const tabs = scenes.map(({ name, caption }) => ({ name, caption }))
const active = ref(0)
const error = ref('')
let change: ((index: number) => void) | undefined
function select(index: number) {
  if (index !== active.value) {
    change?.(index)
  }
}

page.mount('#stage', (canvas) => {
  const renderer = createRenderer3D(canvas)
  try {
    return { ...createStudies(renderer, active.value), resize: renderer.resize, dispose: renderer.dispose }
  }
  catch (reason) {
    renderer.dispose()
    throw reason
  }
}, (studies, assets) => {
  change = (index) => {
    studies.select(index)
    active.value = index
    assets.invalidate()
  }
  attach(assets, studies.tick)
  return {
    dispose() {
      change = undefined
    },
  }
}, (reason) => {
  error.value = String(reason)
})
</script>

<template>
  <view class="study">
    <view class="stats"><text>WEVU / WEBGL 1</text><text id="fps">{{ paused ? '已暂停' : `${fps} FPS` }}</text></view>
    <canvas id="stage" type="webgl" class="surface" />
    <text v-if="error" id="error" class="caption">需要 WebGL。{{ error }}</text>
    <view v-else>
      <view class="tools">
        <button v-for="(item, index) in tabs" :id="`scene-${index}`" :key="item.name" :class="{ active: active === index }" @tap="select(index)">{{ item.name }}</button>
      </view>
      <text id="caption" class="caption">{{ tabs[active].caption }}</text>
      <view class="tools"><button id="pause" @tap="toggle">{{ paused ? '继续' : '暂停' }}</button></view>
    </view>
  </view>
</template>

<style src="../study.css"></style>
