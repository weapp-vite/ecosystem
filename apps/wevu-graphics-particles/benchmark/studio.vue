<script setup lang="ts">
import type { Showcase, StudioFrame } from './showcase/contract'
import { onHide, onLoad, onReady, onShow, onUnload, ref } from 'wevu'
import { useCanvasBounds } from './canvasBounds'
import { frameDrivers } from './scheduling'
import { hangar, swarm } from './showcase/advanced'
import { assets } from './showcase/assets'
import { character } from './showcase/character'
import { cinema } from './showcase/cinema'
import { constraints } from './showcase/constraints'
import { dynamics } from './showcase/dynamics'
import { formats } from './showcase/formats'
import { gliderScene } from './showcase/glider'
import { illustration } from './showcase/illustration'
import { light } from './showcase/light'
import { monitor } from './showcase/monitor'
import { motion } from './showcase/motion'
import { particles } from './showcase/particles'
import { ribbons } from './showcase/ribbons'
import { runtime } from './showcase/runtime'
import { sky } from './showcase/sky'
import { surface } from './showcase/surface'
import { surfaces } from './showcase/surfaces'
import { tiles } from './showcase/tiles'
import { vector } from './showcase/vector'

definePageJson({ navigationBarTitleText: '图形工作台', navigationBarBackgroundColor: '#10192f', navigationBarTextStyle: 'white' })
const heading = ref('')
const unit = ref(0)
const action = ref(0)
const kind = ref('')
const options = ref<readonly string[]>([])
const message = ref('准备画布')
const playing = ref(false)
const clock = ref('0.00 s')
const dragAction = ref(-1)
const labels = ['光照', '资源', '动画', '碰撞', '地图', '性能']
const visuals = ['镜头', '天空', '矢量', '插画', '后端', '翼鳐']
const simulations = ['混合', '越野', '柔体', '关节', '蒙皮', '裁切']

function setupStudio() {
  const modules: Showcase[] = [light, assets, motion, dynamics, tiles, runtime, formats, cinema, sky, vector, illustration, surface, character, surfaces, particles, constraints, ribbons, gliderScene(true), gliderScene(false), monitor, swarm, hangar]
  const slugs = ['light', 'assets', 'motion', 'dynamics', 'tiles', 'runtime', 'formats', 'cinema', 'sky', 'vector', 'illustration', 'surface', 'character', 'surfaces', 'particles', 'constraints', 'ribbons', 'rig', 'rig2d', 'monitor', 'swarm', 'hangar']
  let frame: StudioFrame | undefined
  let node: WechatMiniprogram.Canvas | undefined
  let cancel: (() => void) | undefined
  let token = 0
  let ready = false
  let visible = true
  let running = false
  let time = 0
  let shown = -1
  const viewport = useCanvasBounds('.board')
  function pause() {
    cancel?.()
    cancel = undefined
    playing.value = false
  }
  function release() {
    token++
    pause()
    frame?.dispose()
    frame = node = undefined
  }
  function fail(error: unknown) {
    release()
    message.value = `绘制失败：${String(error)}`
  }
  function render(force = false) {
    if (!frame) {
      return
    }
    try {
      const status = frame.render(time, action.value)
      if (force || time - shown >= 0.25) {
        shown = time
        clock.value = `${time.toFixed(2)} s`
        message.value = status
      }
    }
    catch (error) {
      fail(error)
    }
  }
  function pick(event: { type?: string, touches?: { x?: number, y?: number, clientX?: number, clientY?: number }[] }) {
    if (event.type === 'touchmove' && dragAction.value !== action.value) {
      return
    }
    const touch = event.touches?.[0]
    const bounds = viewport.current
    if (!touch || !frame?.pick || !bounds || !visible) {
      return
    }
    const x = touch.x ?? touch.clientX! - bounds.left
    const y = touch.y ?? touch.clientY! - bounds.top
    if (x >= 0 && y >= 0 && x <= bounds.width && y <= bounds.height) {
      frame.pick(x * 384 / bounds.width, y * 288 / bounds.height)
      render(true)
    }
  }
  function play() {
    if (cancel) {
      pause()
      render(true)
      return
    }
    if (!node || !frame) {
      return
    }
    playing.value = true
    let previous: number | undefined
    const id = token
    cancel = frameDrivers(node, Date.now)[0]!.start((stamp) => {
      if (id !== token || !playing.value) {
        return
      }
      const now = stamp ?? Date.now()
      time += previous === undefined ? 1 / 60 : Math.min(0.1, Math.max(0, now - previous) / 1000)
      previous = now
      render()
    })
  }
  function setAction(i: number) {
    frame?.reset?.()
    action.value = i
    render(true)
  }
  function step(reset: boolean) {
    pause()
    if (reset) {
      frame?.reset?.()
    }
    time = reset ? 0 : time + 1 / 30
    render(true)
  }
  function launch(path: string) {
    wx.navigateTo({ url: `/${path}`, fail: error => message.value = error.errMsg })
  }
  function open(i: number | 'director' | 'spatial') {
    if (i === unit.value) {
      return
    }
    const url = typeof i === 'string' ? `/${i}` : `/studio?unit=${slugs[i]}`
    pause()
    wx.redirectTo({ url, fail: error => message.value = error.errMsg })
  }
  async function mount(canvas: WechatMiniprogram.Canvas, id: number) {
    try {
      canvas.width = 384
      canvas.height = 288
      const result = modules[unit.value]!.create(canvas)
      const next = 'then' in result ? await result : result
      if (id !== token) {
        next.dispose()
        return
      }
      node = canvas
      frame = next
      dragAction.value = next.dragAction ?? -1
      render(true)
      if (running) {
        play()
      }
    }
    catch (error) {
      if (id === token) {
        fail(error)
      }
    }
  }
  function load() {
    if (!visible || !ready || frame) {
      return
    }
    const id = ++token
    wx.createSelectorQuery().select(kind.value === '2d' ? '#flat' : '#space').fields({ node: true, size: true, rect: true }).exec(([box]) => {
      if (id === token) {
        if (!box?.node) {
          fail('找不到画布节点')
          return
        }
        viewport.attach(box)
        void mount(box.node, id)
      }
    })
  }
  onLoad((query) => {
    unit.value = Math.max(0, slugs.indexOf(String(query?.unit)))
    const scene = modules[unit.value]!
    heading.value = scene.title
    options.value = scene.actions
    kind.value = scene.kind
    const selected = Number(query?.action)
    if (Number.isInteger(selected) && selected >= 0 && selected < options.value.length) {
      action.value = selected
    }
    running = query?.play === '1'
    const initial = Number(query?.time)
    if (Number.isFinite(initial) && initial >= 0 && initial <= 60) {
      time = initial
    }
  })
  onReady(() => {
    ready = true
    load()
  })
  onHide(() => {
    visible = false
    running = playing.value
    release()
  })
  onShow(() => {
    visible = true
    load()
  })
  onUnload(release)
  return { open, launch, play, step, setAction, pick }
}
const { open, launch, play, step, setAction, pick } = setupStudio()
</script>

