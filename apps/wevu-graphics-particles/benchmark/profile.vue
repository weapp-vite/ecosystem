<script setup lang="ts">
import { onHide, onLoad, onReady, onUnload, ref } from 'wevu'
import { profileCounts } from './denseProfile'
import { openProfile } from './profileHost'

definePageJson({ navigationBarTitleText: 'P20-1 物理诊断', navigationBarBackgroundColor: '#10192f', navigationBarTextStyle: 'white' })
const info = wx.getDeviceInfo()
const device = `${info.platform} · ${info.model} · ${info.system} · SDK ${wx.getAppBaseInfo?.().SDKVersion ?? '未知'}`
const count = ref(10000)
const active = ref(false)
const completed = ref(0)
const title = ref('页面与 Worker 对照')
const sample = ref('')
const report = ref('')
const legend = '固定 1/60 秒、4 轮求解、持续施力取整至 1e-9。单位 ms/步，整步含施力、内核、抽检和位姿复制。分段会改变调用次数，不能替代整步。空窗只用 Worker 时钟，往返余量包含排队和宿主调度，非纯传输。Date.now 毫秒量化，零不代表无开销。'
let session: ReturnType<typeof openProfile> | undefined
let awake = false
let auto = false

function stop() {
  session?.stop()
  session = undefined
  if (awake) {
    wx.setKeepScreenOn({ keepScreenOn: false })
    awake = false
  }
  active.value = false
}
function cancel(reason: string) {
  if (active.value) {
    title.value = '已中断 · 样本不完整'
    report.value += `\n${reason}`
    stop()
  }
}
function choose(value: number) {
  if (!active.value && value !== count.value) {
    count.value = value
    completed.value = 0
    title.value = '页面与 Worker 对照'
    report.value = ''
    sample.value = ''
  }
}
async function begin(short: boolean) {
  if (active.value) {
    return
  }
  active.value = true
  completed.value = 0
  const amount = count.value
  sample.value = `${amount} 体 · ${short ? '短测 6+4 步，不作性能结论' : '预热 60 步，每组采样 20 步'} · 同一普通 WASM，无渲染和接触调试`
  report.value = ''
  let current: typeof session
  try {
    if (wx.canIUse('setKeepScreenOn')) {
      wx.setKeepScreenOn({ keepScreenOn: true })
      awake = true
    }
    current = openProfile(amount, short, (stage, done, row) => {
      if (current === session) {
        title.value = stage
        completed.value = done
        if (row) {
          report.value += `${row}\n\n`
        }
      }
    })
    session = current
    await current.run()
    if (current === session) {
      title.value = short ? '短测完成 · 输出一致' : '诊断完成 · 输出一致'
      stop()
    }
  }
  catch (error) {
    if (session === current) {
      cancel(String(error))
    }
  }
}
function copy() {
  wx.setClipboardData({ data: `P20-1 · ${device}\n${sample.value}\n${title.value} · ${completed.value}/10\n${legend}\n${report.value}` })
}
onLoad((query) => {
  auto = query?.mode === 'short'
})
onReady(() => {
  if (auto) {
    void begin(true)
  }
})
onHide(() => cancel('已切到后台，请重测'))
onUnload(stop)
</script>

<template>
  <view class="desk">
    <view class="bar">
      <text class="kicker">WEVU / P20-1</text>
      <text class="clock">{{ completed }} / 10 组</text>
    </view>
    <view class="title">{{ title }}</view>
    <view class="caption">{{ device }}</view>
    <view class="readout">刚体数量 · 球与旋转盒各半</view>
    <view class="row">
      <button v-for="n in profileCounts" :id="`load${n}`" :key="n" :disabled="active" :class="{ chosen: count === n }" @tap="choose(n)">{{ n }}</button>
    </view>
    <progress :percent="completed * 10" active-color="#7ee6cf" background-color="#21324f" stroke-width="5" />
    <view class="summary">{{ sample || '默认万体。相同步号正反序各测一轮，对照页面、Worker 单在途和双在途。不计屏幕刷新率。' }}</view>
    <view v-if="active" class="row">
      <button id="stop" class="warn" @tap="cancel('手动停止')">停止诊断</button>
    </view>
    <view v-else>
      <view v-if="report" class="row">
        <button id="copy" class="accent" @tap="copy">复制诊断报告</button>
      </view>
      <view class="row">
        <button id="run" :class="{ accent: !report }" @tap="begin(false)">开始诊断</button>
        <button id="quick" @tap="begin(true)">快速校验</button>
      </view>
    </view>
    <view class="caption">{{ active ? '请保持前台。页面组在主线程逐步求解，短暂停顿正常。' : '每轮都校验首尾位姿和逐步碰撞计数。切到后台将终止采样。' }}</view>
    <view v-if="report" class="summary report">{{ report }}</view>
    <view class="caption">{{ legend }}</view>
  </view>
</template>

<style src="./showcase/studio.css"></style>

<style>
progress { margin: 16px 0; }
.row button[disabled] { color: #b4c7e2; background: #21324f; }
.row .chosen[disabled] { color: #102738; background: #7ee6cf; }
.report { margin-top: 15px; white-space: pre-wrap; }
</style>
