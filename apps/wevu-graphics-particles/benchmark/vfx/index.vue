<script setup lang="ts">
import type { VfxKey, VfxNode, VfxPort, VfxShape } from '@wevu/pixijs/vfx'
import { createVfxEditor, vfxPorts } from '@wevu/pixijs/vfx'
import { onHide, onReady, onShow, onUnload, ref } from 'wevu'
import { canvasTouch } from '../../src/engines/canvasTouch'
import { useCanvasBounds } from '../canvasBounds'
import { drawGraph, newNode, nodeAt, nodeKinds, nodeTitles, outputAt, palette, shiftNode } from './graph'
import nebula from './nebula.json'
import { previewKey, projectKey, useVfxStage } from './stage'

definePageJson({ navigationBarTitleText: '星潮 · 特效工坊', navigationBarBackgroundColor: '#10192f', navigationBarTextStyle: 'white' })

const colors = ['金', '朱', '青', '蓝', '紫', '白']
const swatches = palette.map(value => `rgb(${value.map(n => Math.round(n * 255)).join(',')})`)
const tabs = ['粒子', '时间轴', '材质', '项目']
const shapes: VfxShape[] = ['glow', 'star', 'spark', 'ring']
const shapeNames = ['柔光', '星芒', '光梭', '圆环']
const directions: VfxKey['ease'][] = ['linear', 'smooth', 'hold']
const easeNames = ['线性', '平滑', '保持']
const parameters = ['rate', 'speed', 'size', 'spread', 'angle', 'gravity', 'opacity', 'life', 'burst'] as const
const labels = ['发射率', '速度', '尺寸', '散角', '朝向', '重力', '不透明度', '寿命帧', '首帧爆发']
const steps = [10, 12, 2, 15, 15, 20, 0.1, 6, 12]
const pane = ref(0)
const name = ref('')
const clock = ref('')
const rate = ref('')
const status = ref('')
const parameter = ref(0)
const value = ref('')
const shape = ref(0)
const blend = ref('')
const ease = ref('')
const keyed = ref(false)
const first = ref(false)
const enabled = ref(true)
const visibleKeys = ref<string[]>([])
const cursor = ref('')
const band = ref('')
const anchor = ref('')
const canUndo = ref(false)
const canRedo = ref(false)
const notice = ref('拖动画布设置发射位置，点时间尺定位。')
const loop = ref(true)
const parts = ref('')
const nodeName = ref('')
const constant = ref('')
const connection = ref('')
const ports = ref<VfxPort[]>([])
const nextKind = ref(0)
const addLabel = ref(nodeTitles.color)
const exported = ref('')
const editor = createVfxEditor(nebula)
editor.seek(54)
let current = editor.layer.material.nodes[0]!.id
let source = ''
let raw = ''
let generation = 0
let operation = 0
let graph: CanvasRenderingContext2D | undefined
let pointer: number | undefined
let delta: { x: number, y: number } | undefined
let drag: VfxNode | undefined
let tool = ''
type Event = Parameters<typeof canvasTouch>[1]
type Phase = 'start' | 'move' | 'end' | 'cancel'

