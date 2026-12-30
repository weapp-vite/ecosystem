<script setup lang="ts">
import type { PbrRenderer, StudioEase } from '@wevu/pixijs/studio'
import type { SpatialPose } from '@wevu/pixijs/studio/3d'
import { createPbrRenderer } from '@wevu/pixijs/studio'
import { createSpatialEditor, createSpatialView, sampleSpatialObject } from '@wevu/pixijs/studio/3d'
import { onHide, onReady, onShow, onUnload, ref } from 'wevu'
import { canvasTouch } from '../src/engines/canvasTouch'
import { useCanvasBounds } from './canvasBounds'
import { frameDrivers } from './scheduling'
import { finishNames, gyroscope, kindNames, kinds, material, swatches } from './showcase/spatial'

definePageJson({ navigationBarTitleText: '3D 场景与动画', navigationBarBackgroundColor: '#10192f', navigationBarTextStyle: 'white' })
const header = ref('3D / 悬浮陀螺')
const frame = ref(0)
const lastFrame = ref(120)
const playing = ref(false)
const pane = ref(0)
const mode = ref(0)
const multi = ref(false)
const canUndo = ref(false)
const canRedo = ref(false)
const selected = ref(false)
const hasObjects = ref(true)
const details = ref('')
const keyLabel = ref('')
const easeLabel = ref('')
const shadowLabel = ref('')
const notice = ref('')
const failure = ref('')
const tabs = ['变换', '物体', '动画', '材质', '视角', '项目']
const tools = ['移动', '旋转', '缩放']

type Gesture = Parameters<typeof canvasTouch>[1]

