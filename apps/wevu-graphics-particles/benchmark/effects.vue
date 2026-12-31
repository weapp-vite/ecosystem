<script setup lang="ts">
import type { Filter2D, FilterOptions2D, FilterScale2D, SpritePipeline2D } from '@wevu/pixijs/effects'
import { createAdaptiveFilterQuality2D, createEffectRegion2D, createSpritePipeline2D } from '@wevu/pixijs/effects'
import { onHide, onLoad, onReady, onShow, onUnload, ref } from 'wevu'
import { orbitalArt } from './effectsArt'
import { runEffectMotion } from './effectsMotion'
import { frameDrivers } from './scheduling'

definePageJson({ navigationBarTitleText: '行星暗房', navigationBarTextStyle: 'black' })
const names = ['原图', '遮罩', '模糊', '辉光', '描边', '调色', '组合']
const fromStudio = ref(false)
const selected = ref(6)
const single = ref(false)
const status = ref('准备纹理')
const backend = ref('WebGL 1')
const running = ref(false)
const report = ref('')
const quality = ref('全分辨率')
const region = ref(false)
const patch = ref(false)

function prepare(p: SpritePipeline2D, art: ReturnType<typeof orbitalArt>) {
  p.resize(384, 288)
  const pages = art.pages.map(image => p.createTexture(image))
  const mask = p.createTexture(art.mask)
  const sky = p.sprite(p.createTexture(art.background))
  sky.width = 384
  sky.height = 288
  const base = p.createRenderTexture(384, 288)
  const result = p.createRenderTexture(384, 288)
  const layer = [sky, p.sprite(result)]
  const planet = p.sprite(pages[0]!)
  planet.x = 192
  planet.y = 144
  planet.anchorX = planet.anchorY = 0.5
  planet.rotation = -0.36
  const stars = [planet]
  for (let i = 0; i < 54; i++) {
    const point = p.sprite(pages[1 + i % 3]!)
    const angle = i * 2.4
    const radius = 99 + (i * 17 % 44)
    point.x = 192 + 1.32 * radius * Math.cos(angle)
    point.y = 144 + radius * 0.92 * Math.sin(angle)
    point.anchorX = point.anchorY = 0.5
    point.width = point.height = i % 6 === 0 ? 25 : 6 + (i * 5 % 11)
    point.alpha = i % 4 === 0 ? 0.65 : 1
    stars.push(point)
  }
  const cut: Filter2D = { type: 'mask', texture: mask }
  const glow: Filter2D = { type: 'glow', radius: 10, color: [0.29, 0.93, 1, 1] }
  const rim: Filter2D = { type: 'outline', radius: 2, color: [0.95, 0.9, 1, 1] }
  const shift: Filter2D = { type: 'colorMatrix', matrix: [0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0] }
  const effects: Filter2D[][] = [[], [cut], [{ type: 'blur', radius: 9 }], [glow], [rim], [shift], [cut, rim, glow]]
  // 贴图中星球半径 80，环的半轴 129/32.25；覆盖旋转区间 −0.68 至 −0.04 的新旧位置。
  const dirty = createEffectRegion2D({ x: 60, y: 54, width: 264, height: 180 })
  const area = createEffectRegion2D({ x: 76, y: 56, width: 232, height: 176 })
  const full: FilterOptions2D = {}
  const local: FilterOptions2D = { area }
  const partial: FilterOptions2D = { dirty }
  const both: FilterOptions2D = { area, dirty }
  const adaptive = createAdaptiveFilterQuality2D()
  let previous = 0
  let lastScale: FilterScale2D = 1
  let calls = p.render(stars, base)
  let work = 0
  let samples = 0
  let switches = 0
  let passes = 0
  function publishStats() {
    backend.value = p.offscreenBackend === 'framebuffer' ? 'WebGL · FBO' : '读回兼容'
    status.value = `图层 ${stars.length} 个精灵 · ${pages.length} 张图 · ${calls} 次绘制 · 滤镜链 ${passes} 遍`
  }
  return {
    render(index: number, phase?: number, frameMs?: number) {
      const dynamic = phase !== undefined
      if (!dynamic || frameMs === undefined) {
        adaptive.reset()
        work = samples = switches = 0
      }
      const scale = quality.value === '自动' ? adaptive.sample(frameMs ?? 0) : quality.value === '1/4' ? 0.25 : quality.value === '1/2' ? 0.5 : 1
      const incremental = dynamic && patch.value
      if (dynamic || previous !== 0) {
        previous = phase ?? 0
        planet.rotation = -0.36 + 0.32 * previous
        // 光晕半径变化会影响远处所有星点；增量模式仅改变行星姿态。
        glow.radius = incremental ? 10 : 10 + 5 * previous
        calls = p.render(stars, base, incremental ? dirty : undefined)
      }
      const options = region.value ? (incremental ? both : local) : (incremental ? partial : full)
      options.scale = scale
      passes = p.apply(base, effects[index]!, result, options)
      p.render(layer)
      if (dynamic) {
        work += p.filterPixels
        samples++
        switches += Number(lastScale !== scale)
      }
      else {
        publishStats()
      }
      lastScale = scale
    },
    summary() {
      publishStats()
      return `末档 1/${1 / lastScale} · 切档 ${switches} 次 · 平均 ${Math.round(work / samples)} 像素/帧（含预热）`
    },
  }
}

