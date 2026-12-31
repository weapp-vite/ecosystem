<script setup lang="ts">
import type { RigidPassProfile } from '@wevu/pixijs/physics'
import type { Driver } from './scheduling'
import { createGridPhysicsWorld2D } from '@wevu/pixijs/2d'
import { onHide, onLoad, onReady, onShow, onUnload, ref } from 'wevu'
import { canvasPhysics, physicsSheet, webglPhysics } from './physicsRenderer'
import { cacheTrials, rigidLoad, rigidTrials } from './rigidLoads'
import { frameDrivers, measure } from './scheduling'

const gridTrials = [1000, 1500, 2000, 3000].flatMap((count, i) => [
  { count, gl: i % 2 === 1 },
  { count, gl: i % 2 === 0 },
])
const legacy = ref(false)
const version = ref('P4-10')
const total = ref(cacheTrials.length)
let trials: typeof rigidTrials | typeof cacheTrials = cacheTrials
onLoad((query) => {
  legacy.value = query?.mode === 'grid'
  if (legacy.value) {
    version.value = 'P4-4'
    total.value = gridTrials.length
  }
  else if (query?.mode === 'profile') {
    version.value = 'P4-9'
    trials = rigidTrials
    total.value = trials.length
  }
})
const useGL = ref(true)
const info = wx.getDeviceInfo()
const device = `${info.platform} · ${info.model} · ${info.system}`
const clock = typeof globalThis === 'undefined' ? undefined : globalThis.performance
const now = typeof clock?.now === 'function' ? clock.now.bind(clock) : Date.now
const gridHeader = '物体 后端 时钟 / FPS / P50 / P95 / P99 / 慢帧% / 积分 / 碰撞 / 同步 / 绘制 / JS总计 / 剩余 / 帧数 / 步每帧 / 候选每步 / 接触每步 / 碰撞ms每步 / 实际步数每秒'
const rigidHeader = '场景 物体 后端 时钟 / FPS / P50 / P95 / P99 / 慢帧% / 附加查询与唤醒 / 引擎 / 同步 / 提交 / JS总计 / 剩余 / 帧数 / 步每帧 / 候选每步 / 接触每步 / 引擎ms每步 / 实际步数每秒'
const title = ref('准备画布')
const rows = ref<string[]>([])
const done = ref(false)
const details = ref('')
let nodes: { flat: WechatMiniprogram.Canvas, gl: WechatMiniprogram.Canvas } | undefined
let atlas: ReturnType<typeof physicsSheet> | undefined
let cancel: (() => void) | undefined
let hidden = false
let disposed = false

function finish(message: string) {
  cancel?.()
  nodes = undefined
  atlas = undefined
  done.value = true
  title.value = message
}

function stop() {
  finish('已停止')
}

function copy() {
  wx.setClipboardData({ data: [device, details.value, legacy.value ? gridHeader : rigidHeader, ...rows.value].join('\n') })
}

function gridLoad(count: number) {
  let integration = 0
  let collision = 0
  const world = createGridPhysicsWorld2D({
    gravityY: 90,
    cellSize: 6,
    onTiming(move, solve) {
      integration += move
      collision += solve
    },
  })
  for (const edge of [-10, 330]) {
    world.add({ shape: 'box', x: edge, y: 160, width: 20, height: 320, mass: 0 })
    world.add({ shape: 'box', x: 160, y: edge, width: 320, height: 20, mass: 0 })
  }
  const columns = Math.ceil(Math.sqrt(count))
  const gap = 320 / columns
  // 3000 档每格不足 6 px，缩小物体以免从互相穿透的状态开始。
  const size = Math.min(6, Math.floor(gap))
  const half = size / 2
  const bodies = Array.from({ length: count }, (_, i) => {
    const circle = i % 2 === 0
    return world.add({
      ...(circle ? { shape: 'circle' as const, radius: half } : { shape: 'box' as const, width: size, height: size }),
      x: (i % columns + 0.5) * gap,
      y: (Math.floor(i / columns) + 0.5) * gap,
      vx: Math.cos(i * 2.4) * 90,
      vy: Math.sin(i * 2.4) * 90,
      restitution: 1,
    })
  })
  return {
    world,
    bodies,
    size,
    advance(seconds: number) {
      integration = collision = 0
      world.advance(seconds)
    },
    get extraMs() { return integration },
    get engineMs() { return collision },
  }
}

function reportPasses(passes: RigidPassProfile[], steps: number) {
  const rows = passes.map((p, i) => {
    const counts = [p.candidates, p.contacts, p.corrections, p.impulses, p.large].map(n => (n / p.runs).toFixed(1))
    const timings = [p.gridMs, p.narrowMs, p.responseMs].map(ms => (ms / p.runs).toFixed(2))
    return `R${i + 1}×${p.runs} ${counts.join('/')} · ${timings.join('/')}`
  })
  return [`诊断 ${steps} 步 · 每轮候选/接触/位置修正/冲量/大体 · 网格/窄相差分/响应回放 ms`, ...rows].join('\n')
}