function setupSpatial() {
  const editor = createSpatialEditor(gyroscope())
  const initialCamera = editor.scene.camera
  const view = createSpatialView(editor, 384, 288)
  const storageKey = 'wevu.graphics.spatial.v1'
  const pose: SpatialPose = [0, 0, 0, 0, 0, 0, 1, 1, 1]
  const degrees = 180 / Math.PI
  let canvas: WechatMiniprogram.Canvas | undefined
  let renderer: PbrRenderer | undefined
  let pointer: number | undefined
  let stop: (() => void) | undefined
  let generation = 0
  let ready = false
  let visible = true
  let code = ''
  let ease: StudioEase = 'linear'
  let color = -1
  function keyedTracks() {
    let count = 0
    for (const i of editor.indices) {
      if (editor.scene.objects[i]!.keys.some(key => key.frame === editor.frame)) {
        count++
      }
    }
    return count
  }
  function adjacentKey(next: boolean) {
    const { frame: at, scene, indices } = editor
    let target = next ? scene.lastFrame : 0
    for (const index of indices) {
      for (const key of scene.objects[index]!.keys) {
        if (next && key.frame > at) {
          target = Math.min(target, key.frame)
          break
        }
        if (!next && key.frame < at) {
          target = Math.max(target, key.frame)
        }
      }
    }
    return target
  }

  function pause() {
    stop?.()
    stop = undefined
    playing.value = false
    pointer = undefined
    view.end(false)
  }
  function release() {
    generation++
    pause()
    renderer?.dispose()
    renderer = canvas = undefined
  }
  function fail(error: unknown) {
    release()
    failure.value = `画布不可用：${String(error)}`
  }
  function draw() {
    try {
      renderer?.render(view.sample(!playing.value))
    }
    catch (error) {
      fail(error)
    }
  }
  function refresh() {
    const { scene, indices, index, selected: item, frame: at } = editor
    frame.value = at
    lastFrame.value = scene.lastFrame
    canUndo.value = editor.canUndo
    canRedo.value = editor.canRedo
    selected.value = !!item
    hasObjects.value = !!scene.objects.length
    if (indices.length > 1) {
      multi.value = true
    }
    const count = indices.length > 1 ? ` · 选中 ${indices.length}` : ''
    header.value = item ? `3D / ${index + 1}·${scene.objects.length} ${item.name}${count}` : '3D / 未选择物体'
    shadowLabel.value = scene.light.shadows ? '关闭阴影' : '开启阴影'
    if (item) {
      sampleSpatialObject(item, at, pose)
      const { baseColor, metallic, roughness } = item.material
      color = swatches.findIndex(rgb => rgb.every((v, i) => baseColor[i] === v))
      let key = item.keys[0]!
      for (const k of item.keys) {
        if (k.frame > at) {
          break
        }
        key = k
      }
      ease = key.ease
      easeLabel.value = ease === 'linear' ? '线性' : ease === 'smooth' ? '平滑' : '保持'
      if (pane.value === 2) {
        const keyed = keyedTracks()
        keyLabel.value = !at ? '起始帧' : keyed ? '删关键帧' : '加关键帧'
        if (indices.length > 1) {
          details.value = `本帧有键 ${keyed}/${indices.length} 条轨道 · ${scene.fps} fps`
        }
        else {
          const next = item.keys.find(k => k.frame > at)
          details.value = `${item.keys.length} 个关键帧 · ${key.frame} F → ${next ? `${next.frame} F` : '结束'} · ${scene.fps} fps`
        }
      }
      else if (pane.value === 3) {
        details.value = `${finishNames[color] ?? '自定义'} · 金属 ${metallic.toFixed(2)} · 粗糙 ${roughness.toFixed(2)} · 光强 ${scene.light.intensity.toFixed(1)}`
      }
      else {
        const m = pane.value === 0 ? mode.value : 0
        const format = (i: number) => m === 1 ? `${Math.round(pose[3 + i]! * degrees)}°` : pose[3 * m + i]!.toFixed(2)
        details.value = `${tools[m]} · X ${format(0)}   Y ${format(1)}   Z ${format(2)}`
      }
    }
    else {
      keyLabel.value = '加关键帧'
      easeLabel.value = '未选择'
      details.value = hasObjects.value ? '点选物体，或在物体面板切换选择。' : '在物体面板添加几何体开始创作。'
    }
    if (pane.value === 4) {
      const { yaw, pitch, distance } = scene.camera
      details.value = `方位 ${Math.round(yaw * degrees) % 360}° · 俯仰 ${Math.round(pitch * degrees)}° · 距离 ${distance.toFixed(2)}`
    }
    else if (pane.value === 5) {
      details.value = `场景 v1 · ${scene.objects.length} 个物体 · ${scene.fps} fps · ${(scene.lastFrame / scene.fps).toFixed(1)} 秒`
    }
    draw()
  }
  function cancelDrag() {
    if (pointer !== undefined) {
      pointer = undefined
      view.end(false)
      refresh()
    }
  }
  const viewport = useCanvasBounds('#space', cancelDrag)
  function play() {
    if (playing.value) {
      pause()
      refresh()
      return
    }
    if (!canvas) {
      return
    }
    pause()
    notice.value = ''
    const { fps, lastFrame } = editor.scene
    let previous: number | undefined
    let shown = -Infinity
    let phase = editor.frame
    playing.value = true
    stop = frameDrivers(canvas, Date.now)[0]!.start((timestamp) => {
      const now = timestamp ?? Date.now()
      if (previous !== undefined) {
        phase = (phase + Math.max(0, now - previous) * fps / 1000) % (lastFrame + 1)
      }
      previous = now
      if (Math.floor(phase) !== editor.frame || shown === -Infinity) {
        editor.seek(Math.floor(phase))
        if (now - shown >= 100) {
          refresh()
          shown = now
        }
        else {
          draw()
        }
      }
    })
  }
  function seek(event: { detail: { value: number } }) {
    pause()
    notice.value = ''
    editor.seek(Number(event.detail.value))
    refresh()
  }
  function project(command: string) {
    if (command === 'save') {
      const json = editor.exportScene()
      wx.setStorageSync(storageKey, json)
      notice.value = wx.getStorageSync(storageKey) === json ? '项目已保存到本机。' : '写入未完成，请导出项目。'
    }
    else if (command === 'read' || command === 'import') {
      const raw = command === 'read' ? wx.getStorageSync(storageKey) : code
      if (typeof raw !== 'string' || !raw) {
        notice.value = command === 'read' ? '还没有本地存档。' : '请先粘贴 3D 场景 JSON。'
        return
      }
      editor.importScene(raw)
      notice.value = '已载入项目，可撤销。'
    }
    else if (command === 'copy') {
      wx.setClipboardData({ data: editor.exportScene(), success: () => notice.value = '已复制场景 JSON。', fail: e => notice.value = e.errMsg })
    }
    else if (command === 'new') {
      editor.importScene(createSpatialEditor().exportScene())
      pane.value = 1
      notice.value = '已新建空场景，可撤销。'
    }
  }
  function edit(command: string, value = 0) {
    pause()
    notice.value = ''
    const { scene, selected: item, frame: at, index } = editor
    const { camera, light, objects } = scene
    try {
      switch (command) {
        case 'pane':
          pane.value = value
          break
        case 'mode':
          mode.value = value
          break
        case 'undo':
          editor.undo()
          break
        case 'redo':
          editor.redo()
          break
        case 'step':
          editor.seek(at + value)
          break
        case 'multi':
          multi.value = !multi.value
          if (!multi.value) {
            editor.select(index)
          }
          break
        case 'cycle':
          editor.select((index + 1) % objects.length)
          break
        case 'add': {
          const n = objects.length
          const left = (n % 5 - 2) * 0.42
          editor.add(`${kindNames[value]} ${n + 1}`, kinds[value]!, material(n % swatches.length), [n ? left : 0, 0, n ? 1.26 : 0, 0, 0, 0, 1, 1, 1])
          break
        }
        case 'delete':
          editor.remove()
          break
        case 'light':
          editor.setLight({ azimuth: light.azimuth + Math.PI / 4 })
          break
        case 'power':
          editor.setLight({ intensity: light.intensity >= 8 ? 0 : light.intensity + 1 })
          break
        case 'shadow':
          editor.setLight({ shadows: !light.shadows })
          break
        case 'yaw':
          editor.setCamera({ yaw: camera.yaw + value / degrees })
          break
        case 'pitch':
          editor.setCamera({ pitch: Math.min(Math.PI / 2, Math.max(-Math.PI / 2, camera.pitch + value / degrees)) })
          break
        case 'zoom':
          editor.setCamera({ distance: Math.min(500, Math.max(0.25, camera.distance * 1.2 ** value)) })
          break
        case 'reset':
          editor.setCamera(initialCamera)
          break
        case 'save':
        case 'read':
        case 'import':
        case 'copy':
        case 'new':
          project(command)
          break
        default:
          if (!item) {
            notice.value = '请先选择物体。'
            break
          }
          sampleSpatialObject(item, at, pose)
          if (command === 'axis') {
            const i = mode.value * 3 + Math.abs(value) - 1
            const sign = Math.sign(value)
            pose[i] = mode.value === 2 ? pose[i]! * 1.1 ** sign : pose[i]! + sign * (mode.value ? 15 / degrees : 0.1)
            editor.setKey(pose)
          }
          else if (command === 'scale') {
            for (let i = 6; i < 9; i++) {
              pose[i] = pose[i]! * 1.1 ** value
            }
            editor.setKey(pose)
          }
          else if (command === 'prevKey' || command === 'nextKey') {
            editor.seek(adjacentKey(command === 'nextKey'))
          }
          else if (command === 'retime') {
            if (!editor.moveKey(at + value)) {
              notice.value = '只能移动非起始关键帧，目标帧须在时间轴内且未被占用。'
            }
          }
          else if (command === 'key') {
            if (keyedTracks()) {
              editor.deleteKey()
            }
            else {
              editor.setKey(pose)
            }
          }
          else if (command === 'ease') {
            editor.setKey(pose, ease === 'smooth' ? 'linear' : ease === 'linear' ? 'hold' : 'smooth')
          }
          else if (command === 'color') {
            editor.setMaterial({ baseColor: swatches[(color + 1) % swatches.length]! })
          }
          else if (command === 'metallic' || command === 'roughness') {
            const amount = item.material[command]
            editor.setMaterial({ [command]: amount >= 1 ? 0 : Math.min(1, amount + 0.2) })
          }
      }
    }
    catch (error) {
      notice.value = `未完成：${String(error)}`
    }
    refresh()
  }
  function handle(type: 'start' | 'move' | 'end' | 'cancel', event: Gesture) {
    const bounds = viewport.current
    if (!bounds || !visible) {
      return
    }
    const touch = type === 'cancel' ? null : canvasTouch(type, event, pointer)
    if (touch === undefined) {
      return
    }
    if (touch === null) {
      cancelDrag()
      return
    }
    const x = (touch.x ?? touch.clientX! - bounds.left) * 384 / bounds.width
    const y = (touch.y ?? touch.clientY! - bounds.top) * 288 / bounds.height
    if (!Number.isFinite(x + y)) {
      cancelDrag()
      return
    }
    if (type === 'start') {
      pause()
      notice.value = ''
      pointer = touch.identifier ?? -1
      view.begin(x, y, multi.value)
      refresh()
      return
    }
    view.move(x, y)
    if (type === 'end') {
      pointer = undefined
      try {
        view.end()
      }
      catch (error) {
        notice.value = `未完成：${String(error)}`
      }
      refresh()
    }
    else {
      draw()
    }
  }
  function load() {
    if (!visible || !ready || renderer) {
      return
    }
    const id = ++generation
    wx.createSelectorQuery().select('#space').fields({ node: true, size: true, rect: true }).exec(([box]) => {
      if (id !== generation) {
        return
      }
      try {
        if (!box?.node || !box.width || !box.height) {
          throw new Error('找不到画布节点')
        }
        viewport.attach(box)
        const node: WechatMiniprogram.Canvas = box.node
        node.width = 384
        node.height = 288
        const gl = (node as unknown as HTMLCanvasElement).getContext('webgl', { depth: true, antialias: true })
        if (!gl) {
          throw new Error('需要 WebGL 1')
        }
        gl.viewport(0, 0, 384, 288)
        renderer = createPbrRenderer(gl)
        canvas = node
        failure.value = ''
        refresh()
      }
      catch (error) {
        fail(error)
      }
    })
  }
  function open() {
    pause()
    wx.redirectTo({ url: '/studio', fail: e => notice.value = e.errMsg })
  }
  function paste(event: { detail: { value: string } }) {
    code = event.detail.value
  }
  onReady(() => {
    ready = true
    load()
  })
  onShow(() => {
    visible = true
    load()
  })
  onHide(() => {
    visible = false
    release()
  })
  onUnload(release)
  return { edit, handle, play, seek, paste, open, load }
}
const { edit, handle, play, seek, paste, open, load } = setupSpatial()
</script>

