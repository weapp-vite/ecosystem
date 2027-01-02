<script setup lang="ts">
import { onHide, onReady, onShow, onUnload, ref } from 'wevu'
import { frameDrivers } from '../scheduling'
import { drawPinball } from './draw'
import { createPinball } from './pinball'

definePageJson({
  navigationBarTitleText: '星港弹珠 · 调试台',
  navigationBarBackgroundColor: '#10192f',
  navigationBarTextStyle: 'white',
})
const tabs = ['场景树', '属性', '碰撞', '资源', '性能']
const tab = ref(1)
const feedback = ref('')
const fault = ref('')
const draft = ref('')
const editing = ref('')
const trace = ref('')
let canvas: WechatMiniprogram.Canvas | undefined
let ctx: CanvasRenderingContext2D | undefined
let stop: (() => void) | undefined
let mounted = false
let visible = true
let ended = false
let serial = 0
const game = createPinball((board) => {
  if (ctx) {
    drawPinball(ctx, board)
  }
})
const { inspector, clock } = game
const info = ref(game.report())
const tree = ref(inspector.tree())
function properties() {
  return inspector.fields().map(f => ({ ...f, display: Number(f.value.toFixed(3)).toString() }))
}
const fields = ref(properties())
const events = ref(game.log())
const pool = ref(game.resource())
function metrics() {
  const r = clock.stats()
  const worst = r.worst
  return {
    count: r.count,
    fps: r.fps.toFixed(1),
    p95: r.p95.toFixed(1),
    p99: r.p99.toFixed(1),
    slow: r.slow,
    cpu: r.cpuMs.toFixed(2),
    update: r.updateMs.toFixed(2),
    draw: r.drawMs.toFixed(2),
    worst: worst ? `#${worst.seq} · 步 ${worst.tick} · ${worst.intervalMs.toFixed(1)} ms` : '暂无样本',
    details: worst ? `更新 ${worst.updateMs.toFixed(2)} · 绘制 ${worst.drawMs.toFixed(2)} · CPU ${worst.cpuMs.toFixed(2)} ms` : '',
    bars: r.intervals.slice(-30).map((ms, index) => ({ index, slow: ms >= 33.3, height: Math.max(1, Math.min(44, Math.round(ms))) })),
  }
}
const stats = ref(metrics())
function sync() {
  info.value = game.report()
  if (tab.value === 0) {
    tree.value = inspector.tree()
  }
  else if (tab.value === 1) {
    fields.value = properties()
  }
  else if (tab.value === 2) {
    events.value = game.log()
  }
  else if (tab.value === 3) {
    pool.value = game.resource()
  }
  else {
    stats.value = metrics()
  }
}
function pause() {
  stop?.()
  stop = undefined
  clock.pause()
}
function schedule() {
  if (!visible || !canvas || stop || !clock.running) {
    return
  }
  let previous: number | undefined
  let reportAt = 0
  stop = frameDrivers(canvas, Date.now)[0]!.start(() => {
    const now = Date.now()
    if (previous === undefined) {
      previous = now
      return
    }
    const interval = Math.max(0, now - previous)
    previous = now
    try {
      clock.frame(interval)
      if (!clock.running) {
        pause()
      }
      if (!clock.running || now >= reportAt) {
        reportAt = now + 160
        sync()
      }
    }
    catch (error) {
      pause()
      fault.value = `模拟暂停：${String(error)}`
      sync()
    }
  })
}
function mount() {
  if (!visible || !mounted || canvas || ended) {
    return
  }
  const token = ++serial
  wx.createSelectorQuery()
    .select('#orbit')
    .fields({ node: true, size: true })
    .exec(([box]) => {
      if (token !== serial || ended) {
        return
      }
      try {
        const node = box?.node
        if (!node || !box.width || !box.height) {
          throw new Error('画布不可用')
        }
        node.width = 720
        node.height = 404
        const context = node.getContext('2d')
        if (!context) {
          throw new Error('需要 Canvas 2D')
        }
        canvas = node
        ctx = context
        fault.value = ''
        game.draw()
        sync()
      }
      catch (error) {
        canvas = ctx = undefined
        fault.value = String(error)
      }
    })
}
function leave() {
  visible = false
  serial++
  pause()
  canvas = ctx = undefined
  info.value = game.report()
}
function clearField() {
  editing.value = ''
  draft.value = ''
}
interface BoardTouch {
  x?: number
  y?: number
  clientX?: number
  clientY?: number
}
function pick(e: { changedTouches?: BoardTouch[], touches?: BoardTouch[] }) {
  const p = e.changedTouches?.[0] ?? e.touches?.[0]
  if (!p || !canvas) {
    return
  }
  const viewport = typeof p.clientX === 'number' && typeof p.clientY === 'number'
  const x = viewport ? p.clientX : p.x
  const y = viewport ? p.clientY : p.y
  if (x === undefined || y === undefined || !Number.isFinite(x) || !Number.isFinite(y)) {
    return
  }
  const token = serial
  // 滚动后重新测量画布视口位置。坐标从 CSS 尺寸映射到物理世界，不叠加 DPR。
  wx.createSelectorQuery()
    .select('#orbit')
    .boundingClientRect()
    .exec(([r]) => {
      if (token !== serial || !r?.width || !r.height) {
        return
      }
      const id = game.highlight(((viewport ? x - r.left : x) * 360) / r.width, ((viewport ? y - r.top : y) * 202) / r.height)
      if (id) {
        tab.value = 1
        clearField()
        feedback.value = ''
        sync()
      }
      else {
        feedback.value = '未命中刚体，亦可从场景树选择。'
      }
    })
}
function enter(e: { detail: { value: string } }) {
  draft.value = e.detail.value
}
function act(action: string, index = 0) {
  if (ended) {
    return
  }
  feedback.value = ''
  try {
    if (action !== 'put') {
      clearField()
    }
    switch (action) {
      case 'tab':
        tab.value = index
        break
      case 'launch':
        game.launch(index)
        break
      case 'toggle':
        if (clock.running) {
          pause()
        }
        else {
          game.play()
        }
        break
      case 'step':
        pause()
        clock.step()
        break
      case 'choose':
        inspector.select(tree.value[index]!.id)
        tab.value = 1
        break
      case 'edit': {
        const f = fields.value[index]!
        editing.value = f.key
        draft.value = String(f.value)
        break
      }
      case 'put':
      case 'more':
      case 'less': {
        const f = inspector.fields()[index]!
        if (action === 'put' && (!draft.value.trim() || editing.value !== f.key)) {
          throw new Error('请输入数值')
        }
        const value = action === 'put' ? Number(draft.value) : f.value + (action === 'more' ? f.step : -f.step)
        inspector.set(f.key, value)
        clearField()
        game.draw()
        break
      }
      case 'undo':
        inspector.undo()
        game.draw()
        break
      case 'redo':
        inspector.redo()
        game.draw()
        break
      case 'bounds':
        game.toggleBounds()
        break
      case 'speed':
        game.toggleVelocity()
        break
      case 'arm':
        game.arm()
        break
      case 'disarm':
        game.disarm()
        break
      case 'stars':
        game.switchStars()
        break
      case 'trim':
        feedback.value = `已释放 ${game.collect()} B，当前点阵保留。`
        break
      case 'clear':
        clock.clear()
        trace.value = ''
        break
      case 'trace': {
        pause()
        const text = clock.exportTrace()
        trace.value = text
        wx.setClipboardData({
          data: text,
          success() {
            if (!ended && trace.value === text) {
              feedback.value = '帧记录已复制。'
            }
          },
          fail() {
            if (!ended && trace.value === text) {
              feedback.value = '可长按下方记录复制。'
            }
          },
        })
        break
      }
    }
    if (clock.running) {
      schedule()
    }
  }
  catch (error) {
    feedback.value = error instanceof RangeError ? '超出可编辑范围，当前值未改变。' : String(error)
  }
  sync()
}
onReady(() => {
  mounted = true
  wx.nextTick(mount)
})
onShow(() => {
  visible = true
  mount()
})
onHide(leave)
onUnload(() => {
  ended = true
  leave()
  game.dispose()
})
</script>

