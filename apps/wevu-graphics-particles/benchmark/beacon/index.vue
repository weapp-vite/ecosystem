<script setup lang="ts">
import type { ResourceReport } from '@wevu/pixijs/resources'
import { createResourceSource } from '@wevu/pixijs/resources'
import { onHide, onReady, onShow, onUnload, ref } from 'wevu'
import { paintHarbor } from './art'
import { createBeacon } from './beacon'
import library from './ports.json'

definePageJson({
  navigationBarTitleText: '灯塔邮航 · 资源补给',
  navigationBarBackgroundColor: '#10192f',
  navigationBarTextStyle: 'white',
})
const lanes = [1, 2, 3]
const progress = ref({ version: 0, name: '装载中', delivered: 0, target: -1, score: 0, previous: 0, next: 0, cache: 0 })
const notice = ref('正在校验本机资源…')
const move = ref('')
const settings = ref(false)
const busy = ref(true)
const release = ref(false)
const issue = ref(false)
const endpoint = ref('')
let session: ReturnType<typeof createBeacon> | undefined
let ctx: CanvasRenderingContext2D | undefined
let visible = true
let closed = false
let serial = 0
function render() {
  if (ctx && session && progress.value.version) {
    paintHarbor(ctx, session.port, progress.value.delivered)
  }
}
function refresh() {
  if (session && !closed) {
    progress.value = session.state
    render()
  }
}
function canvas() {
  if (!visible || closed) {
    return
  }
  const token = ++serial
  wx.createSelectorQuery()
    .select('#harbor')
    .fields({ node: true, size: true })
    .exec(([result]) => {
      if (closed || serial !== token) {
        return
      }
      const node = result?.node
      if (node) {
        node.width = 720
        node.height = 420
        ctx = node.getContext('2d')
      }
      if (!ctx) {
        notice.value = '无法读取画布，请重试。'
        issue.value = true
        return
      }
      render()
    })
}
async function start() {
  busy.value = true
  try {
    session?.dispose()
    session = createBeacon(
      {
        get: key => wx.getStorageSync(key),
        set: (key, data) => wx.setStorageSync(key, data),
        remove: key => wx.removeStorageSync(key),
      },
      library,
    )
    const result = await session.start()
    if (closed) {
      return
    }
    refresh()
    issue.value = false
    notice.value = result
    wx.nextTick(canvas)
  }
  catch {
    if (!closed) {
      issue.value = true
      notice.value = '启动失败。请检查本机存储后重试。'
    }
  }
  finally {
    if (!closed) {
      busy.value = false
    }
  }
}
function deliver(index: number) {
  if (!session || !progress.value.version) {
    return
  }
  if (index === -1) {
    session.reset()
    move.value = ''
  }
  else {
    move.value = session.deliver(index)
  }
  refresh()
}
function report(prefix: string, r: ResourceReport) {
  return `${prefix} v${r.version} · 新增 ${r.downloaded} 件 / ${r.bytes} B · 复用 ${r.reused} 件`
}
async function change(action: string) {
  if (!session || busy.value || closed || !progress.value.version) {
    return
  }
  const source = session
  busy.value = true
  issue.value = false
  release.value = false
  notice.value = '正在校验资源，投递不受影响…'
  let feedback = ''
  try {
    if (action === 'next' || action === 'remote') {
      const remote
        = action === 'remote'
          ? createResourceSource({ origin: endpoint.value.trim(), channel: 'beacon', request: wx.request.bind(wx) })
          : undefined
      feedback = report(remote ? '远程预载' : '随包预载', await source.preload(remote))
    }
    else if (action === 'apply') {
      feedback = report('已切换', await source.apply())
    }
    else if (action === 'rollback') {
      source.rollback()
      feedback = `已恢复 v${source.state.version}，投递进度保留。`
    }
    else if (action === 'bad') {
      await source.checkFailure()
      feedback = '异常：错误包未被拦截。'
    }
    else {
      const freed = source.clean(action === 'release')
      feedback = `已回收 ${freed} B，保留${source.state.previous ? '当前与回滚' : '当前'}版本。`
    }
  }
  catch (error) {
    const detail = String(error)
    if (detail.includes('integrity mismatch')) {
      feedback = `校验失败 · 拒绝损坏包，仍使用 v${progress.value.version}。`
    }
    else if (detail.includes('Not a newer')) {
      feedback = '没有更新的航线版本。'
    }
    else if (detail.includes('budget')) {
      feedback = '缓存空间不足，请先回收旧资源。'
    }
    else {
      feedback = action === 'remote' ? '预载失败，请检查服务地址、网络和资源清单。' : '更新未生效，当前航线保持不变。'
    }
    if (!closed) {
      issue.value = true
    }
  }
  finally {
    if (!closed) {
      refresh()
      busy.value = false
      notice.value = feedback
    }
  }
}
function input(e: { detail: { value: string } }) {
  endpoint.value = e.detail.value
}
onReady(() => {
  void start()
})
onShow(() => {
  visible = true
  if (session && !ctx && progress.value.version) {
    canvas()
  }
})
onHide(() => {
  visible = false
  serial++
  ctx = undefined
})
onUnload(() => {
  closed = true
  ctx = undefined
  session?.dispose()
})
</script>