<template>
  <view class="desk">
    <view class="bar"><text class="kicker subject">{{ header }}</text><text class="clock">{{ frame }} / {{ lastFrame }} F</text></view>
    <canvas id="space" type="webgl" class="board" :disable-scroll="true" @touchstart="handle('start', $event)" @touchmove.stop="handle('move', $event)" @touchend="handle('end', $event)" @touchcancel="handle('cancel', $event)" />
    <view v-if="failure" class="row"><text class="caption">{{ failure }}</text><button id="retry" @tap="load">重试</button></view>
    <slider id="scrub" class="scrub" :min="0" :max="lastFrame" :value="frame" :step="1" :block-size="18" active-color="#7ee6cf" background-color="#314767" block-color="#ffcc80" aria-label="当前帧" @changing="seek" @change="seek" />
    <view class="row">
      <button id="back" @tap="edit('step', -1)">前一帧</button><button id="play" class="accent" :disabled="!!failure" @tap="play">{{ playing ? '暂停' : '播放' }}</button>
      <button id="next" @tap="edit('step', 1)">后一帧</button><button id="undo" :disabled="!canUndo" @tap="edit('undo')">撤销</button><button id="redo" :disabled="!canRedo" @tap="edit('redo')">重做</button>
    </view>
    <view class="readout">{{ details }}</view>
    <view class="row"><button v-for="(item, i) in tabs" :id="`tab${i}`" :key="item" :class="{ chosen: pane === i }" @tap="edit('pane', i)">{{ item }}</button></view>
    <block v-if="pane === 0">
      <view class="row">
        <button v-for="(tool, i) in tools" :id="`mode${i}`" :key="tool" :class="{ chosen: mode === i }" @tap="edit('mode', i)">{{ tool }}</button>
        <button id="small" :disabled="!selected" @tap="edit('scale', -1)">缩小</button><button id="large" :disabled="!selected" @tap="edit('scale', 1)">放大</button>
      </view>
      <view class="row">
        <button id="xMinus" :disabled="!selected" @tap="edit('axis', -1)">X −</button><button id="xPlus" :disabled="!selected" @tap="edit('axis', 1)">X +</button>
        <button id="yMinus" :disabled="!selected" @tap="edit('axis', -2)">Y −</button><button id="yPlus" :disabled="!selected" @tap="edit('axis', 2)">Y +</button>
        <button id="zMinus" :disabled="!selected" @tap="edit('axis', -3)">Z −</button><button id="zPlus" :disabled="!selected" @tap="edit('axis', 3)">Z +</button>
      </view>
    </block>
    <block v-else-if="pane === 1">
      <view class="row"><button v-for="(name, i) in kindNames" :id="`add${i}`" :key="name" @tap="edit('add', i)">+ {{ name }}</button></view>
      <view class="row">
        <button id="cycle" :disabled="!hasObjects" @tap="edit('cycle')">切换物体</button><button id="multi" :class="{ chosen: multi }" @tap="edit('multi')">{{ multi ? '结束多选' : '多选' }}</button>
        <button id="delete" class="warn" :disabled="!selected" @tap="edit('delete')">删除选中</button>
      </view>
    </block>
    <block v-else-if="pane === 2">
      <view class="row">
        <button id="prevKey" :disabled="!selected" @tap="edit('prevKey')">上一关键帧</button><button id="key" :disabled="!selected || !frame" @tap="edit('key')">{{ keyLabel }}</button><button id="nextKey" :disabled="!selected" @tap="edit('nextKey')">下一关键帧</button>
      </view>
      <view class="row">
        <button id="earlier" :disabled="!selected || !frame" @tap="edit('retime', -1)">提前一帧</button>
        <button id="ease" :disabled="!selected" @tap="edit('ease')">插值 · {{ easeLabel }}</button>
        <button id="later" :disabled="!selected || !frame" @tap="edit('retime', 1)">推迟一帧</button>
      </view>
    </block>
    <block v-else-if="pane === 3">
      <view class="row">
        <button id="color" :disabled="!selected" @tap="edit('color')">换色</button><button id="metallic" :disabled="!selected" @tap="edit('metallic')">金属度</button><button id="roughness" :disabled="!selected" @tap="edit('roughness')">粗糙度</button>
      </view>
      <view class="row"><button id="light" @tap="edit('light')">转灯 45°</button><button id="power" @tap="edit('power')">切换光强</button><button id="shadow" @tap="edit('shadow')">{{ shadowLabel }}</button></view>
    </block>
    <block v-else-if="pane === 4">
      <view class="row">
        <button id="left" @tap="edit('yaw', -15)">向左</button><button id="right" @tap="edit('yaw', 15)">向右</button><button id="up" @tap="edit('pitch', 15)">向上</button><button id="down" @tap="edit('pitch', -15)">向下</button>
      </view>
      <view class="row"><button id="near" @tap="edit('zoom', -1)">拉近</button><button id="far" @tap="edit('zoom', 1)">拉远</button><button id="reset" @tap="edit('reset')">重置视角</button></view>
    </block>
    <view :hidden="pane !== 5">
      <view class="row">
        <button id="save" @tap="edit('save')">保存</button><button id="read" @tap="edit('read')">读取</button><button id="new" @tap="edit('new')">新建</button><button id="copy" @tap="edit('copy')">导出</button>
      </view>
      <view class="row"><input class="source" :maxlength="1048576" placeholder="粘贴 3D 场景 JSON" @input="paste"><button id="import" @tap="edit('import')">导入</button></view>
    </view>
    <view class="caption">{{ notice || (multi ? '点按物体增减选择，拖动任一选中物体可整体移动。' : '拖动物体写入关键帧，拖空白处环绕，滑动时间轴预览。') }}</view>
    <view class="row"><button id="library" @tap="open">返回示例库</button></view>
  </view>
</template>

<style src="./showcase/studio.css"></style>

<style>
.scrub { margin: 4px 10px 8px; }
.source { flex: 2; height: 40px; padding: 0 8px; font-size: 13px; background: #1a2743; }
.row button[disabled] { color: #8796af; background: #1a2743; }
</style>
