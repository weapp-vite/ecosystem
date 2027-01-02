<script setup lang="ts">
import type { Cell, LevelAnimation, LevelBinding, LevelCollider, LevelTrigger } from '@wevu/pixijs/world'
import type { BoardPhase, BoardView } from './board'
import { createGameLevel, createLevelEditor, readLdtkMap, readTiledMap } from '@wevu/pixijs/world'
import { ref } from 'wevu'
import { previewKey, saveKey, useBoard } from './board'
import { islands } from './islands'

definePageJson({ navigationBarTitleText: '关卡工坊', navigationBarBackgroundColor: '#10192f', navigationBarTextStyle: 'white' })
const colliders = ['无', '方障碍', '圆障碍', '方感应', '圆感应']
const motionNames = ['静止', '漂浮', '旋转', '呼吸', '关键帧']
const triggerNames = ['点击', '进入', '抵达']
const tabs = ['模型', '地图', '碰撞', '动效', '事件', '项目']
const animations: LevelAnimation[] = ['none', 'float', 'spin', 'pulse', 'keys']
const triggers: LevelTrigger[] = ['tap', 'enter', 'arrive']
const actions: LevelBinding['action'][] = ['emit', 'play', 'collect', 'open']
const actionNames = ['通知', '播放动画', '收集', '开门']
const terrain = ['草地', '沙地', '水域']
const weights = [1, 3, 0]
const tab = ref(1)
const layer = ref(-1)
const layerCount = ref(0)
const layerName = ref('')
const layerVisible = ref(true)
const orientation = ref('')
const tile = ref(6)
const tileNames = ['青草', '嫩草', '沙地', '深水', '岩石', '浅水', '花丛', '石径']
const tileName = ref('')
const resetMap = ref(false)
const brush = ref(0)
const template = ref(0)
const palette = ref<string[]>([])
const selected = ref('')
const meta = ref('')
const tip = ref('')
const size = ref('')
const eventName = ref('')
const body = ref(0)
const motion = ref(0)
const trigger = ref(-1)
const action = ref(-1)
const hero = ref(false)
const canUndo = ref(false)
const canRedo = ref(false)
const output = ref('')
const animating = ref(false)
const adding = ref(false)
const editor = createLevelEditor(islands())
let active = editor.asset
let preview: Cell | undefined
let offset: Cell | undefined
let line: Cell[] = []
let raw = ''
let revision = 0
let pendingName = ''
let board: ReturnType<typeof useBoard>

