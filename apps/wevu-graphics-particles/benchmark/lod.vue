<script setup lang="ts">
import type { Camera3D } from '@wevu/pixijs/3d'
import { createLitMaterial3D, createRenderer3D } from '@wevu/pixijs/3d'
import initAnimation from '@wevu/pixijs/animation.wasm?init'
import { boneTexture, createCrowdLod, loadGltfCrowd, wasmAnimation } from '@wevu/pixijs/gltf'
import { onHide, onLoad, onReady, onUnload, ref } from 'wevu'
import { robotModel } from './robotModel'
import { frameDrivers } from './scheduling'

definePageJson({ navigationBarTitleText: 'P8-8 · 角色远近景' })
type Mode = 'full' | 'lod' | 'pan'
const title = ref('准备角色')
const result = ref('')
const done = ref(false)
const amount = ref(256)
const mode = ref<Mode>('lod')
const useTexture = ref(true)
const accelerated = ref(true)
let canvas: WechatMiniprogram.Canvas | undefined
let release: (() => void) | undefined
let generation = 0
let unloaded = false
let endurance = false
let warnings = 0
function warning() {
  warnings++
}
onLoad((query) => {
  accelerated.value = query?.backend !== 'ts'
  useTexture.value = query?.palette !== 'uniform'
  endurance = query?.mode === 'endurance' || query?.duration === '300'
  const size = Number(query?.count)
  amount.value = query?.mode === 'endurance' ? 512 : [512, 1024, 2048].includes(size) ? size : 256
  mode.value = query?.mode === 'full' || query?.mode === 'pan' ? query.mode : 'lod'
})
function stop() {
  generation++
  release?.()
  release = undefined
}
function fail(error: unknown) {
  stop()
  title.value = String(error)
  done.value = true
}
async function run(count: number, path: Mode, texture = useTexture.value, long = false, wasm = accelerated.value) {
  if (unloaded || !canvas) {
    return
  }
  stop()
  const token = generation
  accelerated.value = wasm
  endurance = long
  useTexture.value = texture
  amount.value = count
  mode.value = path
  done.value = false
  result.value = ''
  title.value = `${count} 人 · 正在建场`
  try {
    const renderer = createRenderer3D(canvas)
    release = renderer.dispose
    renderer.resize(480, 480)
    const { source, resolveBuffer } = robotModel()
    const light = createLitMaterial3D({ ambient: [0.56, 0.55, 0.68], directional: { direction: [1, -1, -1], color: [0.7, 0.7, 0.6] } })
    const crowd = await loadGltfCrowd(renderer, source, count, {
      resolveBuffer,
      material: () => light,
      boneTexture: texture ? boneTexture : undefined,
      animation: wasm ? wasmAnimation(initAnimation) : undefined,
    })
    if (generation !== token) {
      crowd.dispose()
      return
    }
    let cancel: (() => void) | undefined
    let monitoring = false
    let awake = false
    function finish() {
      cancel?.()
      cancel = undefined
      if (monitoring) {
        wx.offMemoryWarning(warning)
        monitoring = false
      }
      if (awake) {
        wx.setKeepScreenOn({ keepScreenOn: false })
        awake = false
      }
    }
    release = () => {
      finish()
      crowd.dispose()
      renderer.dispose()
    }
    warnings = 0
    if (long && wx.canIUse('onMemoryWarning') && typeof wx.offMemoryWarning === 'function') {
      wx.onMemoryWarning(warning)
      monitoring = true
    }
    if (long && wx.canIUse('setKeepScreenOn')) {
      wx.setKeepScreenOn({ keepScreenOn: true })
      awake = true
    }
    const columns = Math.ceil(Math.sqrt(count))
    const rows = Math.ceil(count / columns)
    for (let i = 0; i < count; i++) {
      const actor = crowd.actors[i]!
      const row = Math.floor(i / columns)
      const distance = 5 + 6 * row / (rows - 1)
      const spacing = 1.1 * distance / columns
      const width = Math.min(columns, count - row * columns)
      actor.position[0] = (i % columns - (width - 1) / 2) * spacing
      actor.position[1] = ((rows - 1) / 2 - row - 0.04) * spacing
      actor.position[2] = 5 - distance
      actor.scale.fill(spacing / 4.8)
      actor.play(i % 2, { speed: 0.75 + i % 11 * 0.05 })
      actor.seek((i * 0.37) % 2)
    }
    const eye: [number, number, number] = [0, 0, 5]
    const target: [number, number, number] = [0, 0, 0]
    const camera: Camera3D = { position: eye, target }
    const lod = createCrowdLod(crowd, { radius: 2.8, medium: 7.5, far: 9.5, hysteresis: 0.25 })
    const driver = frameDrivers(canvas, Date.now)[0]!
    const gl = canvas.getContext('webgl')!
    title.value = `${count} 人 · ${{ full: '全频', lod: '全景 LOD', pan: '游走 LOD' }[path]} · ${crowd.animationBackend}/${crowd.paletteBackend}`
    const label = title.value
    const times = new Uint32Array(long ? 60001 : 60)
    let minute = 0
    let total = 0
    let elapsed = 0
    let slow = 0
    if (long) {
      title.value = `${label} · 耐久 0/5`
    }
    let frame = -16
    let start = 0
    let previous = 0
    let cull = 0
    let animation = 0
    let submit = 0
    let visible = 0
    let evaluated = 0
    let draws = 0
    let entered = 0
    let min = count
    let max = 0
    cancel = driver.start(() => {
      try {
        const now = Date.now()
        if (frame > 0) {
          const interval = now - previous
          if (interval <= 0 || frame > times.length) {
            throw new Error('采样时钟或帧数异常')
          }
          times[frame - 1] = interval
          if (interval > 1000 / 30) {
            slow++
          }
        }
        if (frame === 0) {
          start = now
        }
        if (long ? frame > 0 && now - start >= 60000 : frame === times.length) {
          const error = gl.getError()
          if (error || gl.isContextLost?.() || now <= start || !draws || !evaluated || (path === 'pan' ? !entered || min === count : min !== count)) {
            throw new Error(`无效可见数 ${min}–${max}，WebGL ${error}`)
          }
          const samples = times.subarray(0, frame).sort()
          const mean = (n: number) => (n / frame).toFixed(2)
          const fps = (frame * 1000 / (now - start)).toFixed(1)
          const percentile = (p: number) => samples[Math.ceil(frame * p) - 1]
          if (!long) {
            result.value = `${fps} FPS · P95/P99 ${percentile(0.95)}/${percentile(0.99)} ms
可见 ${mean(visible)} (${min}–${max}) · 求值 ${mean(evaluated)} · 绘制 ${mean(draws)} 次/帧
剔除 ${mean(cull)} · 动画与打包 ${mean(animation)} · 提交 ${mean(submit)} ms/帧 · 入镜 ${entered} 次
每批 ${crowd.batchSize} · ${crowd.animationStats ? `WASM ${crowd.animationStats.calls - 1} 次` : crowd.animationFallback ?? 'TS'}`
          }
          else {
            minute++
            elapsed += now - start
            total += frame
            title.value = `${label} · 耐久 ${minute}/5`
            const line = [minute, fps, percentile(0.5), percentile(0.95), percentile(0.99), `${mean(slow * 100)}%`, `${min}–${max}`, mean(evaluated), mean(draws), mean(cull), mean(animation), mean(submit), frame, monitoring ? warnings : '不可用'].join(' / ')
            result.value += `${minute === 1 ? '分钟 / FPS / P50 / P95 / P99 / 慢帧 / 可见 / 求值 / 绘制 / 剔除 / 动画打包 / 提交 / 帧数 / 告警' : ''}\n${line}`
            if (minute === 5) {
              result.value += `\n${elapsed} ms · ${total} 帧 · 均值 ${(total * 1000 / elapsed).toFixed(1)} FPS`
            }
          }
          if (!long || minute === 5) {
            finish()
            done.value = true
            return
          }
          start = now
          min = count
          frame = max = cull = animation = submit = visible = evaluated = draws = entered = slow = 0
        }
        previous = now
        if (path === 'pan') {
          eye[0] = target[0] = 4.8 + Math.sin((total + frame) * Math.PI / 30) * 1.7
        }
        if (path !== 'full') {
          lod.classify(camera)
        }
        const classified = Date.now()
        let shown: number
        if (path === 'full') {
          for (const actor of crowd.actors) {
            actor.advance(1 / 60)
          }
          shown = crowd.pack()
          if (crowd.animationStats && crowd.animationStats.evaluated !== count) {
            throw new Error('全频骨骼求值数不足')
          }
        }
        else {
          lod.advance(1 / 60)
          shown = lod.pack()
          if (crowd.animationStats && crowd.animationStats.evaluated !== lod.stats.evaluated) {
            throw new Error('骨骼求值数不匹配')
          }
        }
        const ready = Date.now()
        renderer.render(crowd.meshes, camera)
        if (frame >= 0) {
          submit += Date.now() - ready
          if (crowd.drawCalls !== Math.ceil(shown / crowd.batchSize)) {
            throw new Error('实际绘制批数与可见角色数不符')
          }
          cull += classified - now
          animation += ready - classified
          visible += shown
          min = Math.min(min, shown)
          max = Math.max(max, shown)
          evaluated += path === 'full' ? shown : lod.stats.evaluated
          entered += lod.stats.entered
          draws += crowd.drawCalls
        }
        frame++
      }
      catch (error) {
        fail(error)
      }
    })
  }
  catch (error) {
    if (token === generation) {
      fail(error)
    }
  }
}
onReady(() => {
  wx.createSelectorQuery().select('#lod').fields({ node: true, size: true }).exec(([item]) => {
    if (!item?.node) {
      fail('无法获取画布')
      return
    }
    canvas = item.node
    run(amount.value, mode.value, useTexture.value, endurance)
  })
})
onHide(() => {
  if (!done.value) {
    fail('切到后台，请重测')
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
    <canvas id="lod" class="surface" type="webgl" />
    <view class="caption results">{{ result }}</view>
    <view class="tools">
      <button :disabled="!done" @tap="run(256, mode)">256 人</button>
      <button :disabled="!done" @tap="run(512, mode)">512 人</button>
      <button :disabled="!done" @tap="run(1024, mode)">1024 人</button>
      <button :disabled="!done" @tap="run(2048, mode)">2048 人</button>
    </view>
    <view class="tools">
      <button id="endurance" :disabled="!done" @tap="run(amount, mode, useTexture, true)">耐久 5 分</button>
      <button id="engine" :disabled="!done" @tap="run(amount, mode, useTexture, false, !accelerated)">{{ accelerated ? 'TS' : 'WASM' }}</button>
      <button id="palette" :disabled="!done" @tap="run(amount, mode, !useTexture)">{{ useTexture ? 'Uniform' : '骨骼纹理' }}</button>
    </view>
    <view class="tools">
      <button id="full" :disabled="!done" @tap="run(amount, 'full')">全频</button>
      <button id="wide" class="active" :disabled="!done" @tap="run(amount, 'lod')">全景 LOD</button>
      <button id="pan" :disabled="!done" @tap="run(amount, 'pan')">游走 LOD</button>
    </view>
    <view class="caption">480×480 · 预热 16 帧，短测 60 帧，耐久 5×60 秒。每帧推进 1/60 秒，提交不含 GPU 等待。</view>
  </view>
</template>

<style src="../src/engines/study.css"></style>

<style>
.results { white-space: pre-wrap; }
</style>
