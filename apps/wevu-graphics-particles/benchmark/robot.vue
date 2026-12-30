<script setup lang="ts">
import { createLitMaterial3D, createRenderer3D } from '@wevu/pixijs/3d'
import { loadGltfAnimation } from '@wevu/pixijs/gltf'
import { onHide, onReady, onShow, onUnload, ref } from 'wevu'
import { robotModel } from './robotModel'
import { frameDrivers } from './scheduling'

definePageJson({ navigationBarTitleText: 'P8-2 · 巡航机器人' })
const status = ref('加载中')
const paused = ref(false)
let stop: (() => void) | undefined
let start: (() => void) | undefined
let release: (() => void) | undefined
let control: ((action: string) => void) | undefined
let backend = ''
let hidden = false
let unloaded = false
function suspend() {
  stop?.()
  stop = undefined
}
function play(name: string) {
  if (control) {
    control(name)
    status.value = `4 关节 · ${name} · ${backend}`
    paused.value = false
    start?.()
  }
}
function toggle() {
  if (!control) {
    return
  }
  paused.value = !paused.value
  if (paused.value) {
    control('pause')
    suspend()
  }
  else {
    control('resume')
    start?.()
  }
}
function fail(error: unknown) {
  suspend()
  release?.()
  release = start = control = undefined
  status.value = String(error)
}
async function mount(canvas: WechatMiniprogram.Canvas) {
  const renderer = createRenderer3D(canvas)
  release = renderer.dispose
  renderer.resize(480, 480)
  const { source, resolveBuffer } = robotModel()
  const scene = await loadGltfAnimation(renderer, source, {
    resolveBuffer,
    skinning: 'auto',
    material: () => createLitMaterial3D({ ambient: [0.56, 0.55, 0.68], directional: { direction: [1, -1, -1], color: [0.7, 0.7, 0.6] } }),
  })
  if (unloaded) {
    scene.dispose()
    return
  }
  backend = scene.skinning.toUpperCase()
  control = (action) => {
    if (action === 'pause') {
      scene.pause()
    }
    else if (action === 'resume') {
      scene.resume()
    }
    else {
      scene.play(action, { fade: scene.current < 0 ? 0 : 0.4 })
    }
  }
  release = () => {
    scene.dispose()
    renderer.dispose()
  }
  const camera = { position: [1.5, 0.8, 5.2] as const }
  const driver = frameDrivers(canvas, Date.now)[0]!
  start = () => {
    if (!hidden && !paused.value && !stop) {
      let last = Date.now()
      stop = driver.start(() => {
        try {
          const now = Date.now()
          scene.advance(Math.max(0, Math.min(0.05, (now - last) / 1000)))
          last = now
          renderer.render(scene.meshes, camera)
        }
        catch (error) {
          fail(error)
        }
      })
    }
  }
  play('挥手')
}
onReady(() => {
  wx.createSelectorQuery().select('#robot').fields({ node: true, size: true }).exec(([item]) => {
    if (!unloaded) {
      mount(item?.node).catch(fail)
    }
  })
})
onShow(() => {
  hidden = false
  start?.()
})
onHide(() => {
  hidden = true
  suspend()
})
onUnload(() => {
  unloaded = true
  suspend()
  release?.()
  release = start = control = undefined
})
</script>

<template>
  <view class="study">
    <view class="heading">巡航机器人</view>
    <canvas id="robot" class="surface" type="webgl" />
    <view class="caption">{{ status }}</view>
    <view class="tools">
      <button id="wave" @tap="play('挥手')">挥手</button>
      <button id="fly" @tap="play('巡航')">巡航</button>
      <button id="pause" class="active" @tap="toggle">{{ paused ? '继续' : '暂停' }}</button>
    </view>
  </view>
</template>

<style src="../src/engines/study.css"></style>