function refresh() {
  const { asset, traits, prefab, selected: o } = editor
  const { binding, animation, collider } = traits
  if (asset !== active) {
    active = asset
    board.replace(createGameLevel(active))
    output.value = ''
  }
  const map = asset.map
  orientation.value = map?.orientation ?? 'perspective'
  layerCount.value = map?.layers.length ?? 0
  if (layer.value >= layerCount.value) {
    layer.value = -1
  }
  const activeLayer = map?.layers[layer.value]
  layerName.value = activeLayer ? `${layer.value + 1} / ${layerCount.value}  ${activeLayer.name || '未命名图层'}` : '通行代价 · 红叉为阻挡'
  layerVisible.value = activeLayer?.visible !== false
  tileName.value = tile.value < 0 ? '橡皮擦' : `${tileNames[tile.value % tileNames.length]} · ${tile.value}`
  selected.value = `${prefab.name}  /  ${o.x}, ${o.y}`
  meta.value = `${asset.columns} × ${asset.rows}  ·  ${asset.objects.length} 个实例`
  hero.value = o.id === asset.player
  palette.value = asset.prefabs.map(p => p.name)
  if (!adding.value) {
    template.value = asset.prefabs.indexOf(prefab)
  }
  body.value = !collider ? 0 : (collider.mode === 'sensor' ? 3 : 1) + Number(collider.shape === 'circle')
  size.value = !collider ? '无碰撞体' : collider.shape === 'box' ? `宽 ${collider.width} × 高 ${collider.height} 格` : `半径 ${collider.radius} 格`
  motion.value = animations.indexOf(animation)
  trigger.value = binding ? triggers.indexOf(binding.when) : -1
  action.value = binding ? actions.indexOf(binding.action) : -1
  pendingName = eventName.value = binding?.name ?? ''
  canUndo.value = editor.canUndo
  canRedo.value = editor.canRedo
  board.draw()
}
function run(change: () => void) {
  revision++
  tip.value = ''
  try {
    change()
  }
  catch (err) {
    tip.value = String(err)
  }
  refresh()
}
function resetDrag() {
  offset = preview = undefined
  line = []
}
function gesture(phase: BoardPhase, x: number, y: number, view: BoardView) {
  if (phase === 'cancel') {
    resetDrag()
    return
  }
  const point = view.ground(x, y)
  if (!point) {
    resetDrag()
    return
  }
  const { asset } = editor
  const cell = { x: Math.round(point.x), y: Math.round(point.y) }
  if (phase === 'start') {
    resetDrag()
    revision++
    tip.value = ''
    if (tab.value !== 1 && !adding.value) {
      const id = view.pick(x, y) ?? asset.objects.find(o => o.x === cell.x && o.y === cell.y)?.id
      if (!id) {
        tip.value = '先按住模型，再拖到目标格。'
        return
      }
      editor.select(id)
      offset = { x: point.x - editor.selected.x, y: point.y - editor.selected.y }
      refresh()
    }
  }
  if (offset) {
    cell.x = Math.round(point.x - offset.x)
    cell.y = Math.round(point.y - offset.y)
  }
  const inside = cell.x >= 0 && cell.y >= 0 && cell.x < asset.columns && cell.y < asset.rows
  if (tab.value === 1 && inside) {
    const last = line[line.length - 1]
    if (!last) {
      line.push(cell)
    }
    else {
      const dx = cell.x - last.x
      const dy = cell.y - last.y
      const count = Math.max(Math.abs(dx), Math.abs(dy))
      for (let i = 1; i <= count; i++) {
        line.push({ x: last.x + Math.round(dx * i / count), y: last.y + Math.round(dy * i / count) })
      }
    }
  }
  else if (offset || adding.value) {
    preview = inside ? cell : undefined
  }
  if (phase === 'end') {
    const stroke = line
    const target = preview
    resetDrag()
    run(() => {
      if (stroke.length) {
        if (layer.value === -1) {
          editor.paint(stroke, weights[brush.value]!)
        }
        else {
          editor.paintTiles(layer.value, stroke, tile.value)
        }
      }
      else if (target && adding.value) {
        editor.spawn(asset.prefabs[template.value]!.id, target)
        adding.value = false
      }
      else if (target) {
        editor.move(target)
      }
    })
  }
}
function collider(value: number) {
  const mode = value > 2 ? 'sensor' : 'solid'
  const area: LevelCollider | null = !value ? null : value % 2 ? { mode, shape: 'box', width: 1, height: 1 } : { mode, shape: 'circle', radius: 1 }
  editor.configure({ collider: area })
}
function resize(axis: number) {
  const area = editor.traits.collider
  if (area) {
    const sign = Math.sign(axis)
    const field = Math.abs(axis) === 1 ? 'width' : 'height'
    editor.configure({ collider: area.shape === 'circle' ? { ...area, radius: area.radius + sign * 0.5 } : { ...area, [field]: area[field] + sign * 2 } })
  }
}
function bind(when: number, act: number) {
  if (act === 3) {
    when = 0
  }
  editor.configure({ binding: { when: triggers[when]!, action: actions[act]!, name: pendingName.trim() || actionNames[act]! } })
}
function make(model?: unknown) {
  const n = editor.asset.prefabs.length + 1
  let i = n
  while (editor.asset.prefabs.some(p => p.id === `model-${i}`)) {
    i++
  }
  if (model !== undefined) {
    editor.makePrefab(`model-${i}`, `模型 ${i}`, model as typeof editor.prefab.model)
  }
  else {
    editor.makePrefab(`model-${i}`, `${editor.prefab.name.slice(0, 28)} ${i}`)
  }
  tip.value = '已另存为预制件。点“放置”添加独立实例。'
}
function edit(command: string, i = 0) {
  resetDrag()
  adding.value = false
  run(() => {
    switch (command) {
      case 'tab':
        if (tab.value === 5 && i !== 5) {
          raw = ''
        }
        tab.value = i
        break
      case 'undo':
        editor.undo()
        break
      case 'redo':
        editor.redo()
        break
      case 'next': {
        const list = editor.asset.objects
        editor.select(list[(list.indexOf(editor.selected) + 1) % list.length]!.id)
        break
      }
      case 'place':
        template.value = i
        adding.value = true
        break
      case 'make':
        make()
        break
      case 'remove':
        editor.remove()
        break
      case 'layout':
        editor.setGeometry(i === 0 ? { orientation: 'orthogonal', tileWidth: 32, tileHeight: 32 } : { orientation: 'isometric', tileWidth: 48, tileHeight: 24 })
        break
      case 'layer':
        layer.value = (layer.value + 1 + i + layerCount.value + 1) % (layerCount.value + 1) - 1
        break
      case 'show':
        editor.setLayerVisible(layer.value, !layerVisible.value)
        break
      case 'newLayer':
        layer.value = editor.addLayer(`装饰 ${layerCount.value + 1}`)
        break
      case 'tile':
        tile.value = (tile.value + 1 + i + tileNames.length + 1) % (tileNames.length + 1) - 1
        break
      case 'clear':
        tile.value = -1
        break
      case 'resetMap':
        resetMap.value = !resetMap.value
        break
      case 'terrain':
        brush.value = i
        break
      case 'body':
        collider(i)
        break
      case 'size':
        resize(i)
        break
      case 'motion':
        editor.configure({ animation: animations[i]! })
        break
      case 'animate':
        animating.value = !animating.value
        board.play(animating.value)
        break
      case 'trigger':
        bind(i, Math.max(0, action.value))
        break
      case 'action':
        bind(Math.max(0, trigger.value), i)
        break
      case 'unbind':
        editor.configure({ binding: null })
        break
      case 'patrol':
        wx.navigateTo({ url: '/world/patrol', fail: e => tip.value = e.errMsg })
        break
      case 'save':
      case 'play': {
        const data = editor.exportScene()
        const key = command === 'save' ? saveKey : previewKey
        wx.setStorageSync(key, data)
        if (wx.getStorageSync(key) !== data) {
          throw new Error('关卡写入失败，请先导出 JSON')
        }
        if (command === 'play') {
          wx.navigateTo({ url: '/world/play?preview=1', fail: e => tip.value = e.errMsg })
        }
        else {
          tip.value = '已保存到本机，可从项目中读取。'
        }
        break
      }
      case 'read':
        editor.importScene(wx.getStorageSync(saveKey))
        tip.value = '已读取本机项目。'
        break
      case 'export': {
        output.value = editor.exportScene()
        const token = revision
        function report(message: string) {
          if (token === revision) {
            tip.value = message
          }
        }
        wx.setClipboardData({
          data: output.value,
          success: () => report('已复制，保存为 level.json 即可导入 Wevu。'),
          fail: () => report('请长按下方文本复制 JSON。'),
        })
        break
      }
      case 'model': {
        const data = raw || wx.getStorageSync('wevu.graphics.spatial.v1')
        if (!data || data.length > 1048576) {
          throw new RangeError('请先粘贴有效的 3D 模型 JSON')
        }
        make(JSON.parse(data))
        break
      }
      case 'import': {
        if (raw.length > 1048576) {
          throw new RangeError('文件超过 1 Mi 字符')
        }
        const data = JSON.parse(raw)
        if (data?.kind === 'wevu-level') {
          editor.importScene(data)
          tip.value = '已导入关卡。'
        }
        else {
          const map = data?.levels || data?.layerInstances ? readLdtkMap(data) : readTiledMap(data)
          editor.importMap(map, resetMap.value)
          tip.value = `已导入 ${map.layers.length} 层与通行代价。`
          resetMap.value = false
        }
        break
      }
      case 'example':
        editor.importScene(islands(i === 1))
        layer.value = -1
        raw = ''
        tab.value = 1
        break
    }
  })
}
function paste(e: { detail: { value: string } }) {
  raw = e.detail.value
}
function nameEvent(e: { detail: { value: string } }) {
  pendingName = e.detail.value
}
board = useBoard(createGameLevel(active), gesture, () => ({ selected: editor.selected.id, showCollision: tab.value === 1 && layer.value < 0, preview: adding.value ? undefined : preview, brush: adding.value && preview ? [preview] : line }))
const { handle, failure, load } = board
refresh()
</script>