function resetTouch() {
  pointer = undefined
  delta = drag = undefined
  tool = ''
}
function clearWires() {
  source = ''
  ports.value = []
}
function stop() {
  editor.pause()
  resetTouch()
}
const rail = useCanvasBounds('#rail', resetTouch)
const diagram = useCanvasBounds('#graph', resetTouch)
function at(percent: number) {
  return `left:${Math.min(100, Math.max(0, percent * 100))}%`
}
let stage: ReturnType<typeof useVfxStage>
function marker(x: number, y: number) {
  const { area } = stage
  anchor.value = `${at(area.x + area.width * x / editor.project.width)};top:${100 * (area.y + area.height * Math.max(0, Math.min(1, y / editor.project.height)))}%`
}
function updateClock() {
  const { project, frame, preview, pose } = editor
  clock.value = `${frame} / ${project.lastFrame} F`
  rate.value = `${preview.count} 粒子 · ${project.fps} FPS 轨道`
  cursor.value = at(frame / project.lastFrame)
  marker(pose.x, pose.y)
  keyed.value = editor.keyed
  first.value = frame === 0
  const field = parameters[parameter.value]!
  const number = field === 'life' || field === 'burst' ? editor.layer[field] : pose[field]
  value.value = `${labels[parameter.value]}  ${Number(number.toFixed(2))}`
  ease.value = easeNames[directions.indexOf(pose.ease)]!
}
function advance(seconds: number) {
  editor.advance(seconds)
  updateClock()
  if (!editor.playing) {
    stage.pause()
  }
}
stage = useVfxStage(() => editor.preview, advance, stop)
const { running, failure, load } = stage
function selected() {
  return editor.layer.material.nodes.find(node => node.id === current) ?? editor.layer.material.nodes[0]!
}
function diagramDraw() {
  if (graph && pane.value === 2) {
    drawGraph(graph, editor.layer.material, current, source, drag)
  }
}
function refresh() {
  const { project, layer } = editor
  name.value = `${editor.index + 1}/${project.layers.length} · ${layer.name}`
  shape.value = shapes.indexOf(layer.shape)
  blend.value = layer.blend === 'add' ? '叠亮' : '正常'
  enabled.value = layer.enabled
  loop.value = project.loop
  canUndo.value = editor.canUndo
  canRedo.value = editor.canRedo
  band.value = `${at(layer.start / project.lastFrame)};width:${(layer.end - layer.start) / project.lastFrame * 100}%`
  visibleKeys.value = layer.keys.map(k => at(k.frame / project.lastFrame))
  parts.value = `发射 ${layer.start}–${layer.end} F · ${layer.keys.length} 个关键帧`
  status.value = `种子 ${project.seed} · ${project.layers.length} 层 · 峰值容量 ${editor.capacity}`
  const node = selected()
  current = node.id
  nodeName.value = `${nodeTitles[node.kind]} · ${node.id}`
  constant.value = node.kind === 'color' ? '颜色' : node.kind === 'number' ? '数值' : ''
  connection.value = source
  stage.render()
  updateClock()
  diagramDraw()
}
function pause() {
  stage.pause()
  editor.pause()
}
function run(change: () => void) {
  pause()
  operation++
  notice.value = ''
  const old = editor.project
  try {
    change()
    if (old !== editor.project) {
      exported.value = ''
    }
  }
  catch (error) {
    const reason = String(error)
    notice.value = reason.includes('material cycle')
      ? '未更改：连线会形成循环，请换一个来源。'
      : reason.includes('VFX material') ? '未更改：请检查节点类型、端口和未解除的引用。' : `未更改：${reason}`
  }
  refresh()
}
function prepareDiagram() {
  const id = ++generation
  wx.nextTick(() => {
    if (id !== generation || pane.value !== 2) {
      return
    }
    wx.createSelectorQuery().select('#graph').fields({ node: true, rect: true, size: true }).exec(([box]) => {
      if (id !== generation || pane.value !== 2) {
        return
      }
      if (!box?.node || !box.width || !box.height) {
        notice.value = '无法读取材质图画布，请重新进入材质页。'
        return
      }
      diagram.attach(box)
      box.node.width = 768
      box.node.height = 336
      graph = box.node.getContext('2d')
      diagramDraw()
    })
  })
}
function adjust(sign: number) {
  const key = parameters[parameter.value]!
  const step = steps[parameter.value]! * sign
  if (key === 'life' || key === 'burst') {
    editor.configure({ [key]: editor.layer[key] + step })
  }
  else {
    editor.key({ [key]: Number((editor.pose[key] + step).toFixed(3)) })
  }
}
function project(command: string) {
  if (command === 'example' || command === 'read' || command === 'import') {
    editor.importScene(command === 'example' ? nebula : command === 'read' ? wx.getStorageSync(projectKey) : raw)
    editor.seek(Math.min(54, editor.project.lastFrame))
    clearWires()
    notice.value = '已载入，可撤销。'
    return
  }
  const text = editor.exportScene()
  if (command === 'export') {
    exported.value = text
    const token = operation
    wx.setClipboardData({
      data: text,
      success() {
        if (token === operation) {
          notice.value = '已复制。保存为 effect.json 后即可播放。'
        }
      },
      fail() {
        if (token === operation) {
          notice.value = '请长按下方 JSON 复制。'
        }
      },
    })
    return
  }
  const key = command === 'save' ? projectKey : previewKey
  wx.setStorageSync(key, text)
  if (wx.getStorageSync(key) !== text) {
    throw new Error('写入失败，请先导出')
  }
  if (command === 'preview') {
    wx.navigateTo({ url: `/vfx/play?preview=1&frame=${editor.frame}`, fail: err => notice.value = err.errMsg })
  }
  else {
    notice.value = '已保存到本机。'
  }
}
function action(command: string, i = 0) {
  resetTouch()
  if (command === 'play' && !editor.playing) {
    editor.play()
    stage.play()
    return
  }
  run(() => {
    const { layer, frame } = editor
    switch (command) {
      case 'play':
        break
      case 'tab': {
        if (pane.value !== i) {
          generation++
          graph = undefined
          raw = ''
          pane.value = i
          clearWires()
          if (i === 2) {
            prepareDiagram()
          }
        }
        break
      }
      case 'layer':
        editor.select((editor.index + 1) % editor.project.layers.length)
        clearWires()
        break
      case 'undo':
        editor.undo()
        clearWires()
        break
      case 'redo':
        editor.redo()
        clearWires()
        break
      case 'param':
        parameter.value = i
        break
      case 'adjust':
        adjust(i)
        break
      case 'shape':
        editor.configure({ shape: shapes[i]! })
        break
      case 'blend':
        editor.configure({ blend: layer.blend === 'add' ? 'normal' : 'add' })
        break
      case 'enable':
        editor.configure({ enabled: !layer.enabled })
        break
      case 'copy': {
        let n = 1
        while (editor.project.layers.some(item => item.id === `layer-${n}`)) {
          n++
        }
        editor.duplicate(`layer-${n}`)
        break
      }
      case 'remove':
        editor.remove()
        break
      case 'raise':
        editor.reorder((editor.index + 1) % editor.project.layers.length)
        break
      case 'step':
        editor.seek(frame + i)
        break
      case 'prev':
        editor.seek(layer.keys.filter(k => k.frame < frame).pop()?.frame ?? 0)
        break
      case 'next':
        editor.seek(layer.keys.find(k => k.frame > frame)?.frame ?? editor.project.lastFrame)
        break
      case 'key':
        if (editor.keyed) {
          editor.deleteKey()
        }
        else {
          editor.key()
        }
        break
      case 'move':
        editor.moveKey(frame + i)
        break
      case 'ease':
        editor.key({ ease: directions[(directions.indexOf(editor.pose.ease) + 1) % directions.length]! })
        break
      case 'loop':
        editor.settings({ loop: !editor.project.loop })
        break
      case 'start':
        editor.configure({ start: frame })
        break
      case 'end':
        editor.configure({ end: frame })
        break
      case 'seed':
        editor.settings({ seed: (editor.project.seed + 1) >>> 0 })
        break
      default:
        project(command)
    }
  })
}
function editNode(command: string, i = 0) {
  run(() => {
    const { material } = editor.layer
    const node = selected()
    if (command === 'wire') {
      source = source ? '' : current
      ports.value = []
      return
    }
    if (command === 'port') {
      editor.connect(source, current, ports.value[i]!)
      clearWires()
      return
    }
    clearWires()
    if (command === 'kind') {
      nextKind.value = (nextKind.value + 1) % nodeKinds.length
      addLabel.value = nodeTitles[nodeKinds[nextKind.value]!]
    }
    else if (command === 'add') {
      const next = newNode(material, nodeKinds[nextKind.value]!)
      editor.putNode(next)
      current = next.id
    }
    else if (command === 'remove') {
      editor.removeNode(current)
    }
    else if (command === 'select') {
      current = material.nodes[(material.nodes.indexOf(node) + 1) % material.nodes.length]!.id
    }
    else if (node.kind === 'color') {
      editor.putNode({ ...node, value: palette[i]! })
    }
    else if (node.kind === 'number') {
      editor.putNode({ ...node, value: Number((node.value + 0.1 * i).toFixed(2)) })
    }
  })
}
function nodeTap(x: number, y: number) {
  const out = outputAt(x, y)
  if (out) {
    editor.output(source || current, out)
    clearWires()
    return
  }
  const node = nodeAt(editor.layer.material, x, y)
  if (node) {
    if (source) {
      const list = vfxPorts(node)
      if (!list.length) {
        throw new Error('请点运算节点或最右侧的输出框')
      }
      ports.value = [...list]
    }
    current = node.id
  }
}
function handle(where: string, phase: Phase, e: Event) {
  const box = (where === 'stage' ? stage.bounds : where === 'graph' ? diagram : rail).current
  if (!box || (phase !== 'start' && where !== tool)) {
    return
  }
  const finger = phase === 'cancel' ? null : canvasTouch(phase, e, pointer)
  if (finger === undefined) {
    return
  }
  if (!finger) {
    resetTouch()
    refresh()
    return
  }
  // 点击时间尺时原生 view 的 x/y 可能是页面坐标；canvas 则优先用节点局部坐标。
  const u = (where === 'rail' && finger.clientX !== undefined ? finger.clientX - box.left : finger.x ?? finger.clientX! - box.left) / box.width
  const v = (where === 'rail' && finger.clientY !== undefined ? finger.clientY - box.top : finger.y ?? finger.clientY! - box.top) / box.height
  if (!Number.isFinite(u + v)) {
    resetTouch()
    refresh()
    return
  }
  const x = u * 384
  const y = v * 168
  if (phase === 'start') {
    pointer = finger.identifier ?? -1
    tool = where
    pause()
    delta = { x, y }
  }
  if (where === 'rail') {
    editor.seek(u * editor.project.lastFrame)
    updateClock()
    stage.render()
  }
  else if (where === 'stage') {
    const { area } = stage
    const px = Math.round(Math.max(0, Math.min(1, (u - area.x) / area.width)) * editor.project.width)
    const py = Math.round(Math.max(0, Math.min(1, (v - area.y) / area.height)) * editor.project.height)
    marker(px, py)
    if (phase === 'end') {
      run(() => editor.key({ x: px, y: py }))
    }
  }
  else if (delta) {
    const node = nodeAt(editor.layer.material, delta.x, delta.y)
    if (node && !source && (drag || Math.hypot(x - delta.x, y - delta.y) > 3)) {
      current = node.id
      drag = shiftNode(node, x - delta.x, y - delta.y)
      diagramDraw()
    }
    if (phase === 'end') {
      const moved = drag
      drag = undefined
      run(() => moved ? editor.putNode(moved) : nodeTap(x, y))
    }
  }
  if (phase === 'end') {
    resetTouch()
  }
}
function paste(event: { detail: { value: string } }) {
  raw = event.detail.value
}
onReady(() => {
  wx.createSelectorQuery().select('#rail').boundingClientRect().exec(([box]) => {
    if (box) {
      rail.attach(box)
    }
  })
})
onShow(() => {
  if (pane.value === 2) {
    prepareDiagram()
  }
})
function leave() {
  operation++
  generation++
  graph = undefined
  stop()
}
onHide(leave)
onUnload(leave)
refresh()
</script>