function trial(canvas: WechatMiniprogram.Canvas, driver: Driver, count: number, gl: boolean, next: () => void) {
  const spec = legacy.value ? undefined : trials[rows.value.length]
  const rigid = spec && rigidLoad(spec, now)
  const load = rigid ?? gridLoad(count)
  const { world, bodies, size } = load
  const name = spec?.name ?? '网格'
  const renderer = gl
    ? webglPhysics(canvas, bodies, size, atlas ??= physicsSheet())
    : canvasPhysics(canvas, bodies, size)
  if (canvas.width !== 480 || canvas.height !== 480) {
    renderer.dispose?.()
    throw new Error('画布像素尺寸不符')
  }
  const strategy = rigid?.strategy ?? 'grid'
  title.value = `${name} · ${count} · ${strategy} · ${renderer.backend}`
  let previous = 0
  // 前两个通道在完整世界中记录附加查询和整个 advance，轻量世界仍为积分和碰撞。
  const tick = measure(now, (time, sample) => {
    load.advance(time - previous)
    previous = time
    const start = now()
    renderer.sync()
    const synced = now()
    renderer.render()
    sample.submit = now() - synced
    sample.orbit = load.extraMs
    sample.apply = load.engineMs
    sample.pack = synced - start
  }, 2000, 6000, world.stats)
  let unsubscribe: (() => void) | undefined
  let measured: string | undefined
  let samples = 0
  const profile = rigid?.profile
  const timeout = setTimeout(finish, 30000, '画布帧回调超时，当前档未计入')
  cancel = () => {
    cancel = undefined
    clearTimeout(timeout)
    unsubscribe?.()
    renderer.dispose?.()
    world.clear()
  }
  unsubscribe = driver.start(() => {
    try {
      if (!measured) {
        measured = tick()
        if (!measured) {
          return
        }
        if (profile) {
          title.value = `${count} 个物体 · 分轮回放（不计入 FPS）`
          return
        }
      }
      let diagnosis = ''
      if (profile) {
        profile.profileStep()
        if (++samples < 24) {
          return
        }
        diagnosis = `\n${reportPasses(profile.passes, samples)}`
      }
      const note = rigid?.summary()
      cancel?.()
      rows.value = [...rows.value, `${name} ${count} ${strategy} ${renderer.backend} ${size}px ${driver.name} / ${measured}${note ? ` · ${note}` : ''}${diagnosis}`]
      void Promise.resolve().then(next)
    }
    catch (error) {
      finish(String(error))
    }
  })
}

function run() {
  if (!nodes || hidden || disposed || cancel || done.value) {
    return
  }
  const current = (legacy.value ? gridTrials : trials)[rows.value.length]
  if (!current) {
    finish('压测完成')
    return
  }
  try {
    const { count } = current
    const gl = 'gl' in current ? current.gl : true
    useGL.value = gl
    const node = gl ? nodes.gl : nodes.flat
    const drivers = frameDrivers(node, now)
    const driver = drivers.find(d => d.name === '画布尾') ?? drivers.find(d => d.name === '定时首')!
    const mode = legacy.value
      ? 'P4-4 · 轻量网格 6px'
      : version.value === 'P4-9'
        ? 'P4-9 · 完整刚体 · 256 体切换 · 网格 9px'
        : 'P4-10 · 网格 9px · 边距 1.35px · 缓存/步含预热：构建/复用/跳过/流形/补检物体/回退'
    details.value = `${mode} · 480×480 · ${now === Date.now ? 'Date' : 'performance'} · 1/60 s · 预热 2 秒 + 采样 6 秒 · 单位 ms`
    trial(node, driver, count, gl, run)
  }
  catch (error) {
    finish(String(error))
  }
}

onReady(() => {
  const query = wx.createSelectorQuery()
  query.select('#stage').fields({ node: true })
  query.select('#stage-gl').fields({ node: true })
  query.exec(([flat, gl]) => {
    if (disposed || done.value) {
      return
    }
    if ((legacy.value && !flat?.node) || !gl?.node) {
      finish('无法获取 Canvas 2D 或 WebGL 节点')
      return
    }
    nodes = { flat: flat?.node, gl: gl.node }
    run()
  })
})
onHide(() => {
  hidden = true
  cancel?.()
})
onShow(() => {
  hidden = false
  run()
})
onUnload(() => {
  disposed = true
  cancel?.()
  nodes = undefined
  atlas = undefined
})
</script>

<template>
  <view class="study">
    <view class="stats"><text>WEVU / {{ version }}</text><text>{{ rows.length }} / {{ total }} 已完成</text></view>
    <text id="title" class="heading">{{ title }}</text>
    <view v-if="!done" class="surface comparison">
      <canvas id="stage" type="2d" :class="useGL ? 'layer inactive' : 'layer'" />
      <canvas id="stage-gl" type="webgl" :class="useGL ? 'layer' : 'layer inactive'" />
    </view>
    <text class="caption">{{ device }}</text>
    <text class="note">{{ details }}</text>
    <view class="tools">
      <button id="copy" :disabled="!rows.length" class="active" @tap="copy">复制结果</button>
      <button v-if="!done" @tap="stop">提前停止</button>
    </view>
    <text v-if="!done" class="caption">采样共约 {{ total * 8 }} 秒，请保持前台，切回后会重测当前档。{{ version === 'P4-9' ? '另有三档分轮回放。' : '' }}</text>
    <text class="note">{{ legacy ? gridHeader : rigidHeader }}</text>
    <text v-for="row in rows" :key="row" class="result">{{ row }}</text>
  </view>
</template>

<style src="../src/engines/study.css"></style>

<style>
.comparison { position: relative; }
.layer { position: absolute; top: 0; left: 0; width: 100%; height: 100%; }
.inactive { pointer-events: none; opacity: 0; }
.heading { display: block; margin: 24rpx 0; font-size: 36rpx; font-weight: bold; }
.note, .result { display: block; margin: 20rpx 0; font-size: 24rpx; line-height: 1.6; }
.result { padding-top: 12rpx; font-family: monospace; border-top: 1px solid #d9d0e6; }
</style>