<template>
  <view class="desk">
    <view class="bar"><text class="kicker subject">潮汐驿站 / 地图工坊</text><text class="clock">{{ meta }}</text></view>
    <canvas id="board" class="board world-board" type="webgl" :disable-scroll="true" @touchstart="handle('start', $event)" @touchmove.stop="handle('move', $event)" @touchend="handle('end', $event)" @touchcancel="handle('cancel', $event)" />
    <view v-if="failure" class="row"><text>{{ failure }}</text><button @tap="load">重试</button></view>
    <view class="bar"><text id="selected" class="subject title">{{ selected }}</text><text class="clock">{{ size }}</text></view>
    <view class="row">
      <button id="undo" :disabled="!canUndo" @tap="edit('undo')">撤销</button><button id="redo" :disabled="!canRedo" @tap="edit('redo')">重做</button>
      <button id="save" @tap="edit('save')">保存</button><button id="patrol" @tap="edit('patrol')">AI 巡逻</button><button id="play" class="accent" @tap="edit('play')">试玩</button>
    </view>
    <view class="row"><button v-for="(label, i) in tabs" :id="`tab${i}`" :key="label" :class="{ chosen: tab === i }" @tap="edit('tab', i)">{{ label }}</button></view>
    <view v-if="tab === 0">
      <view class="row">
        <button id="next" @tap="edit('next')">下一实例</button><button id="make" @tap="edit('make')">存为预制件</button>
        <button id="remove" class="warn" :disabled="hero" @tap="edit('remove')">删除</button>
      </view>
      <view class="caption">{{ adding ? '点目标格放置。点“模型”取消。' : '按住模型拖动，松手吸附。选一个预制件放置：' }}</view>
      <view class="row palette"><button v-for="(name, i) in palette" :id="`place${i}`" :key="i" :class="{ chosen: adding && i === template }" @tap="edit('place', i)">{{ name }}</button></view>
    </view>
    <view v-else-if="tab === 1">
      <view class="row">
        <button id="ortho" :class="{ chosen: orientation === 'orthogonal' }" @tap="edit('layout', 0)">正交 1:1</button>
        <button id="iso" :class="{ chosen: orientation === 'isometric' }" @tap="edit('layout', 1)">等距 2:1</button>
        <button id="newLayer" :disabled="layerCount >= 16" @tap="edit('newLayer')">新增图层</button>
      </view>
      <view class="readout"><text id="layerName" class="subject">{{ layerName }}</text><text class="clock">{{ layerCount }} 层 + 通行</text></view>
      <view class="row">
        <button id="prevLayer" :disabled="!layerCount" @tap="edit('layer', -1)">上一层</button>
        <button id="nextLayer" :disabled="!layerCount" @tap="edit('layer', 1)">下一层</button>
        <button id="showLayer" :disabled="layer < 0" @tap="edit('show')">{{ layer < 0 ? '通行层' : layerVisible ? '隐藏图层' : '显示图层' }}</button>
      </view>
      <view v-if="layer < 0" class="row"><button v-for="(label, i) in terrain" :id="`paint${i}`" :key="label" :class="{ chosen: brush === i }" @tap="edit('terrain', i)">{{ label }}</button></view>
      <view v-else class="row"><button id="prevTile" @tap="edit('tile', -1)">上一块</button><button id="nextTile" class="chosen" @tap="edit('tile', 1)">{{ tileName }} ›</button><button id="erase" @tap="edit('clear')">擦除</button></view>
      <view class="caption">{{ layer < 0 ? '拖动绘制代价：草地 1，沙地 3，水域禁行。不修改画面图层。' : '直接涂抹选中层。擦除可露出下层，显隐不影响寻路。' }}</view>
    </view>
    <view v-else-if="tab === 2">
      <view v-if="hero" class="caption">巡游员按格心寻路。点其他模型设置阻挡或触发区。</view>
      <view v-else>
        <view class="row"><button v-for="(label, i) in colliders" :id="`body${i}`" :key="label" :class="{ chosen: body === i }" @tap="edit('body', i)">{{ label }}</button></view>
        <view v-if="body" class="row"><button @tap="edit('size', -1)">{{ body % 2 ? '宽 −' : '半径 −' }}</button><button id="grow" @tap="edit('size', 1)">{{ body % 2 ? '宽 +' : '半径 +' }}</button><button v-if="body % 2" @tap="edit('size', -2)">高 −</button><button v-if="body % 2" @tap="edit('size', 2)">高 +</button></view>
        <view class="caption">红格阻挡路线，黄格可通行。按格心计算覆盖范围。</view>
      </view>
    </view>
    <view v-else-if="tab === 3">
      <view class="row"><button v-for="(label, i) in motionNames" :id="`motion${i}`" :key="label" :class="{ chosen: motion === i }" @tap="edit('motion', i)">{{ label }}</button></view>
      <view class="row"><button id="animate" @tap="edit('animate')">{{ animating ? '暂停预览' : '预览动画' }}</button></view>
      <view class="caption">关键帧来自模型轨道。绑定播放事件后，需在试玩里触发。</view>
    </view>
    <view v-else-if="tab === 4">
      <view class="row"><button v-for="(label, i) in triggerNames" :id="`when${i}`" :key="label" :class="{ chosen: trigger === i }" @tap="edit('trigger', i)">{{ label }}</button><button @tap="edit('unbind')">解绑</button></view>
      <view class="row"><button v-for="(label, i) in actionNames" :id="`act${i}`" :key="label" :class="{ chosen: action === i }" @tap="edit('action', i)">{{ label }}</button></view>
      <view v-if="action >= 0" class="row"><input class="binding" :value="eventName" :maxlength="40" placeholder="项目事件名" @input="nameEvent"><button id="rename" @tap="edit('action', action)">应用名称</button></view>
      <view class="caption">阻挡物请用点击。进入按覆盖格触发，抵达只在路径终点触发。</view>
    </view>
    <view v-else>
      <view class="row"><button id="read" @tap="edit('read')">读取存档</button><button id="export" class="accent" @tap="edit('export')">导出 JSON</button></view>
      <view class="row"><button id="tiled" @tap="edit('example', 0)">Tiled · 港湾</button><button id="ldtk" @tap="edit('example', 1)">LDtk · 礁岛</button></view>
      <textarea id="project" class="json" :maxlength="-1" placeholder="粘贴关卡、Tiled / LDtk 地图或 3D 编辑器模型 JSON" @input="paste" />
      <view class="row"><button id="import" @tap="edit('import')">导入关卡 / 地图</button><button id="model" @tap="edit('model')">替换为 3D 模型</button></view>
      <view class="row"><button id="mode" @tap="edit('resetMap')">{{ resetMap ? '地图导入：仅保留主角' : '地图导入：保留全部实例' }}</button></view>
      <view class="caption">地图保留图层与碰撞，画面使用示例图集。小地图可切换到仅保留主角。未粘贴时，替换模型读取 3D 编辑器存档。</view>
    </view>
    <view id="tip" class="readout">{{ tip }}</view>
    <text v-if="output && tab === 5" class="json export" user-select>{{ output }}</text>
  </view>
</template>

<style src="../showcase/studio.css"></style>

<style>
.world-board { height: 460rpx; }
.row button[disabled] { color: #889bb7; background: #192943; }
.palette { flex-wrap: wrap; }
.palette button { flex: 1 0 28%; overflow: hidden; text-overflow: ellipsis; }
.json, .binding { box-sizing: border-box; padding: 8px; font-size: 13px; background: #182743; border-radius: 6px; }
.binding { width: 67%; height: 40px; }
.json { width: 100%; height: 68px; margin-top: 8px; line-height: 18px; }
.export { display: block; height: auto; word-break: break-all; }
</style>
