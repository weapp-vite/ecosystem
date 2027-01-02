<script setup lang="ts">
import type { GuildCommand } from './expedition'
import { connectSaveCloud } from '@wevu/pixijs/save'
import { onHide, onReady, onShow, onUnload, ref } from 'wevu'
import { drawDuel } from '../duel/art'
import template from '../duel/ember.json'
import { frameDrivers } from '../scheduling'
import { createExpedition } from './expedition'
import guild from './guild.json'
import { createArchive } from './saves'

definePageJson({
  navigationBarTitleText: '焰潮远征 · 旅途存档',
  navigationBarBackgroundColor: '#10192f',
  navigationBarTextStyle: 'white',
})
const game = createExpedition(guild, template)
const hero = ref(game.report())
const town = ref(game.town())
const tabs = ['远征', '天赋', '锻坊', '商店', '存档']
const sizes = [1, 3, 5]
const panel = ref(0)
const count = ref(1)
const running = ref(false)
const speed = ref(1)
const prompt = ref('')
const fault = ref('')
const raw = ref('')
const output = ref('')
let canvas: WechatMiniprogram.Canvas | undefined
let ctx: CanvasRenderingContext2D | undefined
let stop: (() => void) | undefined
let visible = true
let ready = false
let serial = 0
let revision = 0
function pause() {
  running.value = false
  stop?.()
  stop = undefined
}
function update() {
  hero.value = game.report()
  if (game.phase !== 'fight') {
    pause()
  }
  if (ctx) {
    drawDuel(ctx, game.battle)
  }
}
function run() {
  if (!canvas || running.value || game.phase !== 'fight') {
    return
  }
  let previous: number | undefined
  running.value = true
  stop = frameDrivers(canvas, Date.now)[0]!.start((stamp) => {
    if (!running.value) {
      return
    }
    const now = stamp ?? Date.now()
    const interval = Math.min(250, Math.max(0, now - (previous ?? now)))
    previous = now
    const tick = game.battle.tick
    game.advance(interval * speed.value)
    if (tick !== game.battle.tick || game.phase !== 'fight') {
      update()
    }
  })
}
function mount() {
  if (!visible || !ready || canvas || panel.value !== 0) {
    return
  }
  const id = ++serial
  wx.createSelectorQuery()
    .select('#stage')
    .fields({ node: true, size: true })
    .exec(([box]) => {
      if (id !== serial) {
        return
      }
      try {
        if (!box?.node || !box.width || !box.height) {
          throw new Error('无法读取远征画布')
        }
        box.node.width = 720
        box.node.height = 324
        const context = box.node.getContext('2d')
        if (!context) {
          throw new Error('需要 Canvas 2D')
        }
        ctx = context
        canvas = box.node
        fault.value = ''
        update()
      }
      catch (e) {
        ctx = canvas = undefined
        fault.value = String(e)
      }
    })
}
function release() {
  serial++
  pause()
  canvas = ctx = undefined
}
function hide() {
  visible = false
  revision++
  release()
}
const archive = createArchive(game, guild, {
  get: key => wx.getStorageSync(key),
  set: (key, value) => wx.setStorageSync(key, value),
  remove: key => wx.removeStorageSync(key),
})
const book = ref(archive.info())
const pending = ref('')
const blocked = ref(false)
const busy = ref(false)
const expanded = ref('')
const endpoint = ref('')
const password = ref('')
let reconnect = false
let alive = true
function refresh() {
  book.value = archive.info()
  town.value = game.town()
  output.value = ''
  update()
}
function localSave() {
  try {
    archive.save()
    return true
  }
  catch {
    prompt.value = '尚未落盘，进度仍在内存中。请检查存储后重试保存。'
    return false
  }
  finally {
    book.value = archive.info()
  }
}
async function synchronize(mode: 'connect' | 'sync' | 'cloud' | 'local' | 'copy' = 'sync') {
  if (busy.value || blocked.value || game.phase === 'fight' || game.phase === 'victory' || book.value.unsaved) {
    return
  }
  busy.value = true
  pending.value = ''
  prompt.value = '同步中…'
  ++revision
  try {
    if (mode === 'connect') {
      const cloud = await connectSaveCloud({ endpoint: endpoint.value.trim(), token: password.value, request: wx.request.bind(wx) })
      if (!alive) {
        return
      }
      archive.connect(cloud)
      password.value = ''
      expanded.value = ''
    }
    const choice
      = mode === 'copy'
        ? { copyTo: book.value.rows[book.value.conflict!.copy]!.id }
        : mode === 'cloud' || mode === 'local'
          ? mode
          : undefined
    const message = await archive.sync(choice)
    reconnect = false
    if (alive) {
      prompt.value = message
    }
  }
  catch (error) {
    reconnect = mode === 'sync' && book.value.online
    if (alive) {
      prompt.value = String(error).includes('Different save account')
        ? '这个槽位已绑定其他账号，请换用空槽。'
        : '同步失败，未确认的进度保留在本机。请检查地址、令牌或网络。'
    }
  }
  finally {
    if (alive) {
      busy.value = false
      refresh()
    }
    else {
      archive.connect()
    }
  }
}
function network(e: { isConnected: boolean }) {
  if (e.isConnected && reconnect && visible && !book.value.conflict) {
    void synchronize()
  }
}
function endPage() {
  alive = false
  hide()
  password.value = ''
  wx.offNetworkStatusChange?.(network)
  if (!busy.value) {
    archive.connect()
  }
}
function setEndpoint(e: { detail: { value: string } }) {
  endpoint.value = e.detail.value
}
function setPassword(e: { detail: { value: string } }) {
  password.value = e.detail.value
}
function act(cmd: string, i = 0) {
  if (busy.value) {
    return
  }
  if (blocked.value && cmd !== 'switch') {
    panel.value = 4
    return
  }
  pending.value = ''

  const token = ++revision
  prompt.value = ''
  try {
    switch (cmd) {
      case 'tab':
        if (game.phase === 'fight' && i !== 0) {
          prompt.value = '远征结束后才能回营。'
          return
        }
        if (panel.value !== i) {
          expanded.value = ''
          password.value = ''
          release()
          panel.value = i
          if (i === 0) {
            wx.nextTick(mount)
          }
        }
        break
      case 'discard':
        if (game.discard()) {
          prompt.value = '已放弃未入账的奖励。'
        }
        break
      case 'start':
        if (!canvas) {
          prompt.value = '画布尚未就绪，请稍后再试。'
          return
        }
        prompt.value = game.start(i)
        if (!prompt.value) {
          run()
        }
        break
      case 'pause':
        if (running.value) {
          pause()
        }
        else {
          run()
        }
        break
      case 'step':
        pause()
        for (let n = 0; n < 10; n++) {
          game.step()
        }
        break
      case 'speed':
        speed.value = speed.value === 1 ? 4 : 1
        break
      case 'auto':
        game.control()
        break
      case 'cast':
        prompt.value = game.cast(i)
        break
      case 'count':
        count.value = i
        break
      case 'switch':
        prompt.value = archive.use(i)
        blocked.value = false
        expanded.value = ''
        password.value = ''
        reconnect = false
        refresh()
        return
      case 'save':
        if (localSave()) {
          prompt.value = '本机进度已保存。'
        }
        return
      case 'disconnect':
        archive.connect()
        reconnect = false
        book.value = archive.info()
        prompt.value = '已断开，本地进度保留。'
        return
      case 'remove':
        archive.clear()
        refresh()
        prompt.value = '已清空本机槽位，同步后才会删除云端进度。'
        return
      case 'import':
        archive.restore(raw.value)
        raw.value = ''
        refresh()
        prompt.value = '已导入并保存。'
        return
      case 'export': {
        output.value = archive.export()
        wx.setClipboardData({
          data: output.value,
          success() {
            if (token === revision) {
              prompt.value = '已复制角色存档。'
            }
          },
          fail() {
            if (token === revision) {
              prompt.value = '请长按下方文本复制。'
            }
          },
        })
        break
      }
    }
    update()
  }
  catch (error) {
    prompt.value = `操作失败：${String(error)}`
  }
}
function confirmAction() {
  const action = pending.value
  pending.value = ''
  if (action === 'local' || action === 'cloud') {
    void synchronize(action)
  }
  else if (action) {
    act(action)
  }
}
function transact(cmd: GuildCommand, i = 0) {
  revision++
  if (busy.value || blocked.value) {
    return
  }
  const result = game.trade(cmd, i, panel.value === 3 ? count.value : 1)
  prompt.value
    = result
      || {
        claim: '已入账，成长属性将在下次战斗生效。',
        learn: '天赋已生效。',
        refund: '天赋点已全部退还。',
        buy: '购买成功。',
        sell: '已售出。',
        enhance: '强化成功。',
        craft: '合成成功。',
      }[cmd]
  if (result && cmd === 'claim') {
    update()
  }
  if (!result) {
    if (localSave() && game.phase !== 'victory' && book.value.online) {
      void synchronize()
    }
    town.value = game.town()
    output.value = ''
    update()
  }
}
function paste(e: { detail: { value: string } }) {
  raw.value = e.detail.value
}
onReady(() => {
  try {
    prompt.value = archive.start()
  }
  catch {
    blocked.value = true
    panel.value = 4
    prompt.value = '读取失败，原档保留。请切换到其他槽位。'
  }
  refresh()
  wx.onNetworkStatusChange?.(network)
  ready = true
  wx.nextTick(mount)
})
onShow(() => {
  visible = true
  mount()
  if (reconnect && ready && !book.value.conflict) {
    void synchronize()
  }
})
onHide(hide)
onUnload(endPage)
</script>

