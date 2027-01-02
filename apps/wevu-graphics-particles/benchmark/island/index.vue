<script setup lang="ts">
import type { GroundPoint, PlantKind, TerrainPaint } from '@wevu/pixijs/landscape'
import { createIslandEditor, createIslandProject } from '@wevu/pixijs/landscape'
import { onUnload, ref } from 'wevu'
import { canvasTouch } from '../../src/engines/canvasTouch'
import { forecast, previewKey, projectKey, useIslandStage, weather } from './stage'

definePageJson({ navigationBarTitleText: '潮汐岛 · 世界工坊', navigationBarBackgroundColor: '#10192f', navigationBarTextStyle: 'white' })
const editor = createIslandEditor()
const tabs = ['地形', '植被', '水面', '天候', '项目']
const brushes = ['抬升', '下挖', '平滑', '整平', '上色']
const colors = ['自然', '草地', '沙滩', '山岩', '积雪']
const terrainModes = ['raise', 'lower', 'smooth', 'flatten', 'paint'] as const
const paints: TerrainPaint[] = ['auto', 'grass', 'sand', 'rock', 'snow']
const species = ['松林', '阔叶树', '草丛', '擦除']
const kinds: (PlantKind | 'erase')[] = ['pine', 'broadleaf', 'grass', 'erase']
const times = ['日出', '白天', '黄昏', '深夜']
const hours = [6, 10, 18, 0]
const pane = ref(0)
const mode = ref(0)
const tint = ref(1)
const plant = ref(0)
const radius = ref(1.25)
const power = ref(0.45)
const density = ref(5)
const viewOnly = ref(false)
const notice = ref('')
const status = ref('')
const undo = ref(false)
const redo = ref(false)
const treeCount = ref(0)
const level = ref('')
const wave = ref('')
const speed = ref('')
const wind = ref('')
const forecastId = ref(0)
const cycling = ref(false)
const data = ref('')
const trail: GroundPoint[] = []
let pointer: number | undefined
let u0 = 0
let v0 = 0
let raw = ''
let operation = 0
let stage: ReturnType<typeof useIslandStage>
function clear() {
  pointer = undefined
  trail.length = 0
  stage.cursor()
}
stage = useIslandStage(() => editor.project, clear)
const { failure, running, clock, visible, load } = stage
function refresh() {
  const { water, climate, terrain, plants, seed } = editor.project
  status.value = `岛 ${seed}  /  ${terrain.size} × ${terrain.size}`
  treeCount.value = plants.length
  level.value = water.level.toFixed(2)
  wave.value = water.amplitude.toFixed(2)
  speed.value = water.speed.toFixed(1)
  wind.value = climate.wind.toFixed(1)
  forecastId.value = weather.indexOf(climate.weather)
  cycling.value = climate.daySeconds > 0
  undo.value = editor.canUndo
  redo.value = editor.canRedo
}
function transfer(key: string) {
  if (key === 'import' || key === 'read' || key === 'new') {
    const p = key === 'new' ? createIslandProject((editor.project.seed + 1) >>> 0) : key === 'import' ? raw : wx.getStorageSync(projectKey)
    editor.importScene(p)
    stage.resetView()
    notice.value = '已载入新场景，可撤销。'
    return
  }
  const text = editor.exportScene()
  if (key === 'export') {
    const token = operation
    wx.setClipboardData({
      data: text,
      success() {
        if (token === operation) {
          notice.value = '已复制，可保存为 island.json。'
        }
      },
      fail() {
        if (token === operation) {
          data.value = text
          notice.value = '可长按下方项目数据复制。'
        }
      },
    })
    return
  }
  const slot = key === 'save' ? projectKey : previewKey
  wx.setStorageSync(slot, text)
  if (wx.getStorageSync(slot) !== text) {
    throw new Error('本机存储不可用')
  }
  if (key === 'preview') {
    wx.navigateTo({ url: '/island/play?preview=1', fail: err => notice.value = err.errMsg })
  }
  else { notice.value = '已保存到本机。' }
}
function action(key: string, i = 0) {
  operation++
  notice.value = ''
  data.value = ''
  if (pointer !== undefined) {
    clear()
  }
  const prior = editor.project
  const { water, climate } = prior
  const adjust = (n: number, delta: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Number((n + i * delta).toFixed(2))))
  try {
    switch (key) {
      case 'pane':
        pane.value = i
        viewOnly.value = i >= 2
        break
      case 'orbit':
        viewOnly.value = !viewOnly.value
        break
      case 'home':
        stage.resetView()
        break
      case 'zoom':
        stage.orbit(0, 0, i > 0 ? 1.2 : 1 / 1.2)
        break
      case 'run':
        if (running.value) {
          stage.pause()
        }
        else { stage.play() }
        break
      case 'brush':
        mode.value = i
        viewOnly.value = false
        break
      case 'tint':
        tint.value = i
        viewOnly.value = false
        break
      case 'plant':
        plant.value = i
        viewOnly.value = false
        break
      case 'radius':
        radius.value = adjust(radius.value, 0.25, 0.5, 5)
        break
      case 'power':
        power.value = adjust(power.value, 0.1, 0.05, 1)
        break
      case 'density':
        density.value = adjust(density.value, 1, 1, 12)
        break
      case 'level':
        editor.water({ level: adjust(water.level, 0.2, -8, 8) })
        break
      case 'wave':
        editor.water({ amplitude: adjust(water.amplitude, 0.03, 0, 0.5) })
        break
      case 'speed':
        editor.water({ speed: adjust(water.speed, 0.2, 0, 8) })
        break
      case 'wind':
        editor.climate({ wind: adjust(climate.wind, 0.2, 0, 2) })
        break
      case 'sky':
        editor.climate({ weather: weather[i]! })
        break
      case 'time':
        editor.climate({ hour: hours[i]!, daySeconds: 0 })
        stage.resetClock()
        break
      case 'cycle':
        editor.climate({ hour: stage.hour, daySeconds: cycling.value ? 0 : 90 })
        stage.resetClock()
        if (!cycling.value) {
          stage.play()
        }
        break
      case 'undo':
        editor.undo()
        break
      case 'redo':
        editor.redo()
        break
      default: transfer(key)
    }
    if (editor.project !== prior) {
      if (key === 'undo' || key === 'redo' || key === 'read' || key === 'new' || key === 'import') {
        stage.resetClock()
        if (editor.project.terrain.size !== prior.terrain.size || editor.project.terrain.cellSize !== prior.terrain.cellSize) {
          stage.resetView()
        }
      }
      else { stage.render() }
      refresh()
    }
  }
  catch (e) { notice.value = `操作失败：${String(e)}` }
}
type Event = Parameters<typeof canvasTouch>[1]
function handle(phase: 'start' | 'move' | 'end' | 'cancel', e: Event) {
  const box = stage.bounds.current
  if (!box || (phase !== 'start' && pointer === undefined)) {
    return
  }
  if (phase === 'cancel') {
    if (canvasTouch('end', e, pointer) !== undefined || !e.touches?.length) {
      clear()
    }
    return
  }
  const finger = canvasTouch(phase, e, pointer)
  if (finger === undefined) {
    return
  }
  if (!finger) {
    clear()
    return
  }
  const u = (finger.x ?? finger.clientX! - box.left) / box.width
  const v = (finger.y ?? finger.clientY! - box.top) / box.height
  if (!Number.isFinite(u + v)) {
    clear()
    return
  }
  if (phase === 'start') {
    pointer = finger.identifier ?? -1
    trail.length = 0
    notice.value = ''
    u0 = u
    v0 = v
  }
  if (viewOnly.value || pane.value >= 2) {
    if (u !== u0 || v !== v0) {
      stage.orbit(u - u0, v - v0)
      u0 = u
      v0 = v
    }
    if (phase === 'end') {
      pointer = undefined
    }
    return
  }
  const hit = stage.pick(u, v)
  if (hit) {
    const prev = trail[trail.length - 1]
    if (!prev || Math.hypot(prev.x - hit.x, prev.z - hit.z) > 0.04) {
      if (trail.length === 512) {
        trail.pop()
      }
      trail.push(hit)
    }
  }
  if (phase !== 'end') {
    stage.cursor(hit ?? undefined, radius.value)
    return
  }
  try {
    if (!trail.length) {
      notice.value = '请在岛屿或近岸落笔。'
      return
    }
    const grown = pane.value === 1
    const changed = grown
      ? editor.plant(trail, { kind: kinds[plant.value]!, radius: radius.value, density: density.value })
      : editor.sculpt(trail, { mode: terrainModes[mode.value]!, radius: radius.value, strength: power.value, paint: paints[tint.value]! })
    notice.value = changed ? '' : grown ? '没有变化。请检查水位、坡度、间距与 384 株上限。' : '当前范围没有可修改的顶点。'
    refresh()
  }
  catch (error) { notice.value = String(error) }
  finally { clear() }
}
function paste(event: { detail: { value: string } }) {
  raw = event.detail.value
}
onUnload(() => operation++)
refresh()
</script>