<template>
  <view class="desk">
    <view class="bar"><text class="kicker subject">{{ name }}</text><text class="clock">{{ rate }}</text></view>
    <view class="stage-box">
      <canvas id="stage" class="screen" type="webgl" :disable-scroll="true" @touchstart="handle('stage', 'start', $event)" @touchmove.stop="handle('stage', 'move', $event)" @touchend="handle('stage', 'end', $event)" @touchcancel="handle('stage', 'cancel', $event)" />
      <view v-if="!running" class="anchor" :style="anchor" @touchstart="handle('stage', 'start', $event)" @touchmove.stop="handle('stage', 'move', $event)" @touchend="handle('stage', 'end', $event)" @touchcancel="handle('stage', 'cancel', $event)" />
    </view>
    <view v-if="failure" class="row"><text>{{ failure }}</text><button id="retry" @tap="load">重试</button></view>
    <view class="bar"><text id="clock" class="clock">{{ clock }}</text><text class="clock">{{ parts }}</text></view>
    <view id="rail" class="rail" @touchstart="handle('rail', 'start', $event)" @touchmove.stop="handle('rail', 'move', $event)" @touchend="handle('rail', 'end', $event)" @touchcancel="handle('rail', 'cancel', $event)">
      <view class="line" /><view class="band" :style="band" />
      <view v-for="(mark, i) in visibleKeys" :key="i" class="mark" :style="mark" />
      <view class="head" :style="cursor" />
    </view>
    <view class="row transport">
      <button id="layer" @tap="action('layer')">换层</button><button id="play" class="accent" :disabled="!!failure" @tap="action('play')">{{ running ? '暂停' : '播放' }}</button>
      <button id="undo" :disabled="!canUndo" @tap="action('undo')">撤销</button><button id="redo" :disabled="!canRedo" @tap="action('redo')">重做</button><button id="preview" @tap="action('preview')">预览</button>
    </view>
    <view class="row"><button v-for="(label, i) in tabs" :id="`tab${i}`" :key="label" :class="{ chosen: pane === i }" @tap="action('tab', i)">{{ label }}</button></view>
    <view v-if="pane === 0">
      <view class="row"><button id="minus" @tap="action('adjust', -1)">−</button><text id="value" class="value">{{ value }}</text><button id="plus" @tap="action('adjust', 1)">+</button></view>
      <view class="row grid"><button v-for="(label, i) in labels" :id="`param${i}`" :key="label" :class="{ chosen: parameter === i }" @tap="action('param', i)">{{ label }}</button></view>
      <view class="row"><button v-for="(label, i) in shapeNames" :id="`shape${i}`" :key="label" :class="{ chosen: shape === i }" @tap="action('shape', i)">{{ label }}</button><button id="blend" @tap="action('blend')">{{ blend }}</button></view>
    </view>
    <view v-else-if="pane === 1">
      <view class="row"><button id="back" @tap="action('step', -1)">前一帧</button><button id="key" class="accent" :disabled="first" @tap="action('key')">{{ first ? '初始帧' : keyed ? '删除关键帧' : '加关键帧' }}</button><button id="forward" @tap="action('step', 1)">后一帧</button></view>
      <view class="row"><button id="prev" @tap="action('prev')">上个关键帧</button><button id="ease" @tap="action('ease')">{{ ease }}</button><button id="next" @tap="action('next')">下个关键帧</button></view>
      <view class="row"><button id="left" :disabled="!keyed || first" @tap="action('move', -1)">左移关键帧</button><button id="right" :disabled="!keyed || first" @tap="action('move', 1)">右移关键帧</button></view>
      <view class="row"><button id="start" @tap="action('start')">设为起点</button><button id="end" @tap="action('end')">设为终点</button><button id="loop" @tap="action('loop')">{{ loop ? '循环' : '单次' }}</button></view>
      <view class="caption">青色条为发射区间，白点为关键帧。改参数会在当前帧写入，已发出的粒子沿原轨迹运动。</view>
    </view>
    <view v-else-if="pane === 2">
      <view class="readout"><text id="node" class="subject">{{ nodeName }}</text><text class="clock">{{ connection ? `来源：${connection}` : '拖动节点 · 点右侧接输出' }}</text></view>
      <canvas id="graph" class="graph" type="2d" :disable-scroll="true" @touchstart="handle('graph', 'start', $event)" @touchmove.stop="handle('graph', 'move', $event)" @touchend="handle('graph', 'end', $event)" @touchcancel="handle('graph', 'cancel', $event)" />
      <view v-if="ports.length" class="row"><button v-for="(port, i) in ports" :id="`port${i}`" :key="port" @tap="editNode('port', i)">接入 {{ port }}</button></view>
      <view v-else-if="constant === '颜色' && !connection" class="row swatches"><button v-for="(color, i) in swatches" :id="`color${i}`" :key="color" :style="`background-color:${color}`" @tap="editNode('color', i)">{{ colors[i] }}</button></view>
      <view v-else-if="constant === '数值' && !connection" class="row"><button id="lower" @tap="editNode('number', -1)">数值 −0.1</button><button id="higher" @tap="editNode('number', 1)">数值 +0.1</button></view>
      <view class="row"><button id="select" @tap="editNode('select')">下个节点</button><button id="wire" class="accent" @tap="editNode('wire')">{{ connection ? '取消连线' : '开始连线' }}</button><button id="removeNode" class="warn" @tap="editNode('remove')">删除节点</button></view>
      <view class="row"><button id="kind" @tap="editNode('kind')">类型 · {{ addLabel }} ›</button><button id="add" @tap="editNode('add')">新增节点</button></view>
      <view class="caption">选来源后点开始连线，再点运算节点并选择端口。替换连线后才能删除被引用的节点。</view>
    </view>
    <view v-else>
      <view class="readout">{{ status }}</view>
      <view class="row"><button id="copy" @tap="action('copy')">复制层</button><button id="raise" @tap="action('raise')">上移层</button><button id="enable" @tap="action('enable')">{{ enabled ? '隐藏层' : '显示层' }}</button><button id="remove" class="warn" @tap="action('remove')">删除层</button></view>
      <view class="row"><button id="save" @tap="action('save')">存本机</button><button id="read" @tap="action('read')">读本机</button><button id="export" class="accent" @tap="action('export')">导出 JSON</button></view>
      <view class="row"><input class="code" :maxlength="1048576" placeholder="粘贴特效 JSON" @input="paste"><button id="import" @tap="action('import')">导入</button></view>
      <view class="row"><button id="seed" @tap="action('seed')">更换随机种子</button><button id="example" @tap="action('example')">恢复示例</button></view>
    </view>
    <view id="notice" class="caption">{{ notice }}</view>
    <text v-if="exported && pane === 3" class="json" user-select>{{ exported }}</text>
  </view>
