<script setup lang="ts">
import { useGraphicsPageLite } from '@wevu/pixijs'
import { createParticleBatch2D, sliceSpriteSheet } from '@wevu/pixijs/2d'
import { ref } from 'wevu'
import { useMotion } from '../motion'
import { starSheet } from './starSheet'

definePageJson({ navigationStyle: 'default', navigationBarTitleText: '图集星轨' })
const page = useGraphicsPageLite({ maxPixelRatio: 1.5, frameClock: 'canvas' })
const { attach, paused, fps, toggle } = useMotion()
const counts = [32, 200, 500, 1000]
const amount = ref(200)
const error = ref('')
const backend = ref('')
let populate: ((n: number) => void) | undefined

function select(n: number) {
  populate?.(n)
}

page.mount('#stage', (canvas) => {
  const sheet = starSheet()
  const frames = sliceSpriteSheet(sheet, 4)
  const batch = createParticleBatch2D(canvas, sheet, { capacity: 1000, onRestored: page.invalidate })
  return {
    batch,
    frames,
    render() {
      batch.render()
      if (backend.value !== batch.backend) {
        backend.value = batch.backend
      }
    },
    resize: batch.resize,
    dispose: batch.dispose,
  }
}, ({ batch, frames }, clock) => {
  for (let i = 0; i < batch.capacity; i++) {
    const size = 6 + i % 10
    batch.setFrame(i, frames[i % 4]!.frame, { width: size, height: size, anchorX: 0.5, anchorY: 0.5 })
    batch.alpha[i] = 0.45 + (i % 12) / 22
    batch.rotation[i] = (i * 2.4 + Math.PI) % (2 * Math.PI) - Math.PI
  }
  populate = (n) => {
    batch.count = amount.value = n
    clock.invalidate()
  }
  batch.count = amount.value
  attach(clock, (delta) => {
    batch.time += delta
  })
  return {
    layout({ width, height }) {
      const span = Math.min(width, height)
      batch.x.fill(width / 2)
      batch.y.fill(height / 2)
      for (let i = 0; i < batch.capacity; i++) {
        const orbit = (i * 97 % 251) / 251
        batch.setOrbit(i, span * (0.08 + 0.37 * orbit), 0.24 + orbit * 0.34)
      }
      batch.commit()
    },
    dispose() {
      populate = undefined
    },
  }
}, (reason) => {
  error.value = String(reason)
})
</script>

<template>
  <view class="study">
    <view class="stats"><text>{{ backend }} / {{ amount }} SPRITES</text><text id="fps">{{ paused ? '已暂停' : `${fps} FPS` }}</text></view>
    <canvas id="stage" type="webgl" class="surface" />
    <text v-if="error" id="error" class="caption">{{ error }}</text>
    <view v-else>
      <view class="tools">
        <button v-for="n in counts" :id="`count-${n}`" :key="n" :class="{ active: amount === n }" @tap="select(n)">{{ n }}</button>
      </view>
      <text class="caption">四种星形共用一张图集。切换精灵数量，观察叠放效果与帧率。</text>
      <view class="tools"><button id="pause" @tap="toggle">{{ paused ? '继续' : '暂停' }}</button></view>
    </view>
  </view>
</template>

<style src="../study.css"></style>