<template>
  <view class="desk">
    <view class="bar"><view class="title">{{ progress.name }} <text class="kicker">v{{ progress.version }}</text></view><text class="points">{{ progress.score }} 分 · {{ progress.delivered }} / 5 封</text></view>
    <canvas id="harbor" class="harbor" type="2d" :disable-scroll="true" />
    <view v-if="progress.delivered < 5" class="row"><button v-for="n in lanes" :id="`lane${n}`" :key="n" :class="{ accent: n === progress.target + 1 }" :disabled="!progress.version" @tap="deliver(n - 1)">信标 {{ n }}</button></view>
    <view v-else class="row"><button id="again" class="accent" @tap="deliver(-1)">重新出航</button></view>
    <view class="caption">{{ move || '选择发光的信标，替灯塔送出五封信。' }}</view>
    <view class="supply">
      <view class="bar"><text class="heading">资源补给</text><text class="clock">缓存 {{ progress.cache }} B</text></view>
      <view class="readout"><text>运行 v{{ progress.version }}</text><text>{{ progress.next ? `待切换 v${progress.next}` : '暂无预载' }}</text><text>{{ progress.previous ? `可回滚 v${progress.previous}` : '暂无备份' }}</text></view>
      <view v-if="!progress.version" class="row"><button id="retry" :disabled="busy" @tap="start">重试</button></view>
      <view v-else class="row"><button id="preload" :disabled="busy || progress.version >= 3" @tap="change('next')">{{ progress.version >= 3 ? '随包最新' : `预载 v${progress.version + 1}` }}</button><button id="apply" class="chosen" :disabled="busy || !progress.next" @tap="change('apply')">应用更新</button><button id="rollback" :disabled="busy || !progress.previous" @tap="change('rollback')">回滚</button></view>
      <view id="notice" class="status" :class="{ issue }">{{ notice }}</view>
    </view>
    <view class="row library"><button id="bad" :disabled="busy || !progress.version" @tap="change('bad')">验证坏包</button><button id="collect" :disabled="busy || !progress.version" @tap="change('clean')">回收闲置</button><button id="network" @tap="settings = !settings">{{ settings ? '收起设置' : '远程资源' }}</button></view>
    <view v-if="settings">
      <view class="caption">连接自己的资源服务 · beacon 频道</view>
      <view class="row"><input id="origin" class="origin" :value="endpoint" placeholder="HTTPS 服务地址" @input="input"><button id="download" :disabled="busy || !endpoint || !progress.version" class="chosen" @tap="change('remote')">远程预载</button></view>
      <view v-if="progress.previous && !release" class="row"><button id="release" class="warn" :disabled="busy" @tap="release = true">清除备份与闲置资源</button></view>
      <view v-if="release" class="row"><button id="cancel" @tap="release = false">取消</button><button id="confirm" class="warn" :disabled="busy" @tap="change('release')">确认放弃回滚</button></view>
    </view>
    <view v-else class="caption">前 3 版可离线体验。预载不改画面，切换保留积分。回收闲置将取消预载，不删除回滚版本。</view>
  </view>
</template>

<style src="../showcase/studio.css"></style>

<style>
.harbor { display: block; width: 100%; height: 402.5rpx; margin: 10px 0; }
.points { font-size: 14px; font-weight: 600; color: #ffcc80; }
.supply { padding: 12px; margin: 16px 0 10px; background: #192940; border: 1px solid #304360; border-radius: 10px; }
.heading { font-size: 16px; font-weight: 600; }
.status { margin-top: 10px; font-size: 13px; line-height: 20px; color: #77e2d0; }
.issue { color: #ffbd91; }
.origin { box-sizing: border-box; width: 67%; height: 40px; padding: 0 10px; font-size: 13px; background: #21324f; border-radius: 7px; }
.row button[disabled] { color: #8fa3c2; background: #152036; }
</style>