<template>
  <view class="desk">
    <view class="bar"><text class="heading">{{ info.score }} / 300 分</text><text class="clock">{{ info.shots }} 发 · 第 {{ info.tick }} 步</text><text class="kicker">{{ info.running ? '运行中' : '已暂停' }}</text></view>
    <canvas id="orbit" class="orbit" type="2d" :disable-scroll="true" @touchstart="pick" />
    <view v-if="fault" class="row"><text class="warn">{{ fault }}</text><button id="retry" @tap="mount">重试</button></view>
    <view class="row play"><button id="left" @tap="act('launch', -1)">左射</button><button id="launch" class="accent" @tap="act('launch')">直射</button><button id="right" @tap="act('launch', 1)">右射</button><button id="toggle" :disabled="info.score === 300" @tap="act('toggle')">{{ info.running ? '暂停' : '继续' }}</button><button id="step" :disabled="info.score === 300" @tap="act('step')">单步</button></view>
    <view v-if="info.score === 300" class="note">三环点亮，再次发射开始新一局。</view>
    <view v-else-if="info.stopped" id="break" class="note">断点命中 · {{ info.stopped }}</view>
    <view v-else class="caption">{{ info.breakpoint ? `断点：${info.breakpoint} · 下次新接触时暂停` : '点亮三个能量环。轻触球台可选择刚体。' }}</view>
    <view class="row library nav"><button v-for="(name, i) in tabs" :id="`tab${i}`" :key="name" :class="{ chosen: tab === i }" @tap="act('tab', i)">{{ name }}</button></view>
    <view v-if="feedback" id="feedback" class="note">{{ feedback }}</view>
    <view v-if="tab === 0">
      <view class="readout"><text>场景层级 · {{ tree.length }} 个节点</text><text class="kicker">{{ info.title }}</text></view>
      <view v-for="(item, i) in tree" :key="item.id" class="row entity" :style="`padding-left:${item.depth * 14}px`"><button :id="`node${item.id}`" :class="{ chosen: item.selected }" @tap="act('choose', i)">{{ item.label }} · {{ item.id }}</button></view>
    </view>
    <view v-else-if="tab === 1">
      <view class="bar section"><text class="label">{{ info.title }}</text><text class="clock">{{ info.description }}</text></view>
      <view v-for="(field, i) in fields" :key="field.key" class="row property">
        <text class="field">{{ field.label }}</text>
        <input v-if="editing === field.key" id="value" class="numeric" :value="draft" :maxlength="20" @input="enter" @confirm="act('put', i)">
        <button v-else :id="`value${field.key}`" class="number" :disabled="!field.writable" @tap="act('edit', i)">{{ field.display }}</button>
        <button v-if="editing === field.key" id="submit" class="chosen" @tap="act('put', i)">应用</button>
        <button v-else-if="field.writable" :id="`sub${field.key}`" @tap="act('less', i)">−</button>
        <button v-if="editing === field.key" id="cancel" @tap="act('cancel')">取消</button>
        <button v-else-if="field.writable" :id="`add${field.key}`" @tap="act('more', i)">＋</button>
        <text v-else class="readonly">只读</text>
      </view>
      <view v-if="!fields.length" class="caption">该分组不含刚体。请在场景树中选择子节点。</view>
      <view class="row"><button id="undo" :disabled="!info.canUndo" @tap="act('undo')">撤销</button><button id="redo" :disabled="!info.canRedo" @tap="act('redo')">重做</button></view>
      <view class="caption">点数值可精确输入。撤销只恢复编辑字段，不倒退物理时间。</view>
    </view>
    <view v-else-if="tab === 2">
      <view class="bar section"><text class="label">{{ info.title }}</text><text class="clock">候选 {{ info.candidates }} · 接触 {{ info.contacts }}</text></view>
      <view class="row"><button id="bounds" :class="{ chosen: info.bounds }" @tap="act('bounds')">碰撞框</button><button id="velocity" :class="{ chosen: info.velocity }" @tap="act('speed')">速度矢量</button></view>
      <view class="row"><button id="arm" class="accent" :disabled="!info.physical" @tap="act('arm')">{{ info.armed ? '取消当前断点' : '选中刚体接触时暂停' }}</button><button v-if="info.breakpoint && !info.armed" id="disarm" @tap="act('disarm')">清除断点</button></view>
      <view class="caption">青色为轮廓，红色为接触。下方列出最近五条接触记录。</view>
      <view v-for="(event, i) in events" :key="i" class="readout"><text>{{ event.label }}</text><text class="kicker">{{ event.phase }}</text></view>
    </view>
    <view v-else-if="tab === 3">
      <view class="bar section"><text class="label">{{ pool.label }}</text><text class="clock">{{ pool.size }} 颗</text></view>
      <view class="readout"><text>分配 / 预算</text><text>{{ pool.bytes }} / {{ pool.budgetBytes }} B</text></view>
      <view class="meter"><view class="fill" :style="`width:${pool.bytes * 100 / pool.budgetBytes}%`" /></view>
      <view class="readout"><text>在用 / 峰值</text><text>{{ pool.pinnedBytes }} / {{ pool.peak }} B</text></view>
      <view class="readout"><text>资源 / 闲置 / 淘汰</text><text>{{ pool.count }} / {{ pool.idle }} / {{ pool.evicted }}</text></view>
      <view class="readout"><text>命中 / 新建</text><text>{{ pool.hits }} / {{ pool.misses }}</text></view>
      <view class="row"><button id="switch" @tap="act('stars')">切换星尘密度</button><button id="trim" class="chosen" :disabled="!pool.idle" @tap="act('trim')">回收闲置</button></view>
      <view class="caption">仅统计当前球台实际分配的点阵字节，不是设备内存。</view>
    </view>
    <view v-else>
      <view class="bar section"><text class="label">{{ stats.count }} / 120 帧</text><text class="kicker">{{ stats.fps }} FPS</text></view>
      <view class="plot"><view v-for="bar in stats.bars" :key="bar.index" class="sample" :class="{ spike: bar.slow }" :style="`height:${bar.height}px`" /></view>
      <view class="readout"><text>间隔 P95 / P99</text><text>{{ stats.p95 }} / {{ stats.p99 }} ms</text></view>
      <view class="readout"><text>更新 / 绘制 / CPU</text><text>{{ stats.update }} / {{ stats.draw }} / {{ stats.cpu }} ms</text></view>
      <view class="readout"><text>慢帧 ≥ 33.3 ms</text><text>{{ stats.slow }} 帧</text></view>
      <view class="caption">最长间隔 {{ stats.worst }}</view><view v-if="stats.details" class="caption">{{ stats.details }}</view>
      <view class="row"><button id="clear" @tap="act('clear')">清空统计</button><button id="trace" :disabled="!stats.count" class="chosen" @tap="act('trace')">暂停并复制记录</button></view>
      <view class="caption">只统计运行回调，不计单步和暂停。CPU 为同步工作，毫秒钟可能读到零。</view>
      <text v-if="trace" user-select class="export">{{ trace }}</text>
    </view>
  </view>
