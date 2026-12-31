<script setup lang="ts">
import type { Mesh3D } from '@wevu/pixijs/3d'
import { createLitMaterial3D, createRenderer3D } from '@wevu/pixijs/3d'
import { loadGltfAnimation, loadGltfCrowd } from '@wevu/pixijs/gltf'
import { onHide, onLoad, onReady, onUnload, ref } from 'wevu'
import { robotModel } from './robotModel'
import { frameDrivers } from './scheduling'

definePageJson({ navigationBarTitleText: 'P8-4 · 角色同屏' })
const title = ref('准备角色')
const result = ref('')
const done = ref(false)
let side = 5
type Backend = 'batch' | 'gpu' | 'cpu'
let backend: Backend = 'batch'
let token = 0
let canvas: WechatMiniprogram.Canvas | undefined
let release: (() => void) | undefined
let unloaded = false
onLoad((query) => {
  backend = query?.backend === 'cpu' || query?.backend === 'gpu' ? query.backend : 'batch'
  side = query?.count === '1' ? 1 : query?.count === '9' ? 3 : query?.count === '64' ? 8 : 5
})
function stop() {
  token++
  release?.()
  release = undefined
}
function fail(error: unknown) {
  stop()
  title.value = String(error)
  done.value = true
}
async function run(size: number, mode: Backend) {
  if (!canvas || unloaded) {
    return
  }
  stop()
  done.value = false
  result.value = ''
  side = size
  backend = mode
  const id = token
  const count = side * side
  const started = Date.now()
  try {
    const renderer = createRenderer3D(canvas)
    const singles: Awaited<ReturnType<typeof loadGltfAnimation>>[] = []
    let crowd: Awaited<ReturnType<typeof loadGltfCrowd>> | undefined
    const meshes: Mesh3D[] = []
    let cancel: (() => void) | undefined
    release = () => {
      cancel?.()
      crowd?.dispose()
      for (const actor of singles) {
        actor.dispose()
      }
      renderer.dispose()
    }
    renderer.resize(480, 480)
    const { source, resolveBuffer } = robotModel()
    const material = createLitMaterial3D({ ambient: [0.56, 0.55, 0.68], directional: { direction: [1, -1, -1], color: [0.7, 0.7, 0.6] } })
    const options = { resolveBuffer, material: () => material, skinning: mode === 'cpu' ? 'cpu' as const : 'auto' as const }
    const scale = 1.15 / side
    if (mode === 'batch') {
      crowd = await loadGltfCrowd(renderer, source, count, options)
      if (id !== token) {
        crowd.dispose()
        return
      }
      meshes.push(...crowd.meshes)
    }
    else {
      for (let i = 0; i < count; i++) {
        const actor = await loadGltfAnimation(renderer, source, options)
        if (id !== token) {
          actor.dispose()
          return
        }
        singles.push(actor)
        meshes.push(actor.meshes[0]!)
      }
    }
    const actors = crowd?.actors ?? singles
    for (let i = 0; i < count; i++) {
      const actor = actors[i]!
      const mesh = crowd ? crowd.actors[i]! : meshes[i]!
      mesh.scale.fill(scale)
      mesh.position[0] = (i % side - (side - 1) / 2) * 5.6 / side
      mesh.position[1] = ((side - 1) / 2 - Math.floor(i / side)) * 5.6 / side - 0.2 * scale
      actor.play(i % 2)
      actor.seek((i * 0.37) % 2)
    }
    const driver = frameDrivers(canvas, Date.now)[0]!
    const gpu = crowd ? count : singles.filter(a => a.skinning === 'gpu').length
    const fallback = singles.find(a => a.fallbackReason)?.fallbackReason
    const build = Date.now() - started
    const path = crowd ? `批容量 ${crowd.batchSize}` : `GPU ${gpu} / CPU ${count - gpu}`
    title.value = `${count} 角色 · ${path} · ${driver.name}`
    let frame = -16
    let start = 0
    let previous = 0
    let pose = 0
    let draw = 0
    let mixes = 0
    const times = new Float64Array(60)
    cancel = driver.start(() => {
      try {
        const now = Date.now()
        if (frame > 0) {
          times[frame - 1] = now - previous
        }
        if (frame === 0) {
          start = now
        }
        if (frame === times.length) {
          cancel?.()
          const error = canvas!.getContext('webgl')!.getError()
          if (error || now <= start || !mixes) {
            throw new Error(`无效帧或 WebGL 错误 ${error}`)
          }
          times.sort()
          result.value = `${(60000 / (now - start)).toFixed(1)} FPS · P95 ${times[56]} ms · 建场 ${build} ms
动画 ${(pose / 60).toFixed(2)} · 提交 ${(draw / 60).toFixed(2)} ms/帧
每帧 ${crowd?.drawCalls ?? meshes.length} 次绘制 · 混合 ${mixes} 角色帧${fallback ? ` · 回退 ${fallback}` : ''}`
          done.value = true
          return
        }
        previous = now
        for (let i = 0; i < actors.length; i++) {
          const actor = actors[i]!
          if (frame >= 0 && (frame + i) % 30 === 0) {
            actor.play(1 - actor.current, { fade: 0.3, speed: 0.8 + i % 5 * 0.1 })
          }
          actor.advance(1 / 60)
          if (frame >= 0 && actor.mixing) {
            mixes++
          }
        }
        crowd?.pack()
        const ready = Date.now()
        renderer.render(meshes)
        if (frame >= 0) {
          pose += ready - now
          draw += Date.now() - ready
        }
        frame++
      }
      catch (error) {
        fail(error)
      }
    })
  }
  catch (error) {
    if (id === token) {
      fail(error)
    }
  }
}
onReady(() => {
  wx.createSelectorQuery().select('#crowd').fields({ node: true, size: true }).exec(([item]) => {
    if (!item?.node) {
      fail('无法获取 WebGL 画布')
      return
    }
    canvas = item.node
    run(side, backend)
  })
})
onHide(() => {
  if (!done.value) {
    fail('已中断，请重测')
  }
})
onUnload(() => {
  unloaded = true
  stop()
})
</script>

<template>
  <view class="study">
    <view class="heading">{{ title }}</view>
    <canvas id="crowd" class="surface" type="webgl" />
    <view class="caption">{{ result }}</view>
    <view class="tools">
      <button :disabled="!done" @tap="run(3, backend)">9 人</button>
      <button :disabled="!done" @tap="run(5, backend)">25 人</button>
      <button :disabled="!done" @tap="run(8, backend)">64 人</button>
    </view>
    <view class="tools">
      <button id="batch" :disabled="!done" class="active" @tap="run(side, 'batch')">实例批绘</button>
      <button id="gpu" :disabled="!done" @tap="run(side, 'gpu')">逐个 GPU</button>
      <button id="cpu" :disabled="!done" @tap="run(side, 'cpu')">CPU</button>
    </view>
    <view class="caption">480×480 · 预热 16 帧，采样 60 帧。每帧推进 1/60 秒，提交耗时不含 GPU 等待。</view>
  </view>
</template>

<style src="../src/engines/study.css"></style>