<template>
  <view class="desk">
    <view class="bar"><text class="rank">Lv.{{ hero.level }} 潮汐剑士</text><text class="kicker">天赋 {{ hero.points }} 点</text><text class="gold">{{ hero.gold }} 金</text></view>
    <view class="readout"><text>{{ hero.stats }}</text><text>{{ hero.xp }} / {{ hero.next }} XP</text></view>
    <view class="rail"><view class="gain" :style="`width:${hero.percent}%`" /></view>
    <view class="row library"><button v-for="(name, i) in tabs" :id="`tab${i}`" :key="name" :class="{ chosen: panel === i }" :disabled="hero.phase === 'fight' && i !== 0" @tap="act('tab', i)">{{ name }}</button></view>
    <view v-if="book.unsaved" class="row"><text class="danger">存储失败，请勿退出</text><button id="retrySave" @tap="act('save')">重试保存</button></view>
    <view v-if="panel === 0">
      <canvas id="stage" type="2d" class="field" :disable-scroll="true" />
    </view>
    <view v-if="fault && panel === 0" class="row"><text>{{ fault }}</text><button id="retry" @tap="mount">重试</button></view>
    <view v-if="panel === 0">
      <view class="bar"><text class="kicker">生命 {{ hero.hero }}</text><text class="clock">{{ hero.elapsed }}</text><text class="danger">{{ hero.label }} {{ hero.enemy }}</text></view>
      <view v-if="hero.phase === 'fight'">
        <view class="row"><button id="toggle" class="accent" @tap="act('pause')">{{ running ? '暂停' : '继续' }}</button><button id="step" @tap="act('step')">＋0.5 s</button><button id="pace" @tap="act('speed')">{{ speed }}× 速度</button><button id="pilot" @tap="act('auto')">{{ hero.automatic ? '改手动' : '改自动' }}</button></view>
        <view v-if="!hero.automatic" class="row skills"><button v-for="s in hero.action" :id="`ability${s.no}`" :key="s.id" :disabled="!s.available" @tap="act('cast', s.no)">{{ s.name }}</button></view>
        <view class="caption">{{ hero.enemyAction || '交战中' }} · {{ hero.automatic ? '自动选招，重锤临近时优先打断或护盾。' : '潮斩 → 逐浪 → 断潮，注意打断重锤。' }}</view>
      </view>
      <view v-else-if="hero.phase === 'victory'" class="reward">
        <view class="rank">远征胜利 · 待领取</view>
        <view class="caption">{{ hero.expected }}</view>
        <view class="row"><button id="claim" class="accent" @tap="transact('claim')">领取战利品</button></view>
        <view v-if="hero.blocked" class="row library"><button id="discard" class="warn" @tap="act('discard')">放弃本场未入账奖励</button></view>
      </view>
      <view v-else>
        <view v-if="hero.phase === 'defeat'" class="caption">远征失败，未发放奖励。可回营调整装备与天赋。</view>
        <view class="row"><button id="shoal" class="accent" @tap="act('start', 0)">浅滩远征</button><button id="rift" :disabled="hero.level < 2" @tap="act('start', 1)">{{ hero.level < 2 ? '深渊 · 2级解锁' : '深渊远征' }}</button></view>
        <view class="reward"><view class="bar"><text class="gold">上次收获</text><text class="clock">已结算 {{ hero.wins }} 场</text></view><view class="caption">{{ hero.loot }}</view></view>
      </view>
    </view>
    <view v-else-if="panel === 1">
      <view class="readout"><text>天赋树 · {{ hero.points }} 点可用</text><text>重置返还已用点数</text></view>
      <view v-for="(talent, i) in town.talents" :key="talent.id" class="row shop">
        <view class="details"><view class="name">{{ talent.name }} {{ talent.rank }}/{{ talent.max }} · {{ talent.gain }}</view><view class="caption">{{ talent.need }}</view></view>
        <button :id="`learn${i}`" :disabled="!talent.ready" :class="{ chosen: talent.ready }" @tap="transact('learn', i)">{{ talent.cost }}</button>
      </view>
      <view class="row"><button id="refund" @tap="transact('refund')">重置天赋</button></view>
    </view>
    <view v-else-if="panel === 2">
      <view class="caption">持有 · {{ town.bag }}</view>
      <view class="section">装备强化</view>
      <view v-for="(piece, i) in town.gear" :key="piece.id" class="row shop"><view class="details"><view class="name">{{ piece.name }} +{{ piece.rank }} · {{ piece.gain }}</view><view class="caption">{{ piece.need }}</view></view><button :id="`gear${i}`" :disabled="piece.rank === piece.max" @tap="transact('enhance', i)">强化</button></view>
      <view class="section">材料合成</view>
      <view v-for="(recipe, i) in town.recipes" :key="recipe.id" class="row shop"><view class="details"><view class="name">{{ recipe.out }}</view><view class="caption">{{ recipe.need }}</view></view><button :id="`craft${i}`" class="chosen" @tap="transact('craft', i)">合成</button></view>
    </view>
    <view v-else-if="panel === 3">
      <view class="row library"><text class="clock">每次交易</text><button v-for="n in sizes" :id="`qty${n}`" :key="n" :class="{ chosen: count === n }" @tap="act('count', n)">× {{ n }}</button></view>
      <view v-for="(item, i) in town.items" :key="item.id" class="row shop">
        <view class="good"><view class="name">{{ item.name }} ×{{ item.count }}</view><view class="caption">{{ item.buy ? `库存 ${item.stock}` : '仅收购' }}</view></view>
        <button :id="`buy${i}`" :disabled="!item.buy" @tap="transact('buy', i)">{{ item.buy ? `买 ${item.buy * count} 金` : '不售' }}</button><button :id="`sell${i}`" :disabled="!item.sell" @tap="transact('sell', i)">卖 {{ item.sell * count }} 金</button>
      </view>
    </view>
    <view v-else>
      <view class="readout"><text class="kicker">旅途记录 · 0{{ book.selected + 1 }}</text><text class="clock">{{ busy ? '同步中' : book.online ? '服务已连接' : '仅本机' }}</text></view>
      <view v-for="r in book.rows" :key="r.id" class="row slot" :class="{ current: r.i === book.selected }">
        <text class="slot-no">0{{ r.i + 1 }}</text>
        <view class="subject"><view class="name">{{ r.summary }}</view><view class="meta">{{ r.status }}</view></view>
        <button :id="`slot${r.i}`" :class="{ chosen: r.i === book.selected }" :disabled="busy || r.damaged || hero.phase === 'victory' || book.unsaved || (r.i === book.selected && !blocked)" @tap="act('switch', r.i)">{{ r.i === book.selected && !blocked ? '当前' : '切换' }}</button>
      </view>
      <view v-if="hero.phase === 'victory'" class="feedback">请先回远征领取战利品。</view>
      <view v-else-if="!blocked">
        <view v-if="book.conflict" class="reward">
          <view class="gold">进度分叉 · 请选择</view>
          <view class="readout"><text>本机</text><text>{{ book.conflict.local }}</text></view>
          <view class="readout"><text>云端 r{{ book.conflict.revision }}</text><text>{{ book.conflict.cloud }}</text></view>
          <view v-if="book.conflict.copy !== -1" class="row"><button id="copy" class="chosen" :disabled="busy" @tap="synchronize('copy')">保留两份 · 本机另存至 0{{ book.conflict.copy + 1 }}</button></view>
          <view class="row"><button id="preferLocal" :disabled="busy" @tap="pending = 'local'">以本机为准</button><button id="preferCloud" :disabled="busy" @tap="pending = 'cloud'">以云端为准</button></view>
        </view>
        <view v-if="pending" class="reward">
          <view class="danger">{{ pending === 'local' ? '将用本机版本覆盖云端进度。' : pending === 'cloud' ? '将用云端版本替换本机进度。' : pending === 'remove' ? '将清空当前角色，下次同步也会清空对应云档。' : '将用导入内容替换当前角色。' }}</view>
          <view class="row"><button id="cancel" @tap="pending = ''">取消</button><button id="confirm" class="warn" @tap="confirmAction">确认</button></view>
        </view>
        <view v-if="!pending" class="row">
          <button id="save" :disabled="busy" @tap="act('save')">保存到本机</button>
          <button v-if="book.online" id="sync" class="accent" :disabled="busy || book.unsaved" @tap="synchronize('sync')">同步当前档</button>
          <button v-else id="configure" class="accent" :disabled="busy" @tap="expanded = expanded === 'cloud' ? '' : 'cloud'">连接云存档</button>
        </view>
        <view v-if="expanded === 'cloud' && !book.online" class="reward">
          <view class="name">连接自己的存档服务</view>
          <input id="endpoint" class="code wide" :value="endpoint" :disabled="busy" placeholder="HTTPS 服务地址" @input="setEndpoint">
          <input id="password" class="code wide" password :value="password" :disabled="busy" :maxlength="128" placeholder="访问令牌（不保存到本机）" @input="setPassword">
          <view class="row"><button id="connect" class="chosen" :disabled="busy || book.unsaved" @tap="synchronize('connect')">连接并同步当前档</button></view>
        </view>
        <view v-if="!pending" class="row library"><button id="bag" @tap="expanded = expanded === 'bag' ? '' : 'bag'">行囊明细</button><button id="tools" @tap="expanded = expanded === 'tools' ? '' : 'tools'">管理存档</button><button v-if="book.online" id="disconnect" :disabled="busy" @tap="act('disconnect')">断开连接</button></view>
        <view v-if="expanded === 'bag'">
          <view v-for="item in town.items" :key="item.id" class="readout"><text>{{ item.name }}</text><text>{{ item.count }} / {{ item.capacity }}</text></view>
        </view>
        <view v-if="expanded === 'tools' && !pending">
          <view class="row"><button id="export" @tap="act('export')">复制存档</button><button id="delete" class="warn" :disabled="busy || book.unsaved || book.rows[book.selected].empty" @tap="pending = 'remove'">清空本机槽位</button></view>
          <view class="row"><input id="data" class="code" :value="raw" :maxlength="1048576" placeholder="粘贴远征或旧版角色存档" @input="paste"><button id="import" :disabled="busy || book.unsaved" @tap="pending = 'import'">导入</button></view>
        </view>
      </view>
      <view v-if="!prompt" class="caption">领奖、交易和养成自动保存。{{ book.online ? '切换角色后可手动同步；新结算会自动同步。' : '连接同一服务与账号，即可在另一台设备续玩。' }}</view>
    </view>
    <view v-if="prompt" id="notice" class="feedback">{{ prompt }}</view>
    <view v-else-if="panel === 0 && hero.phase !== 'fight'" class="caption">远征获胜后领取材料，到锻坊熔炼星钢、强化潮刃。已结算的进度会自动保存到 0{{ book.selected + 1 }}。</view>
    <text v-if="panel === 4 && expanded === 'tools' && output" user-select class="json">{{ output }}</text>
  </view>