<template>
  <view class="desk">
    <view class="bar"><text class="kicker">{{ status }}</text><text class="clock">{{ clock }} · {{ forecast[forecastId] }} · {{ visible }}/{{ treeCount }} 株</text></view>
    <canvas id="stage" class="board" type="webgl" :disable-scroll="true" @touchstart="handle('start', $event)" @touchmove.stop="handle('move', $event)" @touchend="handle('end', $event)" @touchcancel="handle('cancel', $event)" />
    <view v-if="failure" class="row"><text>{{ failure }}</text><button id="retry" @tap="load">重试</button></view>
    <view class="row library">
      <button id="orbit" :class="{ chosen: viewOnly }" :disabled="pane >= 2" @tap="action('orbit')">转动</button>
      <button id="out" @tap="action('zoom', -1)">缩小</button><button id="in" @tap="action('zoom', 1)">放大</button>
      <button id="home" @tap="action('home')">复位</button><button id="run" class="accent" @tap="action('run')">{{ running ? '暂停' : '播放' }}</button>
    </view>
    <view class="row tabs"><button v-for="(label, i) in tabs" :id="`tab${i}`" :key="label" :class="{ chosen: pane === i }" @tap="action('pane', i)">{{ label }}</button></view>
    <view v-if="pane < 2">
      <view v-if="pane === 0" class="row library"><button v-for="(label, i) in brushes" :id="`brush${i}`" :key="label" :class="{ chosen: mode === i }" @tap="action('brush', i)">{{ label }}</button></view>
      <view v-else class="row library"><button v-for="(label, i) in species" :id="`tree${i}`" :key="label" :class="{ chosen: plant === i }" @tap="action('plant', i)">{{ label }}</button></view>
      <view class="row"><button id="small" @tap="action('radius', -1)">−</button><text class="setting">笔刷半径 {{ radius }}</text><button id="large" @tap="action('radius', 1)">＋</button></view>
      <view v-if="pane === 1" class="row"><button id="thin" @tap="action('density', -1)">−</button><text class="setting">撒种密度 {{ density }}</text><button id="thick" @tap="action('density', 1)">＋</button></view>
      <view v-else-if="mode === 4" class="row"><button v-for="(label, i) in colors" :id="`tint${i}`" :key="label" :class="{ chosen: tint === i }" @tap="action('tint', i)">{{ label }}</button></view>
      <view v-else class="row"><button id="soft" @tap="action('power', -1)">−</button><text class="setting">笔刷强度 {{ power }}</text><button id="hard" @tap="action('power', 1)">＋</button></view>
    </view>
    <view v-else-if="pane === 2">
      <view class="row"><button id="drain" @tap="action('level', -1)">−</button><text class="setting">水位 {{ level }}</text><button id="flood" @tap="action('level', 1)">＋</button></view>
      <view class="row"><button id="still" @tap="action('wave', -1)">−</button><text class="setting">振幅 {{ wave }}</text><button id="surf" @tap="action('wave', 1)">＋</button></view>
      <view class="row"><button id="slow" @tap="action('speed', -1)">−</button><text class="setting">波速 {{ speed }}</text><button id="fast" @tap="action('speed', 1)">＋</button></view>
    </view>
    <view v-else-if="pane === 3">
      <view class="row library"><button v-for="(label, i) in forecast" :id="`sky${i}`" :key="label" :class="{ chosen: forecastId === i }" @tap="action('sky', i)">{{ label }}</button></view>
      <view class="row library"><button v-for="(label, i) in times" :id="`time${i}`" :key="label" @tap="action('time', i)">{{ label }}</button><button id="cycle" :class="{ chosen: cycling }" @tap="action('cycle')">{{ cycling ? '定格' : '循环' }}</button></view>
      <view class="row"><button id="calm" @tap="action('wind', -1)">−</button><text class="setting">风力 {{ wind }}</text><button id="gust" @tap="action('wind', 1)">＋</button></view>
    </view>
    <view v-else>
      <view class="row"><button id="save" @tap="action('save')">本机保存</button><button id="read" @tap="action('read')">读取</button><button id="new" @tap="action('new')">新岛屿</button></view>
      <view class="row"><input class="code" :maxlength="524288" placeholder="粘贴场景 JSON" @input="paste"><button id="import" @tap="action('import')">导入</button></view>
      <view class="row"><button id="export" @tap="action('export')">复制场景 JSON</button></view>
    </view>
    <view class="row actions"><button id="undo" :disabled="!undo" @tap="action('undo')">撤销</button><button id="redo" :disabled="!redo" @tap="action('redo')">重做</button><button id="preview" class="accent" @tap="action('preview')">进入岛屿</button></view>
    <view class="caption">{{ notice || (pane === 3 ? '点循环让一天在 90 秒内流转。播放可查看风、雨雪和波浪。' : pane === 2 ? '水位上涨会淹没低处的树木，退水后可恢复。' : pane === 4 ? '场景包含完整地形、植被、水面和气候参数，导入后可撤销。' : viewOnly ? '拖动画面转动镜头。再次点转动返回笔刷。' : '在岛上轻点或拖动，松手落笔。每次笔触都可以撤销。') }}</view>
    <text v-if="data" user-select class="json">{{ data }}</text>
  </view>
</template>

<style src="../showcase/studio.css"></style>

<style>
.board { height: 460rpx; margin: 10px 0; }
.row .setting { width: 53%; font-size: 15px; text-align: center; }
.tabs { padding: 12px 0 5px; margin-top: 12px; border-top: 1px solid #2d425e; }
.row button[disabled] { color: #8194ae; background: #1b2943; }
.row .chosen[disabled] { color: #7ee6cf; }
.actions { margin-top: 14px; }
.code { box-sizing: border-box; width: 70%; height: 40px; padding: 0 10px; font-size: 13px; background: #21324f; border-radius: 7px; }
.json { display: block; margin-top: 8px; font-size: 12px; word-break: break-all; }
</style>