// setup 顶层的普通对象会进入页面快照。像素、WebGL 资源和时钟都只属于当前页面实例。
function setupEffects() {
  let canvas: WechatMiniprogram.Canvas | undefined
  let art: ReturnType<typeof orbitalArt> | undefined
  let pipeline: SpritePipeline2D | undefined
  let draw: ReturnType<typeof prepare> | undefined
  let cancel: (() => void) | undefined
  let visible = true
  let unloaded = false
  let auto = false

  function stop() {
    cancel?.()
    cancel = undefined
    running.value = false
  }
  function release() {
    stop()
    draw = undefined
    pipeline?.dispose()
    pipeline = undefined
  }
  function fail(error: unknown) {
    release()
    report.value = ''
    status.value = `绘制失败：${String(error)}`
  }
  function redraw() {
    if (!visible || !canvas || unloaded) {
      return
    }
    try {
      if (!draw) {
        pipeline = createSpritePipeline2D(canvas, {
          maxTextures: single.value ? 1 : 4,
          allowReadback: true,
          onRestored() {
            release()
            report.value = '画布已恢复，请重新采样'
            redraw()
          },
        })
        art ??= orbitalArt()
        draw = prepare(pipeline, art)
      }
      draw.render(selected.value)
    }
    catch (error) {
      fail(error)
    }
  }
  function choose(index: number) {
    stop()
    report.value = ''
    selected.value = index
    redraw()
  }
  function configure(option: string) {
    if (option === 'area') {
      region.value = !region.value
    }
    else if (option === 'dirty') {
      patch.value = !patch.value
    }
    else {
      const modes = ['全分辨率', '1/2', '1/4', '自动']
      quality.value = modes[(modes.indexOf(quality.value) + 1) % modes.length]!
    }
    choose(selected.value)
  }
  function toggle() {
    release()
    report.value = ''
    single.value = !single.value
    redraw()
  }
  function animate() {
    if (cancel) {
      choose(selected.value)
      return
    }
    const scene = draw
    if (!canvas || !scene || !visible || unloaded) {
      return
    }
    const clock = typeof globalThis === 'undefined' ? undefined : globalThis.performance
    const now = typeof clock?.now === 'function' ? clock.now.bind(clock) : Date.now
    const driver = frameDrivers(canvas, now)[0]!
    const index = selected.value
    running.value = true
    report.value = '预热 16 帧，再采样 120 帧。请保持前台。'
    cancel = runEffectMotion(driver, (phase, ms) => scene.render(index, phase, ms), now, (text) => {
      stop()
      report.value = `${text}\n${scene.summary()}`
    }, fail)
  }
  onLoad((query) => {
    fromStudio.value = query?.from === 'studio'
    const index = Number(query?.fx)
    if (Number.isInteger(index) && index >= 0 && index < names.length) {
      selected.value = index
    }
    single.value = query?.single === '1'
    auto = query?.motion === '1'
    region.value = query?.area === '1'
    patch.value = query?.dirty === '1'
    quality.value = query?.quality === 'auto' ? '自动' : query?.quality === '2' ? '1/2' : query?.quality === '4' ? '1/4' : '全分辨率'
  })
  onReady(() => {
    wx.createSelectorQuery().select('#art').fields({ node: true }).exec(([item]) => {
      if (!unloaded) {
        canvas = item?.node
        if (!canvas) {
          status.value = '无法获取 WebGL 画布'
          return
        }
        redraw()
        if (auto) {
          animate()
        }
      }
    })
  })
  onShow(() => {
    visible = true
    redraw()
  })
  onHide(() => {
    visible = auto = false
    if (cancel) {
      report.value = '后台中断，请重新采样'
    }
    release()
    art = undefined
  })
  onUnload(() => {
    unloaded = true
    release()
    art = canvas = undefined
  })
  function back() {
    wx.navigateBack({ fail: error => status.value = error.errMsg })
  }
  return { choose, toggle, animate, configure, back }
}
const { choose, toggle, animate, configure, back } = setupEffects()
</script>

<template>
  <view class="study">
    <view class="stats"><text>P9-3 / {{ names[selected] }}</text><text>{{ backend }}</text></view>
    <canvas id="art" class="surface planet" type="webgl" />
    <view class="tools presets">
      <button v-for="(name, i) in names" :id="`fx${i}`" :key="name" :class="{ active: selected === i }" @tap="choose(i)">{{ name }}</button>
    </view>
    <view class="tools tuning">
      <button id="quality" @tap="configure('quality')">质量 · {{ quality }}</button>
      <button id="area" :class="{ active: region }" @tap="configure('area')">局部滤镜</button>
      <button id="dirty" :class="{ active: patch }" @tap="configure('dirty')">脏区重绘</button>
    </view>
    <view class="caption">{{ status }}</view>
    <view class="tools">
      <button id="toggle" @tap="toggle">{{ single ? '恢复多纹理合批' : '切换单纹理对照' }}</button>
      <button id="motion" class="active" @tap="animate">{{ running ? '停止采样' : '动态测 120 帧' }}</button>
    </view>
    <view v-if="fromStudio" class="tools"><button id="library" @tap="back">返回示例库</button></view>
    <view v-if="report" class="caption report">{{ report }}</view>
    <view class="caption note">质量影响模糊和辉光。{{ patch ? '脏区模式固定辉光半径，只更新行星运动范围。' : '局部滤镜只处理画面中央，外围保留原图。' }}</view>
  </view>
</template>

<style src="../src/engines/study.css"></style>

<style>
.surface.planet { height: 514.5rpx; border-radius: 12px; }
.presets button { flex: 1 0 21%; }
.tuning { margin-top: 6px; }
.tuning button { padding: 0 3px; font-size: 13px; }
#quality { flex: 1.4; }
.report { font-size: 13px; white-space: pre-wrap; }
.note { font-size: 13px; color: #625a72; }
</style>
