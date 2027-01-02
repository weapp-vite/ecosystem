<script setup lang="ts">
import type { ShotFrame, StoryNode } from '@wevu/pixijs/story'
import type { Illustration } from './art'
import { compileStoryShot, createStoryPlayer } from '@wevu/pixijs/story'
import { onHide, onReady, onShow, onUnload, ref } from 'wevu'
import { canvasTouch } from '../../src/engines/canvasTouch'
import { useCanvasBounds } from '../canvasBounds'
import { frameDrivers } from '../scheduling'
import { height, paintLetter, width } from './art'
import letter from './letter.json'
import { labelItem, pickups, workshop } from './workshop'

definePageJson({
  navigationBarTitleText: '雾海来信 · 剧情工坊',
  navigationBarBackgroundColor: '#10192f',
  navigationBarTextStyle: 'white',
})
const projectKey = 'wevu.story.source.v1'
const saveKey = 'wevu.story.progress.v1'
const tabs = ['来信', '任务', '剧情图', '项目']
const statusNames = { locked: '未解锁', available: '可接取', active: '进行中', ready: '可交付', claimed: '已领奖' }
const desk = workshop(letter)
const { editor } = desk
const model = ref(desk.model())
const pane = ref(0)
const title = ref('')
const caption = ref('')
const who = ref('')
const text = ref('')
const place = ref('')
const kind = ref('')
const stats = ref('')
const task = ref('')
const log = ref<{ id: string, title: string, goals: string, rewards: string }[]>([])
const options = ref<{ id: string, node: string, label: string, open: boolean }[]>([])
const running = ref(false)
const changed = ref(false)
const percent = ref(0)
const timeline = ref('')
const notice = ref('')
const failure = ref('')
const field = ref('')
const exported = ref('')
const bounds = useCanvasBounds('#art')
let player = createStoryPlayer(editor.project)
const raw = ref('')
let canvas: WechatMiniprogram.Canvas | undefined
let ctx: CanvasRenderingContext2D | undefined
let ready = false
let shown = true
let generation = 0
let opId = 0
let stop: (() => void) | undefined
let impact: ShotFrame | undefined
let preview: ReturnType<typeof compileStoryShot> | undefined
let playhead = 0
let selected: StoryNode | undefined
let targets: { x: number, y: number, event: string, key: string }[] = []
function pause() {
  stop?.()
  stop = undefined
  running.value = false
}
function sample() {
  if (pane.value === 2) {
    return preview?.sample(playhead, impact)
  }
  return player.sample(impact)
}
function draw() {
  const inspecting = pane.value === 2
  const node = inspecting ? selected : player.node
  if (!node) {
    return
  }
  const frame = sample()
  if (frame) {
    impact = frame
    percent.value = Math.floor(frame.progress * 100)
    timeline.value = `${Math.round(frame.progress * 100)}%`
    caption.value = frame.caption
  }
  else {
    caption.value = ''
    percent.value = 0
    timeline.value = ''
  }
  if (!ctx) {
    return
  }
  const actor = node.kind === 'end' ? (node.id === 'song' ? 'whale' : 'boat') : node.kind === 'talk' ? 'letter' : ''
  const illustration: Illustration = {
    backdrop: node.backdrop,
    actor,
    shine: inspecting ? node.backdrop !== 'twilight' : player.amount('lens') > 0,
    targets: pane.value === 0 ? targets : [],
  }
  if (frame) {
    illustration.frame = frame
  }
  paintLetter(ctx, illustration)
}
function update() {
  const p = player
  const node = p.node
  place.value = node.id
  title.value = pane.value === 2 ? editor.project.title : p.project.title
  kind.value = node.kind
  who.value = node.kind === 'talk' ? node.speaker : node.kind === 'end' ? node.title : '送信途中'
  text.value = node.kind === 'cutscene' ? '' : node.text
  options.value
    = node.kind === 'talk' ? node.choices.map(c => ({ node: node.id, id: c.id, label: c.label, open: p.available(c.id) })) : []
  stats.value = p.inventory.map(r => `${labelItem(r.item)} ×${r.count}`).join(' · ') || '邮袋空空'
  task.value = ''
  targets = []
  log.value = p.project.quests.map((q) => {
    const state = p.status(q.id)
    const goals = q.goals.map(g => `${g.label} ${p.progress(q.id, g.event)}/${g.count}`).join(' · ')
    if (state === 'active' || state === 'ready') {
      task.value = state === 'ready' ? `${q.title} · 已完成，选择交付` : goals
      if (state === 'active') {
        for (const g of q.goals) {
          if (p.progress(q.id, g.event) === g.count) {
            continue
          }
          for (const point of pickups) {
            if (point.event === g.event && !p.received(point.key) && !targets.some(t => t.key === point.key)) {
              targets.push(point)
            }
          }
        }
      }
    }
    return {
      id: q.id,
      title: `${q.title} · ${statusNames[state]}`,
      goals,
      rewards: q.rewards.map(r => `${labelItem(r.item)} ×${r.count}`).join(' / '),
    }
  })
  changed.value = editor.project !== player.project
  draw()
}
function refreshEditor() {
  model.value = desk.model()
  const n = editor.project.nodes.find(v => v.id === model.value.selected)!
  if (selected !== n) {
    selected = n
    preview = n.kind === 'cutscene' ? compileStoryShot(n.shot) : undefined
    playhead = 0
  }
}
function pick(event: Parameters<typeof canvasTouch>[1]) {
  if (pane.value !== 0 || player.node.kind !== 'talk') {
    return
  }
  const b = bounds.current
  const point = canvasTouch('start', event, undefined)
  if (!point || !b) {
    return
  }
  const x = ((point.x ?? point.clientX! - b.left) * width) / b.width
  const y = ((point.y ?? point.clientY! - b.top) * height) / b.height
  const item = targets.find(t => Math.hypot(x - t.x, y - t.y) <= 21)
  if (item && player.report(item.event, 1, item.key)) {
    notice.value = item.event === 'wick' ? '拾取了灯芯。' : '信件已送到塔顶。'
    update()
  }
}
function play() {
  if (!canvas || running.value || pane.value !== 0 || player.node.kind !== 'cutscene') {
    return
  }
  let last: number | undefined
  running.value = true
  stop = frameDrivers(canvas, Date.now)[0]!.start((stamp) => {
    if (!running.value) {
      return
    }
    const now = stamp ?? Date.now()
    const old = last ?? now
    last = now
    const id = player.node.id
    try {
      player.advance(Math.max(0, now - old))
      if (player.node.id !== id) {
        if (player.node.kind !== 'cutscene') {
          pause()
        }
        update()
      }
      else {
        draw()
      }
    }
    catch (e) {
      pause()
      notice.value = String(e)
    }
  })
}
function enter(node: string, id: string) {
  try {
    if (!player.choose(node, id)) {
      return
    }
    notice.value = ''
    update()
    play()
  }
  catch (e) {
    notice.value = String(e)
  }
}
function store(key: string, data: string) {
  wx.setStorageSync(key, data)
  if (wx.getStorageSync(key) !== data) {
    throw new Error('存储失败，请检查本机空间')
  }
}
function editText(e: { detail: { value: string } }) {
  field.value = e.detail.value
}
function paste(e: { detail: { value: string } }) {
  raw.value = e.detail.value
}
function action(cmd: string, i = 0) {
  const rev = ++opId
  const prior = editor.project
  notice.value = ''
  const was = running.value
  pause()
  try {
    switch (cmd) {
      case 'tab':
        pane.value = i
        break
      case 'run':
        if (!was) {
          play()
        }
        break
      case 'seek':
        if (player.node.kind === 'cutscene') {
          player.seek(Math.max(0, Math.min(player.node.shot.duration - 1, player.elapsed + i * 500)))
        }
        break
      case 'skip':
        player.skip()
        break
      case 'restart':
        player = createStoryPlayer(player.project)
        pane.value = 0
        break
      case 'save':
        store(saveKey, player.save())
        notice.value = '已保存当前进度。'
        break
      case 'load':
        player.restore(wx.getStorageSync(saveKey))
        pane.value = 0
        notice.value = '已恢复存档，演出保持暂停。'
        break
      case 'jump':
        desk.select(model.value.nodes[i]!.id)
        break
      case 'sample':
        editor.importScene(letter)
        desk.select(editor.project.start)
        break
      case 'apply':
        player = createStoryPlayer(editor.project)
        pane.value = 0
        notice.value = '已从新剧本的起点开局。'
        break
      case 'export': {
        exported.value = editor.exportScene()
        wx.setClipboardData({
          data: exported.value,
          success() {
            if (rev === opId) {
              notice.value = '已复制剧本，请保存为 story.json。'
            }
          },
          fail() {
            if (rev === opId) {
              notice.value = '请长按下方文本复制。'
            }
          },
        })
        break
      }
      case 'projectSave':
        store(projectKey, editor.exportScene())
        notice.value = '已保存剧本，不影响游玩存档。'
        break
      case 'projectLoad':
        editor.importScene(wx.getStorageSync(projectKey))
        desk.select(editor.project.start)
        break
      case 'import':
        editor.importScene(raw.value)
        desk.select(editor.project.start)
        break
      case 'scrub':
        if (selected?.kind === 'cutscene') {
          playhead = Math.min(selected.shot.duration, Math.max(0, playhead + 500 * i))
        }
        break
      default:
        desk.edit(cmd, i, field.value.trim())
    }
    if (prior !== editor.project) {
      exported.value = ''
      field.value = ''
      notice.value = '草稿已更新。点「试玩」从新剧本开局。'
    }
    refreshEditor()
    update()
  }
  catch (e) {
    notice.value = `操作未完成：${String(e)}`
  }
}
function mount() {
  if (!ready || !shown || canvas) {
    return
  }
  const token = ++generation
  wx.createSelectorQuery()
    .select('#art')
    .fields({ node: true, size: true, rect: true })
    .exec(([box]) => {
      if (token !== generation) {
        return
      }
      try {
        if (!box?.node || !box.width || !box.height) {
          throw new Error('无法读取剧情画布')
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
        draw()
      }
      catch (e) {
        canvas = ctx = undefined
        failure.value = String(e)
      }
    })
}
function hide() {
  generation++
  opId++
  shown = false
  pause()
  ctx = canvas = undefined
}
refreshEditor()
update()
onReady(() => {
  ready = true
  wx.nextTick(mount)
})
onShow(() => {
  shown = true
  mount()
})
onHide(hide)
onUnload(hide)
</script>

<template>
  <view class="desk">
    <view class="bar head"><text class="kicker subject">{{ title }}</text><text class="clock">{{ pane === 2 ? model.selected : place }} · {{ pane === 2 ? '编排' : kind === 'end' ? '结局' : '游玩' }}</text></view>
    <canvas id="art" type="2d" class="art" :disable-scroll="true" @touchstart="pick" />
    <view v-if="failure" class="row"><text>{{ failure }}</text><button id="retry" @tap="mount">重试</button></view>
    <view class="row library"><button v-for="(name, i) in tabs" :id="`tab${i}`" :key="name" :class="{ chosen: pane === i }" @tap="action('tab', i)">{{ name }}</button></view>
    <view v-if="pane === 0">
      <view class="bar speaker"><text class="voice">{{ who }}</text><text class="clock">{{ timeline }}</text></view>
      <view class="speech">{{ kind === 'cutscene' ? caption : text }}</view>
      <view v-if="task" class="task">{{ task }}</view>
      <view v-if="kind === 'talk'">
        <view v-for="(choice, i) in options" :key="choice.id" class="row"><button :id="`choice${i}`" class="choice" :disabled="!choice.open" @tap="enter(choice.node, choice.id)">{{ choice.label }}{{ choice.open ? '  ›' : '  ·  未解锁' }}</button></view>
      </view>
      <view v-else-if="kind === 'cutscene'">
        <view class="track"><view class="fill" :style="`width: ${percent}%`" /></view>
        <view class="row"><button id="back" @tap="action('seek', -1)">−0.5 s</button><button id="run" class="chosen" @tap="action('run')">{{ running ? '暂停' : '继续' }}</button><button id="forward" @tap="action('seek', 1)">＋0.5 s</button><button id="skip" @tap="action('skip')">跳过</button></view>
      </view>
      <view v-else class="row"><button id="again" class="accent" @tap="action('restart')">重读这封信</button></view>
      <view class="readout">{{ stats }}</view>
      <view class="row library"><button id="save" @tap="action('save')">存档</button><button id="load" @tap="action('load')">读档</button><button id="restart" @tap="action('restart')">重开</button></view>
    </view>
    <view v-else-if="pane === 1">
      <view v-for="quest in log" :key="quest.id" class="journal"><view class="voice">{{ quest.title }}</view><view class="summary">{{ quest.goals }}</view><view class="task">奖励 · {{ quest.rewards }}</view></view>
      <view class="caption">邮袋 · {{ stats }}</view>
    </view>
    <view v-else-if="pane === 2">
      <view class="row library"><button v-for="(entry, i) in model.nodes" :id="`node${i}`" :key="entry.id" :class="{ chosen: model.selected === entry.id }" @tap="action('jump', i)">{{ entry.id }}</button></view>
      <view class="row library"><button id="prev" @tap="action('node', -1)">上一段</button><text class="voice">{{ model.title }}</text><button id="next" @tap="action('node', 1)">下一段</button></view>
      <view class="caption">{{ model.line }}</view>
      <view v-for="(link, i) in model.links" :id="`link${i}`" :key="link.id" class="link" :class="{ active: i === model.choice }" @tap="action('chooseLink', i)"><text class="subject">{{ link.label }}</text><text>→ {{ link.to }}</text></view>
      <view v-if="model.when" class="caption">{{ model.when }}</view>
      <view v-if="model.kind === 'cutscene'">
        <view class="readout">{{ caption }} · {{ timeline }}</view>
        <view class="row library"><button id="rewind" @tap="action('scrub', -1)">后退</button><button id="caption" @tap="action('subtitle', 1)">下一字幕</button><button id="advance" @tap="action('scrub', 1)">前进</button></view>
        <view class="row library"><button id="short" @tap="action('duration', -1)">减时长</button><text>{{ model.duration }} ms</text><button id="long" @tap="action('duration', 1)">加时长</button></view>
      </view>
      <view class="row"><input id="draft" class="code" :maxlength="360" :value="field" placeholder="输入新台词、名称或选项" @input="editText"></view>
      <view class="row library"><button id="line" @tap="action('line')">{{ model.kind === 'cutscene' ? '改字幕' : '改台词' }}</button><button v-if="model.kind !== 'cutscene'" id="title" @tap="action('title')">改名称</button><button id="bg" @tap="action('backdrop', 1)">换背景</button><button id="start" :disabled="model.start" @tap="action('start')">设起点</button></view>
      <view v-if="model.edge" class="row library"><button id="visit" @tap="action('visit')">前往 {{ model.edge }}</button><button id="change" @tap="action('destination', 1)">换去向</button><button v-if="model.kind === 'talk'" id="gate" @tap="action('condition', 1)">换条件</button></view>
      <view v-if="model.kind === 'talk'" class="row library"><button id="rename" @tap="action('label')">改选项</button><button id="add" @tap="action('add', 1)">加分支</button><button id="insert" @tap="action('insert')">插对话</button><button id="remove" :disabled="model.links.length < 2" @tap="action('remove')">删分支</button></view>
      <view v-if="model.quest" class="row library"><button id="task" @tap="action('task', 1)">{{ model.quest }}</button><button id="reward" @tap="action('reward', 1)">{{ model.grant || '无奖励' }}</button><button id="minus" :disabled="!model.rewards" @tap="action('grant', -1)">−</button><button id="plus" :disabled="!model.rewards" @tap="action('grant', 1)">＋</button></view>
      <view v-if="model.goal" class="row library"><button id="goal" @tap="action('goal', 1)">{{ model.goal }}</button><button id="fewer" :disabled="model.total <= 1" @tap="action('count', -1)">减目标</button><button id="more" :disabled="model.total >= model.limit" @tap="action('count', 1)">加目标</button></view>
      <view class="row"><button id="undo" :disabled="!model.undo" @tap="action('undo')">撤销</button><button id="redo" :disabled="!model.redo" @tap="action('redo')">重做</button><button id="test" class="accent" @tap="action('apply')">试玩</button></view>
    </view>
    <view v-else>
      <view class="row"><button id="store" @tap="action('projectSave')">保存剧本</button><button id="read" @tap="action('projectLoad')">读取剧本</button><button id="sample" @tap="action('sample')">还原示例</button></view>
      <view class="row"><input id="json" class="code" :value="raw" :maxlength="262144" placeholder="粘贴剧本 JSON" @input="paste"></view>
      <view class="row"><button id="import" @tap="action('import')">导入</button><button id="export" @tap="action('export')">复制 JSON</button><button id="play" class="accent" @tap="action('apply')">试玩</button></view>
      <view class="caption">剧本保存内容与分支。游玩进度在「来信」单独存档，仅可恢复到同一版本的剧本。</view>
    </view>
    <view v-if="pane === 2 && model.warning" class="caption caution">{{ model.warning }}</view>
    <view class="caption">{{ notice || (changed ? '草稿尚未应用，当前进度不受编辑影响。' : '') }}</view>
    <text v-if="pane === 3 && exported" class="json" user-select>{{ exported }}</text>
  </view>
</template>

<style src="../showcase/studio.css"></style>

<style>
.head { height: 20px; }
.art { display: block; width: 100%; height: 375.667rpx; margin: 9px 0; }
.caution { color: #ffb78f; }
.speaker { margin-top: 17px; }
.voice { font-size: 16px; font-weight: 600; color: #ffd091; }
.speech { min-height: 54px; margin: 7px 0 10px; font-size: 16px; line-height: 26px; }
.task { font-size: 13px; line-height: 23px; color: #70e7d8; }
.row .choice { padding: 2px 10px; font-size: 15px; color: #d5fcfa; text-align: left; white-space: normal; background: #1f505f; }
.row button[disabled] { color: #94a7c3; background: #1a2942; }
.journal { padding: 12px; margin-top: 10px; background: #1b2a45; border-radius: 8px; }
.journal .summary { min-height: 0; }
.track { height: 5px; margin: 10px 0; background: #243655; }
.fill { height: 5px; background: #ffd091; }
.link { display: flex; gap: 7px; justify-content: space-between; padding: 8px; margin-top: 5px; font-size: 14px; color: #d3dff1; background: #22304d; border-left: 3px solid #3b5771; }
.active { color: #98ffe6; background: #15454c; border-left-color: #7ee6cf; }
.code { box-sizing: border-box; width: 100%; height: 40px; padding: 0 10px; font-size: 14px; background: #21324f; border-radius: 7px; }
.json { display: block; margin-top: 8px; font-size: 12px; word-break: break-all; }
</style>
