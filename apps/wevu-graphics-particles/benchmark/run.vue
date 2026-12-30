<script setup lang="ts">
import type { BatchSprite2D, ParticleBatch2D, SpriteBatch2D } from '@wevu/pixijs/2d'
import type { Driver, Sample, Trial } from './scheduling'
import { useGraphicsPageLite } from '@wevu/pixijs'
import { createInstancedSpriteBatch2D, createParticleBatch2D, createSpriteBatch2D, sliceSpriteSheet } from '@wevu/pixijs/2d'
import { onHide, onLoad, onReady, onShow, onUnload, ref } from 'wevu'
import { starSheet } from '../src/engines/physics/starSheet'
import { frameDrivers, measure, pathLabel, planTrials } from './scheduling'

definePageJson({ navigationBarTitleText: '星轨 · 粒子性能对照' })
const page = useGraphicsPageLite()
const pageDriver: Driver = { name: '页面', start: tick => page.onFrame(tick) }
const info = wx.getDeviceInfo()
const devtools = info.platform === 'devtools'
const monotonic = typeof globalThis !== 'undefined' && typeof globalThis.performance?.now === 'function'
const now = monotonic ? globalThis.performance.now.bind(globalThis.performance) : Date.now
const warmup = devtools ? 200 : 2000
const duration = devtools ? 800 : 6000
const device = devtools ? '开发者工具 · 流程检查' : `${info.platform} · ${info.model} · ${info.system}`
const title = ref('正在准备画布')
const details = ref('')
const progress = ref('')
const done = ref(false)
const rows = ref<string[]>([])
const header = '数量 策略 路径 后端 / FPS / P50 / P95 / P99 / 慢帧% / 轨道 / 属性 / 打包 / 提交 / 总工作 / 剩余 / 帧数'
const version = ref('P3-2')
onLoad((query) => {
  if (query?.mode === 'scheduling') {
    version.value = 'P3-0'
  }
  else if (query?.mode === 'instancing') {
    version.value = 'P3-1'
  }
})
let cancel: (() => void) | undefined
let batch: SpriteBatch2D | ParticleBatch2D | undefined
let hidden = false
let disposed = false
let index = 0
let trials: Trial[] = []
let workload: { draw: (time: number, sample: Sample) => void, populate: (trial: Trial) => SpriteBatch2D | ParticleBatch2D } | undefined

function stop() {
  cancel?.()
  cancel = undefined
  batch?.dispose()
  batch = undefined
  workload = undefined
  if (!disposed) {
    done.value = true
  }
}

function finish() {
  stop()
  title.value = index === trials.length ? '压测完成' : '已停止'
  progress.value = `${rows.value.length} 条记录`
}

function fail(reason: unknown) {
  stop()
  title.value = String(reason)
}

function copy() {
  wx.setClipboardData({ data: [device, details.value, header, ...rows.value].join('\n') })
}

function run() {
  if (hidden || disposed || done.value || cancel || !workload) {
    return
  }
  const trial = trials[index]
  if (!trial) {
    finish()
    return
  }
  const { amount, driver } = trial
  const renderer = workload.populate(trial)
  const backend = renderer.backend
  const path = `${pathLabel(trial.path, backend)} ${backend}`
  title.value = `${amount} 精灵 · ${driver.name} · ${path}`
  progress.value = `${index + 1} / ${trials.length}`
  const sample = measure(now, workload.draw, warmup, duration)
  let unsubscribe: (() => void) | undefined
  let active = true
  function next(result: string) {
    if (!active) {
      return
    }
    cancel?.()
    cancel = undefined
    rows.value = [...rows.value, `${amount} ${driver.name} ${path} / ${result}`]
    index++
    // 等当前调度器退出回调后，再开始下一组；采样期间不刷新页面数据。
    void Promise.resolve().then(run).catch(fail)
  }
  function unsupported(reason: string) {
    if (!active) {
      return
    }
    // 有些宿主暴露 RAF 方法但无法调度；整轮重测，避免混用两种时钟。
    if (version.value === 'P3-2' && driver.name === '画布尾') {
      cancel?.()
      cancel = undefined
      rows.value = []
      index = 0
      trials = planTrials(version.value, [pageDriver])
      details.value += ` · 画布尾${reason}，改用页面`
      void Promise.resolve().then(run).catch(fail)
      return
    }
    next(reason)
  }
  const timeout = setTimeout(unsupported, warmup + duration + 4000, '超时')
  cancel = () => {
    active = false
    clearTimeout(timeout)
    unsubscribe?.()
  }
  try {
    unsubscribe = driver.start(() => {
      if (!active) {
        return
      }
      try {
        if (renderer.backend !== backend) {
          next('上下文变化，样本作废')
          return
        }
        const result = sample()
        if (result) {
          next(result)
        }
      }
      catch (reason) {
        fail(reason)
      }
    })
  }
  catch (reason) {
    unsupported(`不支持: ${String(reason)}`)
  }
}

