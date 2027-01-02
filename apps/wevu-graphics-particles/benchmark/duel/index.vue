<script setup lang="ts">
import { onHide, onReady, onShow, onUnload, ref } from 'wevu'
import { frameDrivers } from '../scheduling'
import { drawDuel } from './art'
import ember from './ember.json'
import { createTrial, parameters } from './match'

definePageJson({ navigationBarTitleText: '焰潮 · 技能试炼', navigationBarBackgroundColor: '#10192f', navigationBarTextStyle: 'white' })
const trial = createTrial(ember)
const tabs = ['战斗', '装备', '技能工坊', '项目']
const storage = 'wevu.duel.skills.v1'
const panel = ref(0)
const live = ref(trial.snapshot())
const draft = ref(trial.inspect())
const message = ref('')
const failure = ref('')
const running = ref(false)
const imported = ref('')
const exported = ref('')
let node: WechatMiniprogram.Canvas | undefined
let ctx: CanvasRenderingContext2D | undefined
let cancel: (() => void) | undefined
let ready = false
let visible = true
let generation = 0
let request = 0
let manual = false
function pause() {
  running.value = false
  cancel?.()
  cancel = undefined
}
function update() {
  live.value = trial.snapshot()
  if (live.value.ended) {
    pause()
  }
  if (ctx) {
    drawDuel(ctx, trial.battle)
  }
}
function play() {
  if (!node || running.value || live.value.ended) {
    return
  }
  let prior: number | undefined
  running.value = true
  manual = false
  cancel = frameDrivers(node, Date.now)[0]!.start((timestamp) => {
    if (!running.value) {
      return
    }
    const now = timestamp ?? Date.now()
    const delta = Math.max(0, Math.min(now - (prior ?? now), 250))
    prior = now
    const before = trial.battle.tick
    trial.advance(delta)
    if (trial.battle.tick !== before) {
      update()
    }
  })
}
function mount() {
  if (!visible || node || !ready) {
    return
  }
  const token = ++generation
  wx.createSelectorQuery()
    .select('#stage')
    .fields({ node: true, size: true })
    .exec(([box]) => {
      if (token !== generation) {
        return
      }
      try {
        if (!box?.node || !box.width || !box.height) {
          throw new Error('没有可用画布')
        }
        box.node.width = 720
        box.node.height = 324
        ctx = box.node.getContext('2d')
        if (!ctx) {
          throw new Error('本机不支持 Canvas 2D')
        }
        node = box.node
        failure.value = ''
        update()
      }
      catch (e) {
        ctx = node = undefined
        failure.value = String(e)
      }
    })
}
function hide() {
  pause()
  manual = true
  visible = false
  generation++
  request++
  ctx = node = undefined
}
function cast(i: number) {
  message.value = trial.cast(i)
  update()
  if (!message.value && !manual) {
    play()
  }
}
function paste(e: { detail: { value: string } }) {
  imported.value = e.detail.value
}
function project(cmd: string) {
  const editor = trial.editor
  if (cmd === 'sample' || cmd === 'read' || cmd === 'import') {
    editor.importProject(cmd === 'sample' ? ember : cmd === 'read' ? wx.getStorageSync(storage) : imported.value)
    message.value = '已载入草稿，点试玩进入新对局。'
    return
  }
  const text = editor.exportProject()
  if (cmd === 'save') {
    wx.setStorageSync(storage, text)
    if (wx.getStorageSync(storage) !== text) {
      throw new Error('存储失败')
    }
    message.value = '草稿已保存到本机。'
    return
  }
  exported.value = text
  const id = request
  wx.setClipboardData({
    data: text,
    success() {
      if (id === request) {
        message.value = '已复制，可保存为 combat.json。'
      }
    },
    fail() {
      if (id === request) {
        message.value = '请长按下方项目复制。'
      }
    },
  })
}
function action(cmd: string, i = 0) {
  request++
  message.value = ''
  const old = trial.editor.project
  try {
    switch (cmd) {
      case 'tab':
        panel.value = i
        pause()
        manual = true
        break
      case 'run':
        if (running.value) {
          pause()
          manual = true
        }
        else {
          play()
        }
        break
      case 'step':
        pause()
        manual = true
        for (let j = 0; j < i; j++) {
          trial.tick()
        }
        break
      case 'reset':
      case 'practice':
      case 'apply': {
        pause()
        trial.reset(cmd === 'practice' ? !live.value.practice : cmd === 'apply' ? true : live.value.practice)
        manual = false
        panel.value = 0
        break
      }
      case 'wear':
        if (!trial.equip(i)) {
          message.value = '需等角色就绪后换装。'
        }
        break
      case 'sample':
      case 'read':
      case 'import':
      case 'save':
      case 'export':
        project(cmd)
        break
      default:
        trial.edit(cmd, i)
    }
    if (old !== trial.editor.project) {
      exported.value = ''
    }
    draft.value = trial.inspect()
    update()
  }
  catch (e) {
    message.value = `未更改：${String(e)}`
  }
}
onReady(() => {
  ready = true
  mount()
})
onShow(() => {
  visible = true
  mount()
})
onHide(hide)
onUnload(hide)
</script>

