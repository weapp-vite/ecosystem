<script setup lang="ts">
import type { StudioEase, StudioPose } from '@wevu/pixijs/studio'
import { createSceneEditor, sampleStudioLayer } from '@wevu/pixijs/studio'
import { onHide, onReady, onShow, onUnload, ref } from 'wevu'
import { canvasTouch } from '../src/engines/canvasTouch'
import { useCanvasBounds } from './canvasBounds'
import { frameDrivers } from './scheduling'
import { boardArt, names, nightFlight, palette, poses } from './showcase/director'

definePageJson({ navigationBarTitleText: '场景与动画', navigationBarBackgroundColor: '#10192f', navigationBarTextStyle: 'white' })
const header = ref('')
const details = ref('')
const position = ref('')
const notice = ref('拖动画布中的图形写入关键帧，拖动下方时间尺预览。')
const playing = ref(false)
const pane = ref(0)
const keyLabel = ref('加关键帧')
const easeLabel = ref('平滑')
const visibility = ref('隐藏')
const tabs = ['变换', '图层', '关键帧', '项目']

type Gesture = Parameters<typeof canvasTouch>[1]

function setupDirector() {
  const editor = createSceneEditor(nightFlight())
  const storageKey = 'wevu.graphics.studio.v1'
  const easing: StudioEase[] = ['smooth', 'linear', 'hold']
  const pose: StudioPose = [0, 0, 0, 1, 1]
  let draw: ReturnType<typeof boardArt> | undefined
  let canvas: WechatMiniprogram.Canvas | undefined
  let stop: (() => void) | undefined
  let pointer: number | undefined
  let offsetX = 0
  let offsetY = 0
  let drag: StudioPose | undefined
  let scrub = false
  let mode: StudioEase = 'smooth'
  let visible = true
  let disposed = false
  let code = ''
  let addition = 1
  function refresh() {
    const at = editor.frame
    position.value = `${at} / ${editor.scene.lastFrame} F`
    const layer = editor.selected
    keyLabel.value = '加关键帧'
    if (layer) {
      header.value = `${editor.index + 1}/${editor.scene.layers.length} · ${layer.name}`
      visibility.value = layer.visible ? '隐藏' : '显示'
      sampleStudioLayer(layer, at, pose)
      mode = layer.keys[0]!.ease
      for (const key of layer.keys) {
        if (key.frame > at) {
          break
        }
        mode = key.ease
        if (key.frame === at) {
          keyLabel.value = at ? '删关键帧' : '起始帧'
        }
      }
      easeLabel.value = mode === 'linear' ? '线性' : mode === 'smooth' ? '平滑' : '保持'
      details.value = `${layer.visible ? names[poses.indexOf(layer.shape)] : '已隐藏'} · X ${Math.round(pose[0])}  Y ${Math.round(pose[1])} · ${Math.round(pose[2] * 180 / Math.PI)}° · ${Math.round(pose[3] * 100)}% · ${layer.keys.length} 帧`
    }
    else {
      header.value = '未选择图层'
      details.value = '从图层面板新建图形，或点选画布中的图形。'
    }
    draw?.(playing.value)
  }
  function pause() {
    stop?.()
    stop = undefined
    playing.value = false
  }
  function cancelDrag() {
    pointer = drag = undefined
    if (draw) {
      refresh()
    }
  }
  const viewport = useCanvasBounds('#board', cancelDrag)
  function play() {
    if (!canvas) {
      return
    }
    if (playing.value) {
      pause()
      refresh()
      return
    }
    drag = pointer = undefined
    const { fps, lastFrame } = editor.scene
    let previous: number | undefined
    let phase = editor.frame
    let shown = -1
    playing.value = true
    stop = frameDrivers(canvas, Date.now)[0]!.start((timestamp) => {
      const now = timestamp ?? Date.now()
      if (previous !== undefined) {
        phase = (phase + Math.max(0, now - previous) / 1000 * fps) % (lastFrame + 1)
      }
      previous = now
      const current = Math.floor(phase)
      if (current !== editor.frame || shown < 0) {
        editor.seek(current)
        if (shown < 0 || now - shown >= 200) {
          refresh()
          shown = now
        }
        else {
          draw?.(true)
        }
      }
    })
  }
  function edit(command: string) {
    pause()
    pointer = drag = undefined
    const layer = editor.selected
    const at = editor.frame
    const i = editor.index
    const count = editor.scene.layers.length
    notice.value = ''
    try {
      if (command === 'undo' || command === 'redo') {
        if (!editor[command]()) {
          notice.value = '没有更多历史操作。'
        }
      }
      else if (command === 'save') {
        const json = editor.exportScene()
        wx.setStorageSync(storageKey, json)
        notice.value = wx.getStorageSync(storageKey) === json ? '项目已保存到本机。' : '写入未完成，请导出项目。'
      }
      else if (command === 'read' || command === 'import') {
        const raw = command === 'read' ? wx.getStorageSync(storageKey) : code
        if (typeof raw !== 'string' || !raw) {
          notice.value = command === 'read' ? '还没有本地存档。' : '请先粘贴场景 JSON。'
        }
        else {
          editor.importScene(raw)
          notice.value = '已载入项目，可撤销。'
        }
      }
      else if (command === 'copy') {
        wx.setClipboardData({ data: editor.exportScene(), success: () => notice.value = '已复制场景 JSON。', fail: e => notice.value = e.errMsg })
      }
      else if (command === 'new') {
        editor.importScene(createSceneEditor().exportScene())
        pane.value = 1
      }
      else if (command === 'add') {
        const kind = addition++ % poses.length
        editor.add(`${names[kind]} ${addition}`, poses[kind]!, palette[kind]!, [182 + count % 5 * 8, 120, 0, 1, 1])
      }
      else if (command === 'cycle' && count) {
        editor.select((i + 1) % count)
      }
      else if (command === 'back' || command === 'next') {
        editor.seek(at + (command === 'back' ? -1 : 1))
      }
      else if (!layer) {
        notice.value = '请先选择或添加图层。'
      }
      else {
        sampleStudioLayer(layer, at, pose)
        switch (command) {
          case 'delete':
            editor.remove()
            break
          case 'hide':
            editor.style({ visible: !layer.visible })
            break
          case 'front':
            editor.reorder(count - 1)
            break
          case 'bottom':
            editor.reorder(0)
            break
          case 'color':
            editor.style({ color: palette[(palette.indexOf(layer.color) + 1) % palette.length]! })
            break
          case 'shape':
            editor.style({ shape: poses[(poses.indexOf(layer.shape) + 1) % poses.length]! })
            break
          case 'prevKey':
            editor.seek(layer.keys.filter(k => k.frame < at).pop()?.frame ?? 0)
            break
          case 'nextKey':
            editor.seek(layer.keys.find(k => k.frame > at)?.frame ?? editor.scene.lastFrame)
            break
          case 'left':
          case 'right':
            if (!editor.moveKey(at + (command === 'left' ? -1 : 1))) {
              notice.value = '只能移动非起始关键帧，目标帧须为空。'
            }
            break
          case 'key':
            if (at && !editor.deleteKey()) {
              editor.setKey(pose)
            }
            break
          case 'ease':
            editor.setKey(pose, easing[(easing.indexOf(mode) + 1) % easing.length])
            break
          default:
            if (command === 'ccw' || command === 'cw') {
              pose[2] += (command === 'ccw' ? -1 : 1) * Math.PI / 12
            }
            else if (command === 'small' || command === 'large') {
              pose[3] = Math.max(0.25, Math.min(5, pose[3] * (command === 'large' ? 1.2 : 1 / 1.2)))
            }
            else if (command === 'alpha') {
              pose[4] = pose[4] < 0.3 ? 1 : pose[4] - 0.25
            }
            editor.setKey(pose)
        }
      }
    }
    catch (err) {
      notice.value = `未完成：${String(err)}`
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
      scrub = y >= 240
      if (!scrub) {
        const i = editor.pick(x, y)
        editor.select(i)
        refresh()
        if (editor.selected) {
          drag = [...pose]
          offsetX = x - pose[0]
          offsetY = y - pose[1]
        }
      }
    }
    if (scrub) {
      editor.seek((x - 18) / 348 * editor.scene.lastFrame)
      refresh()
    }
    else if (drag) {
      drag[0] = Math.min(384, Math.max(0, Math.round(x - offsetX)))
      drag[1] = Math.min(240, Math.max(0, Math.round(y - offsetY)))
      if (type === 'end') {
        if (Math.abs(drag[0] - pose[0]) >= 1 || Math.abs(drag[1] - pose[1]) >= 1) {
          try {
            editor.setKey(drag)
          }
          catch (error) {
            notice.value = String(error)
          }
        }
        refresh()
      }
      else {
        draw?.(false, drag)
      }
    }
    if (type === 'end') {
      pointer = drag = undefined
    }
  }
  function open() {
    pause()
    wx.redirectTo({ url: '/studio', fail: e => notice.value = e.errMsg })
  }
  function paste(event: { detail: { value: string } }) {
    code = event.detail.value
  }
  onReady(() => {
    wx.createSelectorQuery().select('#board').fields({ node: true, size: true, rect: true }).exec(([box]) => {
      if (disposed) {
        return
      }
      if (!box?.node || !box.width || !box.height) {
        notice.value = '画布不可用'
        return
      }
      viewport.attach(box)
      const node: WechatMiniprogram.Canvas = box.node
      node.width = 384
      node.height = 288
      canvas = node
      draw = boardArt(node, editor)
      refresh()
    })
  })
  onShow(() => {
    visible = true
    if (draw) {
      refresh()
    }
  })
  onHide(() => {
    visible = false
    pointer = drag = undefined
    pause()
  })
  onUnload(() => {
    disposed = true
    pause()
    draw = canvas = undefined
  })
  return { edit, handle, play, open, paste }
}
const { edit, handle, play, open, paste } = setupDirector()
</script>