</template>

<style src="../showcase/studio.css"></style>

<style>
.stage-box { position: relative; margin: 8px 0; }
.screen { display: block; width: 100%; height: 431.25rpx; }
.anchor { position: absolute; width: 12px; height: 12px; margin: -7px; border: 1px solid #fff; border-radius: 50%; }
.rail { position: relative; height: 32px; }
.line, .band, .mark, .head { position: absolute; }
.line, .band { top: 13px; left: 0; width: 100%; height: 7px; background: #21324f; }
.band { background: #237d7e; }
.mark { top: 12px; width: 9px; height: 9px; margin-left: -4px; background: #dbfcff; border-radius: 5px; }
.head { top: 3px; width: 4px; height: 26px; margin-left: -2px; background: #ffcc80; border-radius: 2px; }
.transport { margin-top: 0; }
.row button[disabled] { color: #8796af; background: #192943; }
.grid { flex-wrap: wrap; }
.grid button { flex: 1 0 30%; }
.value { width: 53%; font-size: 16px; text-align: center; }
.swatches button { font-weight: 600; line-height: 34px; color: #060b1c; }
.graph { display: block; width: 100%; height: 301.875rpx; margin-top: 5px; }
.code { box-sizing: border-box; width: 68%; height: 40px; padding: 0 10px; font-size: 13px; background: #21324f; border-radius: 7px; }
.json { display: block; margin-top: 8px; font-size: 12px; word-break: break-all; }
</style>