<template>
  <view class="desk">
    <view class="bar"><text class="kicker">{{ live.hero.name }} · {{ live.hero.hp }}</text><text class="clock">{{ live.clock }}</text><text class="enemy">{{ live.boss.name }} · {{ live.boss.hp }}</text></view>
    <view class="meters"><view class="rail"><view class="ally-fill" :style="`width:${live.hero.life}`" /></view><view class="rail"><view class="foe-fill" :style="`width:${live.boss.life}`" /></view></view>
    <canvas id="stage" type="2d" class="field" :disable-scroll="true" />
    <view v-if="failure" class="row"><text>{{ failure }}</text><button id="retry" @tap="mount">重试</button></view>
    <view class="bar"><text class="kicker">能量 {{ live.hero.mp }} · 盾 {{ live.hero.shield }}</text><text class="enemy">{{ live.practice ? '木桩训练' : live.boss.action }}</text></view>
    <view class="row library"><button v-for="(name, i) in tabs" :id="`tab${i}`" :key="name" :class="{ chosen: panel === i }" @tap="action('tab', i)">{{ name }}</button></view>
    <view v-if="panel === 0">
      <view class="row library"><button id="run" :disabled="live.ended" class="accent" @tap="action('run')">{{ running ? '暂停' : '运行' }}</button><button id="step" :disabled="live.ended" @tap="action('step', 1)">单步</button><button id="jump" :disabled="live.ended" @tap="action('step', 10)">＋0.5 s</button><button id="reset" @tap="action('reset')">重开</button><button id="practice" @tap="action('practice')">{{ live.practice ? '去实战' : '练习' }}</button></view>
      <view class="row skills"><button v-for="(skill, i) in live.skills" :id="`skill${i}`" :key="skill.id" :class="{ chosen: skill.active }" :disabled="!skill.available" @tap="cast(i)"><text>{{ skill.name }}</text><text class="hint">{{ skill.sub }}</text></button></view>
      <view v-if="live.ended" class="result">{{ live.result }} · {{ live.clock }}</view>
      <view class="readout"><text>我方 · {{ live.hero.action }} {{ live.hero.effects }}</text></view>
      <view class="readout"><text>敌方 · {{ live.boss.effects || '无附加状态' }}</text></view>
      <view class="caption">{{ message || (live.practice ? '木桩不反击。用单步检查每段命中与状态到期。' : '潮斩 → 逐浪 → 断潮。重锤读条时，用震退打断或潮盾吸收。') }}</view>
      <view v-for="e in live.history" :key="e.id" class="event">{{ e.text }}</view>
    </view>
    <view v-else-if="panel === 1">
      <view class="readout">{{ live.hero.stats }}</view>
      <view v-for="(item, i) in live.gear" :key="item.id" class="row"><text class="gear">{{ item.name }} · {{ item.bonus }}</text><button :id="`wear${i}`" :class="{ chosen: item.equipped }" @tap="action('wear', i)">{{ item.equipped ? '卸下' : '装备' }}</button></view>
      <view class="caption">{{ message || '同一部位自动替换。换装中断连招，不回复生命或能量。' }}</view>
    </view>
    <view v-else-if="panel === 2">
      <view class="row library grid"><button v-for="(skill, i) in draft.skills" :id="`pick${i}`" :key="skill.id" :class="{ chosen: draft.focus === i }" @tap="action('select', i)">{{ skill.name }}</button></view>
      <view class="readout"><text>{{ draft.name }} · 第 {{ draft.hitIndex + 1 }} 段</text><text>0 — {{ draft.end }}</text></view>
      <view class="track"><view v-for="(hit, i) in draft.hits" :key="hit.key" class="mark" :class="{ on: draft.hitIndex === i }" :style="hit.position" /></view>
      <view class="row library segments"><button v-for="(hit, i) in draft.hits" :id="`hit${i}`" :key="hit.key" :class="{ chosen: draft.hitIndex === i }" @tap="action('segment', i)">{{ hit.at }}F</button><button id="add" :disabled="draft.hits.length >= 12" @tap="action('add')">加一段</button><button id="remove" :disabled="draft.hits.length <= 1" @tap="action('remove')">删当前</button></view>
      <view class="row library segments"><button v-for="(part, i) in draft.effects" :id="`effect${i}`" :key="part.tag" :class="{ chosen: draft.effectIndex === i }" @tap="action('effect', i)">{{ part.label }}</button></view>
      <view class="row library grid"><button v-for="(label, i) in parameters" :id="`param${i}`" :key="label" :class="{ chosen: i === draft.parameter }" :disabled="!draft.selectable[i]" @tap="action('property', i)">{{ label }}</button></view>
      <view class="row"><button id="minus" @tap="action('adjust', -1)">−</button><text class="value">{{ draft.label }} · {{ draft.value }}</text><button id="plus" @tap="action('adjust', 1)">＋</button></view>
      <view class="row"><button id="undo" :disabled="!draft.undo" @tap="action('undo')">撤销</button><button id="redo" :disabled="!draft.redo" @tap="action('redo')">重做</button><button id="try" class="accent" @tap="action('apply')">试玩</button></view>
    </view>
    <view v-else>
      <view class="row"><button id="save" @tap="action('save')">保存草稿</button><button id="read" @tap="action('read')">读取</button><button id="sample" @tap="action('sample')">还原示例</button></view>
      <view class="row"><input id="raw" class="code" :value="imported" :maxlength="262144" placeholder="粘贴战斗 JSON" @input="paste"></view>
      <view class="row"><button id="import" @tap="action('import')">导入</button><button id="export" @tap="action('export')">复制 JSON</button><button id="preview" class="accent" @tap="action('apply')">试玩</button></view>
      <view class="caption">项目包含角色、装备、状态和技能，不保存战斗进度。</view>
    </view>
    <view v-if="panel >= 2" class="caption">{{ message || (live.dirty ? '草稿未应用。试玩或重开时加载新配置。' : '1 帧为 50 ms。改前摇会平移所有命中，改状态影响引用它的技能。') }}</view>
    <text v-if="panel === 3 && exported" class="json" user-select>{{ exported }}</text>
  </view>