function setup(node: WechatMiniprogram.Canvas) {
  const drivers = frameDrivers(node, now, pageDriver)
  const methods = drivers.map(driver => driver.name)
  const baseline = methods.includes('全局尾') ? '全局尾' : '定时尾'
  const globalRaf = `${typeof requestAnimationFrame}/${typeof cancelAnimationFrame}`
  const canvasRaf = `${typeof node.requestAnimationFrame}/${typeof node.cancelAnimationFrame}`
  details.value = `${version.value} · 480×480 · ${monotonic ? 'performance' : 'Date'} · P2=${baseline} · RAF 全局 ${globalRaf} 画布 ${canvasRaf} · 每组 ${warmup}+${duration} ms`
  trials = planTrials(version.value, drivers)
  const sheet = starSheet()
  const frames = sliceSpriteSheet(sheet, 4)
  const stars: BatchSprite2D[] = []
  const xy = new Float32Array(16384 * 2)
  let pack = 0
  let submit = 0
  const options = {
    capacity: 16384,
    onTiming(a: number, b: number) {
      pack = a
      submit = b
    },
  }
  function populate({ amount, path }: Trial) {
    batch?.dispose()
    batch = undefined
    stars.length = 0
    const create = path === 'indexed' ? createSpriteBatch2D : path === 'instanced' ? createInstancedSpriteBatch2D : createParticleBatch2D
    options.capacity = amount
    batch = create(node, sheet, options)
    batch.resize(320, 320, 1.5)
    if (node.width !== 480 || node.height !== 480) {
      throw new Error('画布像素尺寸不符')
    }
    if ('setOrbit' in batch) {
      for (let i = 0; i < amount; i++) {
        const size = 6 + i % 10
        batch.setFrame(i, frames[i % 4]!.frame, { width: size, height: size, anchorX: 0.5, anchorY: 0.5 })
        batch.alpha[i] = 0.45 + (i % 12) / 22
        if (path === 'orbit') {
          const orbit = (i * 97 % 251) / 251
          batch.x[i] = batch.y[i] = 160
          batch.rotation[i] = (i * 2.4 + Math.PI) % (2 * Math.PI) - Math.PI
          batch.setOrbit(i, 320 * (0.08 + 0.37 * orbit), 0.24 + orbit * 0.34)
        }
      }
      batch.count = amount
      batch.commit()
      return batch
    }
    for (let i = 0; i < amount; i++) {
      const star = batch.add(frames[i % 4]!.frame)
      star.width = star.height = 6 + i % 10
      star.alpha = 0.45 + (i % 12) / 22
      star.anchorX = star.anchorY = 0.5
      stars.push(star)
    }
    return batch
  }
  function updateSprites(time: number, sample: Sample) {
    const start = now()
    for (let i = 0; i < stars.length; i++) {
      const orbit = (i * 97 % 251) / 251
      const angle = i * 2.4 + time * (0.24 + orbit * 0.34)
      const radius = 320 * (0.08 + 0.37 * orbit)
      xy[2 * i] = 160 + Math.cos(angle) * radius
      xy[2 * i + 1] = 160 + Math.sin(angle) * radius
    }
    const applied = now()
    for (let i = 0; i < stars.length; i++) {
      const star = stars[i]!
      star.x = xy[2 * i]!
      star.y = xy[2 * i + 1]!
      star.rotation = i * 2.4 + time * (0.24 + (i * 97 % 251) / 251 * 0.34)
    }
    sample.orbit = applied - start
    sample.apply = now() - applied
  }
  function draw(time: number, sample: Sample) {
    const renderer = batch!
    if ('setOrbit' in renderer) {
      const start = now()
      if (trials[index]!.path === 'orbit') {
        renderer.time = time
        sample.orbit = 0
        sample.apply = now() - start
      }
      else {
        const { x, y, rotation, count } = renderer
        for (let i = 0; i < count; i++) {
          const orbit = (i * 97 % 251) / 251
          const angle = i * 2.4 + time * (0.24 + orbit * 0.34)
          const radius = 320 * (0.08 + 0.37 * orbit)
          x[i] = 160 + Math.cos(angle) * radius
          y[i] = 160 + Math.sin(angle) * radius
          rotation[i] = angle - Math.round(angle / (2 * Math.PI)) * (2 * Math.PI)
        }
        const applied = now()
        renderer.commit()
        sample.orbit = applied - start
        sample.apply = now() - applied
      }
    }
    else {
      updateSprites(time, sample)
    }
    pack = -1
    renderer.render()
    if (pack < 0) {
      throw new Error('WebGL 上下文不可用，计量中止')
    }
    sample.pack = pack
    sample.submit = submit
  }
  workload = { draw, populate }
  run()
}

onReady(() => {
  wx.createSelectorQuery().select('#stage').fields({ node: true, size: true }).exec(([result]) => {
    if (!disposed && !done.value) {
      try {
        setup(result.node)
      }
      catch (reason) {
        fail(reason)
      }
    }
  })
})
onHide(() => {
  hidden = true
  cancel?.()
  cancel = undefined
  batch?.dispose()
  batch = undefined
})
onShow(() => {
  hidden = false
  void Promise.resolve().then(run).catch(fail)
})
onUnload(() => {
  disposed = true
  stop()
})
</script>

<template>
  <view class="study">
    <view class="stats"><text>WEVU / {{ version }}</text><text id="progress">{{ progress }}</text></view>
    <text id="title" class="heading">{{ title }}</text>
    <canvas v-if="!done" id="stage" type="webgl" class="surface" />
    <text class="caption">{{ device }}</text>
    <text class="note">{{ details }}</text>
    <view class="tools">
      <button id="copy" :disabled="!rows.length" class="active" @tap="copy">复制结果</button>
      <button v-if="!done" @tap="finish">提前停止</button>
    </view>
    <text v-if="!done" class="caption">请保持前台，每组约 8 秒。切到后台会重测当前组。</text>
    <text class="note">{{ header }}</text>
    <text v-for="row in rows" :key="row" class="result">{{ row }}</text>
  </view>
</template>

<style src="../src/engines/study.css"></style>

<style>
.heading { display: block; margin: 24rpx 0; font-size: 36rpx; font-weight: bold; }
.note, .result { display: block; font-size: 24rpx; line-height: 1.6; margin: 20rpx 0; }
.result { border-top: 1px solid #d9d0e6; padding-top: 12rpx; font-family: monospace; }
</style>
