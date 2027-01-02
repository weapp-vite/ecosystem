<script setup lang="ts">
import { onHide, onReady, onShow, onUnload, ref } from 'wevu'
import { canvasTouch } from '../../src/engines/canvasTouch'
import { useCanvasBounds } from '../canvasBounds'
import { frameDrivers } from '../scheduling'
import { senses, watchEditor } from './inspector'
import { drawMap, height, width } from './map'
import { columns, createMission, formations, rows, title } from './scenario'
import watch from './watch.json'

definePageJson({
  navigationBarTitleText: '月隙哨所 · 守卫 AI',
  navigationBarBackgroundColor: '#10192f',
  navigationBarTextStyle: 'white',
})
const key = 'wevu.graphics.watch.v1'
const inspect = watchEditor(watch)
const { editor } = inspect
let game = createMission(editor.project)
const guards = [1, 2, 3]
const tabs = ['行动', '感知', '行为树', '转移', '项目']
const presets = ['横队', '楔队', '纵队']
const pane = ref(0)
const focus = ref(0)
const view = ref(inspect.model())
const state = ref('')
const target = ref('')
const leaf = ref('')
const clock = ref('')
const timeline = ref<string[]>([])
const notice = ref('')
const hidden = ref(false)
const formation = ref(-1)
const failure = ref('')
const ended = ref('')
const running = ref(false)
const exported = ref('')
const bounds = useCanvasBounds('#stage')
let raw = ''
let ctx: CanvasRenderingContext2D | undefined
let canvas: WechatMiniprogram.Canvas | undefined
let ready = false
let shown = true
let generation = 0
let cancel: (() => void) | undefined
let revision = 0
function refresh() {
  const index = focus.value
  const a = game.agents[index]!
  const brain = game.brains[index]!
  const t = a.contact
  state.value = `G${index + 1} · ${title(brain.state)} / ${title(a.doing)} · 电量 ${Math.round(a.battery)}%`
  leaf.value = brain.leaf ?? ''
  clock.value = `${(game.step * 0.05).toFixed(1)}s · 中断 ${brain.interruptions}`
  target.value = t
    ? `${t.id === 'player' ? '玩家' : '信标'} · ${t.visible ? '视野内' : `记忆 ${t.age.toFixed(1)}s`} · 威胁 ${t.threat.toFixed(1)}`
    : '未锁定目标'
  hidden.value = game.hidden
  formation.value = game.order ? formations.indexOf(game.order) : -1
  ended.value = game.outcome === 'caught' ? '已被拦截，点重开再试。' : game.outcome === 'arrived' ? '穿越成功，已抵达出口。' : ''
  if (timeline.value[0] !== game.events[0]) {
    timeline.value = game.events.slice()
  }
  if (ctx) {
    drawMap(ctx, game, index)
  }
}
function pause() {
  cancel?.()
  cancel = undefined
  running.value = false
}
function play() {
  if (!canvas || running.value || game.outcome) {
    return
  }
  running.value = true
  let previous: number | undefined
  let pending = 0
  cancel = frameDrivers(canvas, Date.now)[0]!.start((stamp) => {
    const now = stamp ?? Date.now()
    pending += Math.min(200, Math.max(0, now - (previous ?? now)))
    previous = now
    if (pending < 50) {
      return
    }
    while (pending >= 50) {
      pending -= 50
      game.tick()
    }
    if (game.outcome) {
      pause()
    }
    refresh()
  })
}
function load() {
  if (!ready || !shown || canvas) {
    return
  }
  const id = ++generation
  wx.createSelectorQuery()
    .select('#stage')
    .fields({ node: true, size: true, rect: true })
    .exec(([box]) => {
      if (id !== generation) {
        return
      }
      try {
        if (!box?.node || !box.width || !box.height) {
          throw new Error('无法获取画布')
        }
        bounds.attach(box)
        box.node.width = width * 2
        box.node.height = height * 2
        const context = box.node.getContext('2d')
        if (!context) {
          throw new Error('需要 Canvas 2D')
        }
        ctx = context
        canvas = box.node
        failure.value = ''
        refresh()
      }
      catch (e) {
        canvas = ctx = undefined
        failure.value = String(e)
      }
    })
}
function hide() {
  shown = false
  generation++
  revision++
  pause()
  canvas = ctx = undefined
}
function travel(event: Parameters<typeof canvasTouch>[1]) {
  const box = bounds.current
  const p = canvasTouch('start', event, undefined)
  if (!box || !p || game.outcome) {
    return
  }
  const x = Math.floor(((p.x ?? p.clientX! - box.left) * columns) / box.width)
  const y = Math.floor(((p.y ?? p.clientY! - box.top) * rows) / box.height)
  if (!game.move({ x, y })) {
    notice.value = '这里不可通行，请点亮色地砖。'
    return
  }
  notice.value = ''
  refresh()
  play()
}
function action(cmd: string, i = 0) {
  notice.value = ''
  const rev = ++revision
  const old = editor.project
  try {
    switch (cmd) {
      case 'pause':
        if (running.value) {
          pause()
        }
        else { play() }
        break
      case 'step':
        pause()
        game.tick()
        break
      case 'reset':
        pause()
        game.dispose()
        game = createMission(editor.project)
        game.tick()
        break
      case 'focus':
        focus.value = i
        break
      case 'tab':
        pane.value = i
        if (i > 0) {
          pause()
        }
        break
      case 'hide':
        game.hide()
        game.tick()
        break
      case 'beacon':
        if (!game.beacon(focus.value)) {
          notice.value = '前方没有空地，请稍后再试。'
        }
        game.tick()
        break
      case 'anger':
        game.provoke()
        game.tick()
        break
      case 'hurt':
        game.weaken(focus.value)
        game.tick()
        break
      case 'rally':
        if (!game.rally(i < 0 ? undefined : formations[i])) {
          notice.value = '队形被遮挡，原指令不变。'
        }
        game.tick()
        break
      case 'save': {
        const data = editor.exportScene()
        wx.setStorageSync(key, data)
        if (wx.getStorageSync(key) !== data) {
          throw new Error('本机存储不可用')
        }
        notice.value = '已保存本机行为配置。'
        break
      }
      case 'read':
        editor.importScene(wx.getStorageSync(key))
        break
      case 'import':
        editor.importScene(raw)
        break
      case 'sample':
        editor.importScene(watch)
        break
      case 'copy': {
        exported.value = editor.exportScene()
        wx.setClipboardData({
          data: exported.value,
          success() {
            if (rev === revision) {
              notice.value = '已复制，可保存为 brain.json。'
            }
          },
          fail() {
            if (rev === revision) {
              notice.value = '请长按下方文本复制。'
            }
          },
        })
        break
      }
      default:
        inspect.edit(cmd, i)
    }
    if (old !== editor.project) {
      pause()
      exported.value = ''
      if (game.outcome) {
        game.dispose()
        game = createMission(editor.project)
      }
      else {
        game.configure(editor.project)
      }
      game.tick()
      notice.value = '已应用到三名守卫，决策从初始状态重启。'
    }
    view.value = inspect.model()
    refresh()
  }
  catch (e) {
    notice.value = `未更改：${String(e)}`
  }
}
function paste(e: { detail: { value: string } }) {
  raw = e.detail.value
}
onReady(() => {
  game.tick()
  refresh()
  ready = true
  wx.nextTick(load)
})
onShow(() => {
  shown = true
  load()
})
onHide(hide)
onUnload(() => {
  hide()
  game.dispose()
})
</script>