<template>
  <view class="desk">
    <view class="bar">
      <text class="kicker">WEVU / {{ unit === 6 ? 11 : 10 + unit }}</text>
      <text class="clock">{{ kind === '2d' ? 'Canvas 2D' : 'WebGL' }} · {{ clock }}</text>
    </view>
    <view class="title">{{ heading }}</view>
    <canvas v-if="kind === '2d'" id="flat" type="2d" class="board" :disable-scroll="dragAction === action" @touchstart="pick" @touchmove="pick" />
    <canvas v-else-if="kind === 'webgl'" id="space" type="webgl" class="board" :disable-scroll="dragAction === action" @touchstart="pick" @touchmove="pick" />
    <view class="row">
      <button v-for="(name, idx) in options" :id="`mode${idx}`" :key="name" :class="{ chosen: action === idx }" @tap="setAction(idx)">{{ name }}</button>
    </view>
    <view class="summary">{{ message }}</view>
    <view class="row">
      <button id="play" class="accent" @tap="play">{{ playing ? '暂停' : '播放' }}</button>
      <button id="step" @tap="step(false)">单步</button>
      <button id="reset" @tap="step(true)">回到起点</button>
    </view>
    <view class="readout">示例库</view>
    <view class="row library">
      <button v-for="(name, idx) in labels" :id="`module${idx}`" :key="name" :class="{ chosen: unit === idx }" @tap="open(idx)">{{ name }}</button>
    </view>
    <view class="row library">
      <button id="formats" :class="{ chosen: unit === 6 }" @tap="open(6)">压缩格式</button>
      <button id="edit" @tap="open('director')">2D 编辑器</button>
      <button id="spatial" @tap="open('spatial')">3D 编辑器</button>
      <button id="monitor" :class="{ chosen: unit === 19 }" @tap="open(19)">资源监控</button>
      <button id="effects" @tap="launch('effects?from=studio')">滤镜</button>
    </view>
    <view class="row library">
      <button v-for="(name, idx) in visuals" :id="`visual${idx}`" :key="name" :class="{ chosen: unit === (idx === 5 ? 17 : 7 + idx) }" @tap="open(idx === 5 ? 17 : 7 + idx)">{{ name }}</button>
    </view>
    <view class="row library">
      <button v-for="(name, idx) in simulations" :id="`sim${idx}`" :key="name" :class="{ chosen: unit === (idx === 5 ? 18 : 12 + idx) }" @tap="open(idx === 5 ? 18 : 12 + idx)">{{ name }}</button>
    </view>
    <view class="row library">
      <button id="swarm" :class="{ chosen: unit === 20 }" @tap="open(20)">星群合批</button>
      <button id="hangar" :class="{ chosen: unit === 21 }" @tap="open(21)">机库光影</button>
    </view>
    <view class="row">
      <button id="bodies" @tap="launch('dense?from=studio&mode=touch&count=10000')">万体交互</button>
      <button id="profile" @tap="launch('dense?from=studio&mode=analyze&count=10000')">分析录制</button>
      <button id="compare" @tap="launch('phone?from=studio&mode=compare')">对照短测</button>
      <button id="endurance" @tap="launch('phone?from=studio')">5 分耐久</button>
    </view>
  </view>
</template>

<style src="./showcase/studio.css"></style>