</template>

<style src="../showcase/studio.css"></style>

<style>
.rank, .gold { font-size: 16px; font-weight: 600; }
.gold { color: #ffcc80; }
.danger { font-size: 12px; color: #ffa480; }
.rail { height: 5px; margin: 9px 0 12px; overflow: hidden; background: #2b3b54; border-radius: 3px; }
.gain { height: 5px; background: #77e2d0; }
.field { display: block; width: 100%; height: 310.5rpx; margin: 10px 0; }
.reward { padding: 12px; margin-top: 12px; background: #1c2b45; border-radius: 9px; }
.skills { flex-wrap: wrap; }
.skills button { flex: 1 0 29%; }
.row button[disabled] { color: #91a6c2; background: #182840; }
.shop { padding: 8px 0; border-bottom: 1px solid #293951; }
.name { font-size: 14px; font-weight: 600; }
.details { width: 66%; }
.good { width: 38%; }
.shop .caption { margin-top: 2px; }
.section { margin: 14px 0 0; font-size: 13px; color: #77e2d0; }
.feedback { margin-top: 13px; font-size: 13px; line-height: 22px; color: #ffce85; }
.code { box-sizing: border-box; width: 70%; height: 40px; padding: 0 10px; font-size: 13px; background: #21324f; border-radius: 7px; }
.slot { padding: 10px 9px; margin-top: 8px; background: #19273f; border: 1px solid #273955; border-radius: 8px; }
.current { background: #1b3446; border-color: #77e2d0; }
.slot .slot-no { width: 32px; font: 600 18px monospace; color: #a7b9d7; }
.current .slot-no { color: #77e2d0; }
.slot .meta { margin-top: 4px; font-size: 12px; color: #bdcce1; }
.slot button { flex: 0 0 65px; }
.current button[disabled] { color: #77e2d0; background: #1b3446; }
.wide { width: 100%; margin-top: 8px; }
.json { display: block; margin-top: 9px; font-size: 12px; word-break: break-all; }
</style>