<template>
  <view class="desk">
    <view class="bar status"><text id="state" class="kicker subject">{{ state }}</text><text class="clock">{{ clock }}</text></view>
    <canvas id="stage" class="map" type="2d" :disable-scroll="true" @touchstart="travel" />
    <view v-if="failure" class="row"><text>{{ failure }}</text><button id="retry" @tap="load">重试</button></view>
    <view class="bar"><text class="clock">{{ target }}</text><text class="kicker">{{ leaf || '等待' }}</text></view>
    <view class="row library"><button id="run" class="accent" :disabled="ended !== ''" @tap="action('pause')">{{ running ? '暂停' : '运行' }}</button><button id="step" :disabled="ended !== ''" @tap="action('step')">单步</button><button id="reset" @tap="action('reset')">重开</button><button v-for="n in guards" :id="`unit${n}`" :key="n" :class="{ chosen: focus === n - 1 }" @tap="action('focus', n - 1)">G{{ n }}</button></view>
    <view class="row"><button v-for="(t, i) in tabs" :id="`tab${i}`" :key="t" :class="{ chosen: pane === i }" @tap="action('tab', i)">{{ t }}</button></view>
    <view v-if="pane === 0">
      <view class="row"><button id="hide" :class="{ chosen: hidden }" @tap="action('hide')">{{ hidden ? '现身' : '隐身' }}</button><button id="lure" @tap="action('beacon')">放信标</button><button id="anger" @tap="action('anger')">挑衅</button><button id="hurt" @tap="action('hurt')">低电量</button></view>
      <view class="row"><button v-for="(label, i) in presets" :id="`team${i}`" :key="label" :class="{ chosen: formation === i }" @tap="action('rally', i)">{{ label }}</button><button id="cancel" @tap="action('rally', -1)">解散</button></view>
    </view>
    <view v-else-if="pane === 1">
      <view class="row library"><button v-for="(t, i) in senses" :id="`sense${i}`" :key="t" :class="{ chosen: view.field === i }" @tap="action('field', i)">{{ t }}</button></view>
      <view class="row"><button id="less" @tap="action('tune', -1)">−</button><text class="value">{{ senses[view.field] }} · {{ view.value }}</text><button id="more" @tap="action('tune', 1)">＋</button></view>
    </view>
    <view v-else-if="pane === 2">
      <view class="row library"><button id="prev" @tap="action('branch', -1)">上一状态</button><text>{{ view.stateName }}</text><button id="next" @tap="action('branch', 1)">下一状态</button></view>
      <view class="row library"><button id="dec" @tap="action('change', -1)">上一项</button><text class="value">{{ view.nodeName }}</text><button id="inc" @tap="action('change', 1)">下一项</button></view>
      <view class="row library"><button id="up" :disabled="!view.canRaise" @tap="action('shift', -1)">提高优先级</button><button id="down" :disabled="!view.canLower" @tap="action('shift', 1)">降低优先级</button></view>
      <view v-for="(item, i) in view.nodes" :id="`node${i}`" :key="item.id" class="node" :class="{ selected: i === view.selected }" :style="item.offset" @tap="action('node', i)"><text>{{ item.text }}</text><text class="clock">{{ item.id === leaf ? '执行 · ' : '' }}{{ item.id }}</text></view>
    </view>
    <view v-else-if="pane === 3">
      <view class="row library"><button id="prevLink" @tap="action('link', -1)">上一条</button><text class="value">{{ view.link }}</text><button id="nextLink" @tap="action('link', 1)">下一条</button></view>
      <view v-if="view.hasLink">
        <view class="row library"><button id="from" @tap="action('from', 1)">换来源</button><button id="rule" @tap="action('rule', 1)">若 {{ view.test }}</button><button id="to" @tap="action('to', 1)">换去向</button></view>
        <view class="row library"><button id="sooner" @tap="action('delay', -1)">−</button><text class="value">最短驻留 {{ view.after }} 秒</text><button id="later" @tap="action('delay', 1)">＋</button></view>
      </view>
      <view class="row library"><button id="promote" :disabled="!view.prev" @tap="action('priority', -1)">上移</button><button id="demote" :disabled="!view.next" @tap="action('priority', 1)">下移</button><button id="add" @tap="action('add')">添加</button><button id="delete" :disabled="!view.hasLink" @tap="action('delete')">删除</button></view>
    </view>
    <view v-else>
      <view class="row"><button id="save" @tap="action('save')">保存</button><button id="read" @tap="action('read')">读取</button><button id="sample" @tap="action('sample')">还原示例</button></view>
      <view class="row"><input class="raw" placeholder="粘贴行为 JSON" :maxlength="65536" @input="paste"><button id="import" @tap="action('import')">导入</button></view>
      <view class="row"><button id="copy" @tap="action('copy')">复制行为 JSON</button></view>
    </view>
    <view v-if="pane !== 0" class="row library"><button id="undo" :disabled="!view.undo" @tap="action('undo')">撤销</button><button id="redo" :disabled="!view.redo" @tap="action('redo')">重做</button></view>
    <view class="caption">{{ ended || notice || (pane === 0 ? '点地砖前往右上出口，避开视锥。白圈标出选中守卫，短线数量是编号。' : pane === 2 ? '点节点后用上一项、下一项更改；选择节点从上到下尝试。' : '编辑会重新加载三名守卫的决策。') }}</view>
    <view v-for="(line, i) in timeline" :key="i" class="event">{{ line }}</view>
    <text v-if="pane === 4 && exported" class="json" user-select>{{ exported }}</text>
  </view>
</template>

<style src="../showcase/studio.css"></style>

<style>
.status { height: 20px; }
.map { display: block; width: 100%; height: 460rpx; margin: 9px 0; }
.value { width: 48%; font-size: 13px; text-align: center; }
.row button[disabled] { color: #90a4bf; background: #192943; }
.node { display: flex; align-items: center; justify-content: space-between; padding: 0 9px; margin-top: 4px; font-size: 13px; line-height: 32px; color: #dce9ff; background: #1a2946; border-left: 3px solid #435b7b; }
.selected { color: #83ffdb; background: #163b46; border-left-color: #7ee6cf; }
.event { margin-top: 6px; font-size: 12px; color: #95bfce; }
.raw { box-sizing: border-box; width: 68%; height: 40px; padding: 0 10px; font-size: 13px; background: #21324f; border-radius: 7px; }
.json { display: block; margin-top: 6px; font-size: 12px; word-break: break-all; }
</style>