<template>
  <view class="desk">
    <view class="bar"><text class="kicker subject">P16 / {{ header }}</text><text class="clock">{{ position }}</text></view>
    <canvas id="board" type="2d" class="board" :disable-scroll="true" @touchstart="handle('start', $event)" @touchmove.stop="handle('move', $event)" @touchend="handle('end', $event)" @touchcancel="handle('cancel', $event)" />
    <view class="row">
      <button id="back" @tap="edit('back')">前一帧</button>
      <button id="play" class="accent" @tap="play">{{ playing ? '暂停' : '播放' }}</button>
      <button id="next" @tap="edit('next')">后一帧</button>
      <button id="undo" @tap="edit('undo')">撤销</button>
      <button id="redo" @tap="edit('redo')">重做</button>
    </view>
    <view class="readout">{{ details }}</view>
    <view class="row"><button v-for="(item, i) in tabs" :id="`tab${i}`" :key="item" :class="{ chosen: pane === i }" @tap="pane = i">{{ item }}</button></view>
    <block v-if="pane === 0">
      <view class="row">
        <button id="ccw" @tap="edit('ccw')">左转 15°</button><button id="cw" @tap="edit('cw')">右转 15°</button>
        <button id="small" @tap="edit('small')">缩小</button><button id="large" @tap="edit('large')">放大</button>
      </view>
      <view class="row">
        <button id="color" @tap="edit('color')">换色</button><button id="shape" @tap="edit('shape')">形状</button>
        <button id="alpha" @tap="edit('alpha')">透明度</button><button id="cycle" @tap="edit('cycle')">下一层</button>
      </view>
    </block>
    <block v-else-if="pane === 1">
      <view class="row">
        <button id="add" @tap="edit('add')">新建图层</button><button id="select" @tap="edit('cycle')">切换</button>
        <button id="hide" @tap="edit('hide')">{{ visibility }}</button>
      </view>
      <view class="row">
        <button id="front" @tap="edit('front')">置顶</button><button id="bottom" @tap="edit('bottom')">置底</button>
        <button id="delete" class="warn" @tap="edit('delete')">删除</button>
      </view>
    </block>
    <block v-else-if="pane === 2">
      <view class="row">
        <button id="prevKey" @tap="edit('prevKey')">上一关键帧</button><button id="key" @tap="edit('key')">{{ keyLabel }}</button>
        <button id="nextKey" @tap="edit('nextKey')">下一关键帧</button>
      </view>
      <view class="row">
        <button id="left" @tap="edit('left')">提前一帧</button><button id="ease" @tap="edit('ease')">{{ easeLabel }}</button>
        <button id="right" @tap="edit('right')">推迟一帧</button>
      </view>
    </block>
    <view :hidden="pane !== 3">
      <view class="row">
        <button id="save" @tap="edit('save')">保存</button><button id="read" @tap="edit('read')">读取</button>
        <button id="new" @tap="edit('new')">新建</button><button id="copy" @tap="edit('copy')">导出</button>
      </view>
      <view class="row"><input class="source" :maxlength="1048576" placeholder="粘贴场景 JSON" @input="paste"><button id="import" @tap="edit('import')">导入</button></view>
    </view>
    <view class="caption">{{ notice || '变换会写入当前帧，点击图层可调整层叠顺序。' }}</view>
    <view class="row"><button id="library" @tap="open">返回示例库</button></view>
  </view>
</template>

<style src="./showcase/studio.css"></style>

<style>
.source { flex: 2; height: 40px; padding: 0 8px; font-size: 13px; background: #1a2743; }
</style>