</template>

<style src="../showcase/studio.css"></style>

<style>
.field { display: block; width: 100%; height: 310.5rpx; margin-bottom: 9px; }
.enemy { font: 600 12px monospace; color: #ffab85; }
.meters { display: flex; gap: 12px; margin: 7px 0; }
.rail { flex: 1; height: 6px; overflow: hidden; background: #293951; border-radius: 4px; }
.ally-fill, .foe-fill { height: 100%; background: #7ee6cf; }
.foe-fill { margin-left: auto; background: #ff8664; }
.skills, .grid, .segments { flex-wrap: wrap; }
.skills button { flex: 1 0 30%; padding: 7px 0; font-size: 15px; font-weight: 600; line-height: 22px; background: #214867; }
.skills .chosen { background: #7ee6cf; }
.hint { display: block; font-size: 12px; font-weight: 400; line-height: 18px; }
.grid button { flex: 1 0 22%; }
.segments button { min-width: 54px; }
.row button[disabled] { color: #90a6c2; background: #192844; }
.event { padding-top: 5px; font-size: 13px; color: #c7d8ef; }
.value { width: 55%; font-size: 14px; text-align: center; }
.gear { width: 64%; font-size: 14px; }
.track { position: relative; height: 5px; margin: 12px 5px; background: #324562; }
.mark { position: absolute; top: -4px; width: 6px; height: 13px; margin-left: -3px; background: #7ee6cf; border-radius: 3px; }
.mark.on { background: #ffca73; }
.result { margin: 12px 0; font-size: 19px; color: #ffca73; text-align: center; }
.code { box-sizing: border-box; width: 100%; height: 40px; padding: 0 10px; font-size: 14px; background: #21324f; border-radius: 7px; }
.json { display: block; margin-top: 8px; font-size: 12px; word-break: break-all; }
</style>