</template>

<style src="../showcase/studio.css"></style>

<style>
.heading { font-size: 18px; font-weight: 600; color: #ffcd80; }
.orbit { display: block; width: 100%; height: 387.167rpx; margin: 9px 0; }
.nav { padding-top: 10px; margin-top: 11px; border-top: 1px solid #2a3b58; }
.section { margin: 14px 0 7px; }
.label { font-size: 15px; font-weight: 600; }
.note { margin: 10px 0 0; font-size: 12px; line-height: 19px; color: #ffcd80; }
.row button[disabled] { color: #98a9c6; background: #182640; }
.entity button { padding: 0 12px; line-height: 34px; text-align: left; }
.property .field { width: 25%; font-size: 13px; color: #b4c7e2; }
.property .number { flex: 0 0 34%; font-family: monospace; }
.numeric { box-sizing: border-box; width: 34%; height: 40px; padding: 0 8px; font-size: 13px; background: #293e60; border: 1px solid #77e2d0; border-radius: 6px; }
.readonly { flex: 1; font-size: 12px; color: #98a9c6; text-align: center; }
.plot { display: flex; gap: 2px; align-items: flex-end; height: 46px; margin: 9px 0; background: #172641; }
.sample { flex: 1; max-width: 12px; background: #77e2d0; }
.spike { background: #ff896b; }
.meter { height: 6px; margin: 7px 0 10px; background: #354664; }
.fill { height: 6px; background: #77e2d0; }
.export { display: block; margin-top: 8px; font-size: 12px; word-break: break-all; }
</style>
