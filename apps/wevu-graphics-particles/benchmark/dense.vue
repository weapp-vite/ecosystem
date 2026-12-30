<script setup lang="ts">
import type { Camera3D } from '@wevu/pixijs/3d'
import type { EventKind } from './denseTape'
import type { Transfer } from './denseTimeline'
import type { DenseMode } from './denseTouch'
import initLarge from '@wevu/pixijs/dense3d-large.wasm?init'
import initDense from '@wevu/pixijs/dense3d.wasm?init'
import { createDenseWorld3D, createInterpolatedRigidBatch3D, createRigidBatch3D } from '@wevu/pixijs/physics'
import { createWasmDenseWorld3D } from '@wevu/pixijs/physics-wasm'
import { onHide, onLoad, onReady, onUnload, ref } from 'wevu'
import { denseScene } from '../../../packages-runtime/wevu-pixijs/scripts/dense3D.mjs'
import { useCanvasBounds } from './canvasBounds'
import { denseAnalyzer, emptyAnalysis, incidentText } from './denseAnalyzer'
import { maxArchive, maxSteps } from './denseArchive'
import { defaults, densePlayback } from './denseProbe'
import { loadRecording, saveRecording } from './denseStorage'
import { emptyTape } from './denseTape'
import { denseTimeline } from './denseTimeline'
import { denseTouch } from './denseTouch'
import { runDenseWorker } from './denseWorker'
import { frameDrivers } from './scheduling'

definePageJson({ navigationBarTitleText: '3D 刚体联合压测', navigationBarTextStyle: 'black' })
const fromStudio = ref(false)
const selected = ref(5000)
const title = ref('正在准备刚体')
const detail = ref('')
const result = ref('')
const done = ref(false)
const timeline = ref('')
let profile = false
let startAnalysis = false
const now = Date.now
let warmup = 32
let frames = 120
let canvas: WechatMiniprogram.Canvas | undefined
let unsubscribe: (() => void) | undefined
let batch: ReturnType<typeof createRigidBatch3D | typeof createInterpolatedRigidBatch3D> | undefined
let unloaded = false
let generation = 0
let wasm = true
let endurance = false
let driven = false
let threaded = false
let smooth = false
const interactive = ref(false)
const mode = ref<DenseMode>('bodies')
const cut = ref(0)
let rect: Parameters<typeof denseTouch>[1]
let touch: ReturnType<typeof denseTouch> | undefined
const viewport = useCanvasBounds('#dense', () => touch?.cancel(), () => touch?.resize())
const debug = ref(false)
const paused = ref(false)
const tuning = ref(false)
const points = ref(true)
const normals = ref(true)
const speeds = ref(true)
const stepNumber = ref(0)
const pairs = ref(0)
const playback = densePlayback((seq, total) => {
  stepNumber.value = seq
  pairs.value = total
})
const clip = ref(emptyTape())
const playing = ref(false)
const library = ref(false)
const busy = ref(false)
const importing = ref(false)
const cancelled = ref(false)
const status = ref('')
const progress = ref('')
const preview = ref('')
const generated = ref(false)
const loaded = ref(false)
let text = ''
let outgoing = ''
let dialog = false
let saveLocal = false
function message(error: unknown) {
  busy.value = false
  dialog = false
  status.value = error instanceof Error ? error.message : String(error)
}
function cancelImport() {
  if (importing.value) {
    cancelled.value = true
    status.value = '正在取消导入'
  }
}
function transfer(reply: Transfer): 'cancel' | undefined {
  if (reply.type === 'checkpoint') {
    if (reply.importing) {
      if (reply.complete || cancelled.value) {
        importing.value = false
      }
      if (cancelled.value) {
        return 'cancel'
      }
    }
    return
  }
  if (reply.type === 'progress') {
    progress.value = `重建物理步 ${reply.done} / ${reply.total}`
    return
  }
  busy.value = importing.value = false
  progress.value = ''
  if (reply.error) {
    status.value = reply.error
  }
  else if (reply.code) {
    try {
      outgoing = reply.code
      generated.value = true
      preview.value = outgoing.length <= 64000 ? outgoing : ''
      if (saveLocal) {
        saveRecording(wx, outgoing)
      }
      status.value = `${saveLocal ? '已保存到本地' : '已生成复现码'} · ${outgoing.length} B`
    }
    catch (error) {
      message(error)
    }
  }
}
const analyzing = ref(false)
const pane = ref(0)
const auto = ref(false)
const threshold = ref(33)
const memoryAlerts = ref(-1)
const analysis = ref(emptyAnalysis())
const incident = ref('')
const analyzer = denseAnalyzer((view) => {
  analysis.value = view
})
function disarm() {
  auto.value = false
  analyzer.arm(0)
}
function toggleAuto() {
  auto.value = !auto.value
  analyzer.arm(auto.value ? threshold.value : 0)
}
function changeThreshold() {
  const values = [8, 16, 33, 50, 100]
  threshold.value = values[(values.indexOf(threshold.value) + 1) % values.length]!
  if (auto.value) {
    analyzer.arm(threshold.value)
  }
}
function showPane(value: number) {
  pane.value = value
}
function locate(id: number) {
  mode.value = 'follow'
  touch?.follow(id - 1)
}
const recorder = denseTimeline((state, running) => {
  if (state.mode === 'replay' && clip.value.mode !== 'replay') {
    // 仅在新世界第一帧抵达后退出读档界面，不提前解锁现场交互。
    if (library.value) {
      loaded.value = true
      library.value = busy.value = false
      text = status.value = ''
    }
    paused.value = true
    playback.pause(true)
    tuning.value = false
    if (mode.value === 'bodies') {
      mode.value = 'camera'
      touch?.setMode('camera')
      result.value = ''
    }
  }
  if (state.mode !== 'idle' && auto.value) {
    disarm()
  }
  incident.value = state.incident ? incidentText(state.incident) : ''
  playing.value = running
  clip.value = state
  progress.value = ''
}, transfer)
function files() {
  disarm()
  if (busy.value) {
    return
  }
  if (playing.value) {
    recorder.play()
  }
  if (!paused.value) {
    playback.pause(true)
    paused.value = true
  }
  library.value = !library.value
  generated.value = false
  text = outgoing = status.value = preview.value = ''
}
function exportClip(local: boolean) {
  if (busy.value) {
    return
  }
  busy.value = true
  saveLocal = local
  status.value = '正在压缩录制'
  recorder.command({ type: 'export' })
}
function inputCode(event: { detail: { value: string } }) {
  text = event.detail.value
}
function importClip(local: boolean) {
  if (busy.value || recorder.locked) {
    return
  }
  try {
    const code = local ? loadRecording(wx) : text.trim()
    if (!code || code.length > maxArchive) {
      throw new Error('请提供不超过 4 MiB 的复现码')
    }
    cancelled.value = false
    busy.value = importing.value = true
    status.value = '正在校验录制'
    recorder.command({ type: 'import', code })
  }
  catch (error) {
    message(error)
  }
}
function chooseFile() {
  if (typeof wx.chooseMessageFile !== 'function') {
    status.value = '宿主没有文件选择器，请粘贴复现码'
    return
  }
  dialog = true
  try {
    wx.chooseMessageFile({
      count: 1,
      type: 'file',
      extension: ['txt'],
      success({ tempFiles }) {
        try {
          const file = tempFiles[0]!
          if (!file || file.size > maxArchive) {
            throw new Error('请选择不超过 4 MiB 的录制文件')
          }
          text = String(wx.getFileSystemManager().readFileSync(file.path, 'utf8'))
          importClip(false)
        }
        catch (error) {
          message(error)
        }
      },
      fail: () => { status.value = '未选择文件，可粘贴复现码' },
      complete: () => { dialog = false },
    })
  }
  catch (error) {
    message(error)
  }
}
function copyCode() {
  if (typeof wx.setClipboardData !== 'function') {
    status.value = '请长按复现码复制'
    return
  }
  wx.setClipboardData({
    data: outgoing,
    fail() { status.value = '请长按复现码复制或导出文件' },
  })
}
function sendFile() {
  try {
    const path = `${wx.env.USER_DATA_PATH}/wevu-replay.txt`
    wx.getFileSystemManager().writeFileSync(path, outgoing, 'utf8')
    dialog = true
    const options = {
      filePath: path,
      success: () => { status.value = '录制文件已导出' },
      fail: () => { status.value = '未导出文件，可复制复现码' },
      complete: () => { dialog = false },
    }
    if (typeof wx.saveFileToDisk === 'function' && wx.canIUse('saveFileToDisk')) {
      wx.saveFileToDisk(options)
    }
    else {
      wx.shareFileMessage(options)
    }
  }
  catch (error) {
    message(error)
  }
}
function record() {
  disarm()
  recorder.command({ type: clip.value.mode === 'record' ? 'finish' : 'start' })
}
function markClip() {
  recorder.command({ type: 'mark' })
}
function leaveClip() {
  loaded.value = false
  recorder.command({ type: 'leave' })
}
function playClip() {
  recorder.play()
}
function seekAlert() {
  recorder.command({ type: 'seek', index: clip.value.triggerIndex })
}
function seekBy(delta: -1 | 1) {
  recorder.command({ type: 'offset', delta })
}
function seekClip(event: { detail: { value: number } }) {
  recorder.command({ type: 'seek', index: event.detail.value })
}
function jump(key: boolean, delta: -1 | 1) {
  recorder.command({ type: 'jump', key, delta })
}
function filterEvent(kind: EventKind) {
  recorder.command({ type: 'event', kind })
}
function nextPair() {
  recorder.command({ type: 'nextPair' })
}
const gravity = ref(defaults.gravity)
const bounce = ref(defaults.restitution)
const friction = ref(defaults.friction)
const selectedParam = ref(0)
const sliderValue = ref(0)
function chooseParam(index: number) {
  selectedParam.value = index
  sliderValue.value = index === 0 ? gravity.value : Math.round(100 * (index === 1 ? bounce.value : friction.value))
}
function setParam(raw: number) {
  const key = selectedParam.value
  const value = Math.max(0, Math.min(Math.round(raw), key === 0 ? 30 : 100))
  if (sliderValue.value === value) {
    return
  }
  sliderValue.value = value
  if (key === 0) {
    gravity.value = value
  }
  else if (key === 1) {
    bounce.value = value / 100
  }
  else {
    friction.value = value / 100
  }
  playback.tune({ gravity: gravity.value, restitution: bounce.value, friction: friction.value })
}
function slide(event: { detail: { value: number } }) {
  setParam(event.detail.value)
}
function restoreParams() {
  gravity.value = defaults.gravity
  bounce.value = defaults.restitution
  friction.value = defaults.friction
  chooseParam(selectedParam.value)
  if (touch) {
    playback.tune(defaults)
  }
}
function togglePause() {
  disarm()
  paused.value = !paused.value
  playback.pause(paused.value)
}
function toggleTune() {
  tuning.value = !tuning.value
}
function stepOnce() {
  playback.step()
}
function layer(index: number) {
  const visible = index === 0 ? points : index === 1 ? normals : speeds
  visible.value = !visible.value
  touch?.setLayers(Number(points.value) + Number(normals.value) * 2 + Number(speeds.value) * 4)
}
function handle(phase: 'start' | 'move' | 'end', event: Parameters<ReturnType<typeof denseTouch>['handle']>[1]) {
  if (!library.value && viewport.current) {
    touch?.handle(phase, event)
  }
}
function switchMode(value: DenseMode) {
  if (!touch) {
    return
  }
  const fallback = clip.value.mode === 'replay' ? 'camera' : 'bodies'
  mode.value = value === mode.value && (value === 'follow' || value === 'lens') ? fallback : value
  touch.setMode(mode.value)
  result.value = ''
}
function section() {
  cut.value = cut.value === 0 ? 5 : cut.value === 5 ? 2 : cut.value === 2 ? 8 : 0
  touch?.section(cut.value || undefined)
  result.value = ''
}
function toggleDebug() {
  if (recorder.locked) {
    return
  }
  debug.value = !debug.value
  if (!debug.value) {
    playback.pause(false)
    paused.value = tuning.value = false
    stepNumber.value = 0
  }
  touch?.setDebug(debug.value)
}
function resetCamera() {
  if (touch) {
    mode.value = touch.resetCamera()
    if (clip.value.mode === 'replay') {
      switchMode('camera')
    }
  }
  cut.value = 0
  result.value = ''
}
function cancelTouch(event: Parameters<ReturnType<typeof denseTouch>['cancel']>[0]) {
  touch?.cancel(event)
}
let warnings = 0
let monitoring = false
function warning() {
  warnings++
  if (analyzing.value) {
    memoryAlerts.value = warnings
  }
}
function unmonitor() {
  if (monitoring) {
    wx.offMemoryWarning(warning)
    monitoring = false
  }
}
function toggleAnalysis() {
  analyzing.value = !analyzing.value
  disarm()
  analyzer.enable(analyzing.value, profile
    ? (text) => {
        result.value = text
      }
    : undefined)
  if (!analyzing.value) {
    unmonitor()
    return
  }
  pane.value = 0
  warnings = 0
  memoryAlerts.value = -1
  if (wx.canIUse('onMemoryWarning') && typeof wx.onMemoryWarning === 'function' && typeof wx.offMemoryWarning === 'function') {
    wx.onMemoryWarning(warning)
    monitoring = true
    memoryAlerts.value = 0
  }
  if (!debug.value) {
    debug.value = true
    touch?.setDebug(true)
  }
}
function backToStudio() {
  wx.navigateBack({ fail: error => result.value = error.errMsg })
}
onLoad((query) => {
  fromStudio.value = query?.from === 'studio'
  profile = query?.profile === '1'
  selected.value = query?.count === '10000' ? 10000 : query?.count === '2000' ? 2000 : 5000
  mode.value = query?.mode === 'camera' ? 'camera' : 'bodies'
  interactive.value = mode.value === 'camera' || query?.mode === 'touch' || query?.mode === 'analyze'
  startAnalysis = query?.mode === 'analyze'
  smooth = interactive.value || query?.mode === 'smooth' || query?.mode === 'smooth-driven'
  threaded = smooth || query?.mode === 'worker' || query?.mode === 'worker-driven'
  driven = query?.mode === 'smooth-driven' || query?.mode === 'driven' || query?.mode === 'worker-driven'
  endurance = driven || query?.mode === 'endurance'
  if (endurance) {
    selected.value = 10000
  }
  wasm = endurance || query?.backend !== 'ts'
  if (query?.mode === 'short') {
    warmup = 8
    frames = 24
  }
})
function stop() {
  generation++
  if (analyzing.value) {
    toggleAnalysis()
  }
  library.value = loaded.value = busy.value = importing.value = cancelled.value = dialog = false
  text = outgoing = preview.value = status.value = ''
  playback.close()
  recorder.clear()
  touch = undefined
  unmonitor()
  unsubscribe?.()
  unsubscribe = undefined
  batch?.dispose()
  batch = undefined
}
function fail(reason: unknown) {
  interactive.value = false
  stop()
  done.value = true
  title.value = `压测中止：${String(reason)}`
}
async function run() {
  if (!canvas || unloaded) {
    return
  }
  stop()
  done.value = false
  result.value = ''
  timeline.value = ''
  const launched = now()
  const token = generation
  try {
    const count = selected.value
    const center = count / 200
    const camera: Camera3D = { position: [5 + 2.6 * center, 5 + 1.1 * center, 1.7 * center], target: [5, 5, center] }
    if (threaded) {
      const renderer = batch = smooth ? createInterpolatedRigidBatch3D(canvas, count, interactive.value) : createRigidBatch3D(canvas, count)
      renderer.resize(480, 480)
      const driver = frameDrivers(canvas, now)[0]!
      title.value = '独立物理线程 · 保持前台'
      detail.value = `${driver.name} · 480×480 · ${smooth ? '60 Hz 位姿插值' : '双缓冲'} · 预热 32 步 + ${driven ? '持续施力 5 分钟' : '采样 120 步'}`
      if (interactive.value) {
        touch = denseTouch(camera, rect, (text) => {
          result.value = text
        })
        touch.setMode(mode.value)
        if (cut.value) {
          touch.section(cut.value)
        }
        touch.setDebug(debug.value)
        if (startAnalysis) {
          startAnalysis = false
          toggleAnalysis()
        }
        title.value = '点按冲击 · 双指分别拖动'
        detail.value = '黄、紫连线跟随指尖 · 长按 350 ms 形成吸引力场'
      }
      unsubscribe = runDenseWorker(renderer, camera, driver, (text) => {
        if (token === generation) {
          result.value = text
          title.value = '独立线程压测完成'
          done.value = true
        }
      }, fail, driven, touch ? { input: touch, clock: playback, timeline: recorder, analyzer } : undefined)
      return
    }
    const init = count > 2000 ? initLarge : initDense
    const instance = wasm ? await init({}) : undefined
    if (unloaded || generation !== token) {
      return
    }
    const loaded = now()
    const { world, bodies } = denseScene(count, options => instance
      ? createWasmDenseWorld3D(instance, options)
      : createDenseWorld3D({ ...options, cellSize: 1.35 }))
    if ('start' in world) {
      world.start()
    }
    const built = now()
    const backend = instance ? ('nativeBackend' in instance ? `${instance.nativeBackend} WASM` : 'WXWebAssembly') : 'TS'
    const renderer = batch = createRigidBatch3D(canvas, bodies)
    renderer.resize(480, 480)
    const stream = renderer.depth && 'instanceStream' in world ? world.instanceStream(world.size - count) : undefined
    const force = driven && 'setCounterflow' in world ? world.setCounterflow : undefined
    if (driven && !force) {
      throw new Error('持续施力需要大容量 WASM 内核')
    }
    const drivers = frameDrivers(canvas, now)
    const driver = drivers.find(d => d.name === '画布尾') ?? drivers[0]!
    const depth = renderer.depth
    // 无深度的软件宿主代价较高，明确使用短测，仍逐帧计算并绘制全部实例。
    const pre = depth ? warmup : 8
    const limit = depth ? frames : 24
    title.value = '正在联合压测 · 保持前台'
    detail.value = `${backend} · ANGLE · ${depth ? '深度缓冲' : '中心排序'} · ${driver.name} · 480×480 · 预热 ${pre} 帧 + 采样 ${limit} 帧`
    if (endurance) {
      if (!stream || !depth || renderer.count !== 10000) {
        throw new Error('耐久需要万体 WASM 实例流和深度缓冲')
      }
      warnings = 0
      if (wx.canIUse('onMemoryWarning') && typeof wx.offMemoryWarning === 'function') {
        wx.onMemoryWarning(warning)
        monitoring = true
      }
      title.value = '万体耐久 0/5 · 保持前台'
      detail.value = `${driven ? '持续对流' : '自由衰减'} · ${backend} · ${driver.name} · 480×480 · 预热 ${pre} 帧 + 5×60 秒 · WASM ${stream.buffer.byteLength / 1024} KiB`
    }
    const intervals = new Float64Array(endurance ? 60001 : limit)
    // 仅诊断模式按秒聚合，采样结束后再序列化，避免逐帧 setData 干扰时序。
    const rows: number[][] = []
    let bucket = 0
    let origin = 0
    const histogram = endurance ? new Map<number, number>() : undefined
    let totalSlow = 0
    function finishProfile() {
      if (profile) {
        timeline.value = ['起始时间戳,结束时间戳,帧数,物理ms,提交ms,候选,接触,慢帧,峰值ms,峰值起点,峰值物理ms,峰值候选,峰值接触', ...rows.map(row => row.join(','))].join('\n')
      }
    }
    let firstDraw = 0
    let coldMax = 0
    let coldSlow = 0
    let minute = 0
    let elapsed = 0
    let checked = 0
    let steps = 0
    let i = -pre
    let previous = 0
    let start = 0
    let physics = 0
    let pack = 0
    let submit = 0
    let contacts = 0
    let candidates = 0
    let slow = 0
    let lastPhysics = 0
    let lastSubmit = 0
    let lastEnd = 0
    let slowPhysics = 0
    let slowSubmit = 0
    let peak = 0
    let digest = 0
    let reference = 0
    unsubscribe = driver.start(() => {
      try {
        const t = now()
        if (i > -pre && i <= 0) {
          coldMax = Math.max(coldMax, t - previous)
          if (t - previous > 1000 / 30) {
            coldSlow++
          }
        }
        if (i === 0) {
          detail.value += `\n加载 ${loaded - launched} · 建场 ${built - loaded} · 首次提交 ${firstDraw - launched} ms · 预热峰值 ${coldMax} ms · 慢帧 ${coldSlow}/${pre}`
          origin = start = t
        }
        if (i > 0) {
          const duration = t - previous
          if (duration <= 0) {
            throw new Error('时钟未前进')
          }
          if (i > intervals.length) {
            throw new Error('帧间隔样本超限')
          }
          if (profile) {
            const second = Math.floor((previous - origin) / 1000)
            if (!rows.length || second !== bucket) {
              bucket = second
              rows.push([previous, t, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])
            }
            const row = rows[rows.length - 1]!
            row[1] = t
            row[2]!++
            row[3]! += lastPhysics
            row[4]! += lastSubmit
            row[5]! += world.stats.candidatePairs
            row[6]! += world.stats.contacts
            if (duration > 1000 / 30) {
              row[7]!++
            }
            if (duration > row[8]!) {
              row[8] = duration
              row[9] = previous
              row[10] = lastPhysics
              row[11] = world.stats.candidatePairs
              row[12] = world.stats.contacts
            }
          }
          if (histogram) {
            histogram.set(duration, (histogram.get(duration) ?? 0) + 1)
          }
          intervals[i - 1] = duration
          peak = Math.max(peak, duration)
          if (duration > 1000 / 30) {
            slow++
            // 按上一帧占时最长的阶段分桶，不把宿主间隔计作物理求解。
            if (endurance && t - lastEnd <= Math.max(lastPhysics, lastSubmit)) {
              if (lastPhysics >= lastSubmit) {
                slowPhysics++
              }
              else {
                slowSubmit++
              }
            }
          }
        }
        if (endurance && i > 0 && t - start >= 60000) {
          const code = renderer.getError()
          if (code || !contacts || !reference || !stream || !Number.isFinite(physics + pack + submit)) {
            throw new Error(`耐久采样失败：WebGL ${code}，接触 ${contacts}`)
          }
          const span = t - start
          totalSlow += slow
          elapsed += span
          steps += i
          minute++
          const samples = intervals.subarray(0, i).sort()
          const mean = (total: number) => (total / i).toFixed(2)
          const line = [minute, (1000 * i / span).toFixed(2), samples[Math.ceil(i * 0.95) - 1], samples[Math.ceil(i * 0.99) - 1], `${(slow * 100 / i).toFixed(2)}%`, mean(physics), mean(physics + pack + submit), mean(candidates), mean(contacts), i, monitoring ? warnings : '不可用', peak, `${slowPhysics}:${slowSubmit}:${slow - slowPhysics - slowSubmit}`].join(' / ')
          result.value += `${minute === 1 ? '分钟 / FPS / P95 / P99 / 慢帧 / 物理含打包 / 总计 ms / 候选 / 接触 / 帧数 / 告警 / 峰值 / 慢帧主段（物理:提交:间隔）' : ''}\n${line}`
          if (minute === 5) {
            unsubscribe?.()
            unsubscribe = undefined
            unmonitor()
            result.value += `\n${elapsed} ms · ${steps} 步 · 巡检 ${checked} 体次 · WASM ${stream.buffer.byteLength / 1024} KiB · 初期摘要 ${reference}/${digest}`
            let remaining = Math.ceil(steps * 0.99)
            for (const [ms, frequency] of [...histogram!].sort(([a], [b]) => a - b)) {
              remaining -= frequency
              if (remaining <= 0) {
                result.value += `\n全程 ${(steps * 1000 / elapsed).toFixed(2)} FPS · P99 ${ms} ms · 慢帧 ${totalSlow}/${steps} (${(totalSlow * 100 / steps).toFixed(3)}%)`
                break
              }
            }
            finishProfile()
            title.value = '万体耐久完成 · 5/5'
            done.value = true
            return
          }
          title.value = `万体耐久 ${minute}/5 · 保持前台`
          start = t
          i = physics = pack = submit = candidates = contacts = slow = 0
          peak = slowPhysics = slowSubmit = 0
        }
        if (!endurance && i === limit) {
          unsubscribe?.()
          unsubscribe = undefined
          const code = renderer.getError()
          if (code) {
            throw new Error(`WebGL ${code}`)
          }
          intervals.sort()
          if (renderer.count !== count || contacts <= 0 || !reference || !Number.isFinite(physics + pack + submit)) {
            throw new Error('未获得有效碰撞样本')
          }
          const fps = 1000 * limit / (t - start)
          const mean = (ms: number) => (ms / limit).toFixed(2)
          result.value = `${fps.toFixed(2)} FPS · ${fps.toFixed(2)} Hz · 慢帧 ${(slow * 100 / limit).toFixed(1)}%
P50 / P95 / P99：${[0.5, 0.95, 0.99].map(n => intervals[Math.ceil(n * limit) - 1]).join(' / ')} ms
${stream ? '物理含打包' : '物理'} ${mean(physics)} · ${stream ? '相机' : '打包'} ${mean(pack)} · 提交 ${mean(submit)} · 合计 ${mean(physics + pack + submit)} ms/帧
${renderer.count} 实例 · 1 次绘制 · ${renderer.bytes} B/帧
首轮候选 ${candidates} · 接触 ${contacts} · 第 9–32 步接触/摘要 ${reference}/${digest}`
          finishProfile()
          title.value = '联合压测完成'
          done.value = true
          return
        }
        previous = t
        if (force) {
          // 按物理步计时，不受宿主帧率、分段和前后台墙钟影响。
          const phase = (steps + i + pre) / 60
          force(12 * Math.cos(phase * 4), 12 * Math.sin(phase * 4), 9 * Math.cos(phase * 3))
        }
        world.advance(1 / 60)
        if (endurance && i >= 0) {
          // 分摊巡检成本，每 100 帧覆盖所有动态体，避免分钟切点全量扫描。
          for (let j = 0; j < 100; j++) {
            const body = bodies[checked++ % count]!
            const p = body.position
            const v = body.velocity
            const w = body.angularVelocity
            if (!(p[0]! >= 0 && p[0]! <= 10 && p[1]! >= 0 && p[1]! <= 10 && p[2]! >= 0 && p[2]! <= 100)
              || !Number.isFinite(v[0]! + v[1]! + v[2]! + w[0]! + w[1]! + w[2]!)) {
              throw new Error(`刚体越界或速度无效：${(checked - 1) % count}`)
            }
          }
        }
        const a = now()
        renderer.pack(camera, stream)
        const b = now()
        renderer.draw()
        const end = now()
        if (i === -pre) {
          firstDraw = end
        }
        if (world.stats.steps !== 1 || depth !== renderer.depth) {
          throw new Error('物理步数或渲染后端变化')
        }
        if (i >= 0) {
          lastPhysics = a - t
          lastSubmit = end - a
          lastEnd = end
          physics += lastPhysics
          pack += b - a
          submit += end - b
          contacts += world.stats.contacts
          candidates += world.stats.candidatePairs
        }
        const frame = steps + i + pre
        if (frame >= 8 && frame < 32) {
          reference += world.stats.contacts
          digest = (Math.imul(digest, 31) + world.stats.contacts) | 0
        }
        i++
      }
      catch (reason) {
        fail(reason)
      }
    })
  }
  catch (reason) {
    if (generation === token) {
      fail(reason)
    }
  }
}
function selectCount(count: number, long = false, flow = false, independent = false, interpolate = false) {
  smooth = interpolate
  interactive.value = false
  threaded = independent
  driven = flow
  endurance = long
  if (long) {
    wasm = true
  }
  selected.value = count
  run()
}
function interact() {
  if (interactive.value) {
    selectCount(10000, false, false, true, true)
    return
  }
  mode.value = 'bodies'
  cut.value = 0
  debug.value = paused.value = tuning.value = false
  stepNumber.value = 0
  points.value = normals.value = speeds.value = true
  selectedParam.value = 0
  restoreParams()
  interactive.value = threaded = smooth = true
  endurance = driven = false
  selected.value = 10000
  run()
}
function copy() {
  wx.setClipboardData({ data: `P8-32 · ${detail.value}
${result.value}${timeline.value ? `\n${timeline.value}` : ''}` })
}
onReady(() => {
  wx.createSelectorQuery().select('#dense').fields({ node: true, size: true, rect: true }).exec(([item]) => {
    if (!item?.node) {
      fail('没有可用的 WebGL 画布')
      return
    }
    rect = viewport.attach(item)
    canvas = item.node
    run()
  })
})
onHide(() => {
  if (!dialog && !done.value) {
    interactive.value = false
    fail('切到后台，请重新测试')
  }
})
onUnload(() => {
  unloaded = true
  stop()
})
</script>

<template>
  <view class="study">
    <view class="stats">
      <button v-if="fromStudio" id="library" class="library" @tap="backToStudio">返回示例库</button>
      <text v-else>P8-32 / {{ selected }} 体</text>
      <text>{{ selected / 2 }} 球 + {{ selected / 2 }} 盒</text>
    </view>
    <canvas id="dense" class="surface" type="webgl" :disable-scroll="interactive" @touchstart="handle('start', $event)" @touchmove.stop="handle('move', $event)" @touchend="handle('end', $event)" @touchcancel="cancelTouch($event)" />
    <view v-if="interactive && analyzing && !library && clip.mode !== 'replay'" class="analysis">
      <view class="tools controls">
        <button id="phases" :class="{ active: pane === 0 }" @tap="showPane(0)">耗时</button>
        <button id="hotspots" :class="{ active: pane === 1 }" @tap="showPane(1)">热点</button>
        <button id="memory" :class="{ active: pane === 2 }" @tap="showPane(2)">内存</button>
        <button id="closeAnalysis" @tap="toggleAnalysis">关闭</button>
      </view>
      <view v-if="clip.mode === 'idle'" class="tools controls">
        <button id="arm" :class="{ recording: auto }" :disabled="paused" @tap="toggleAuto">{{ auto ? '取消自动录制' : '自动录制' }}</button>
        <button id="threshold" @tap="changeThreshold">超过 {{ threshold }} ms</button>
      </view>
      <view v-if="clip.incident" class="note">{{ incident }} · 正在收集后续步骤</view>
      <view v-else-if="auto" class="note">{{ analysis.age >= 60 ? '监测中 · 命中后再录 60 步' : '预录中 · 先保留 60 步' }}</view>
      <view v-if="pane === 0">
        <view class="stats readout"><text>近 {{ analysis.steps }} 步 · 均值 / 峰值 ms</text><text>最长间隔 {{ analysis.gap }} ms</text></view>
        <view class="timings">
          <view v-for="item in analysis.stages" :key="item.id" class="metric">
            <text>{{ item.name }}</text><text>{{ item.mean }} / {{ item.max }}</text>
          </view>
        </view>
        <view class="note">提交为 CPU 耗时，通信含排队。阶段峰值不相加。</view>
      </view>
      <view v-else-if="pane === 1">
        <view class="stats readout"><text>候选 {{ analysis.candidates }} / 步</text><text>接触 {{ analysis.contacts }} 对 / 步</text></view>
        <view class="tools controls">
          <button v-for="(item, rank) in analysis.bodies" :id="`hot-${rank}`" :key="item.id" @tap="locate(item.id)">#{{ item.id }} · {{ item.hits }} 次</button>
        </view>
        <view class="note">{{ analysis.zone }}</view>
        <view class="note">每 30 步按动态刚体的接触次数排名，点编号跟随。</view>
      </view>
      <view v-else>
        <view class="stats readout"><text>已跟踪 {{ analysis.bytes }} MiB</text><text>峰值 {{ analysis.peak }} MiB</text></view>
        <view class="memory-plot">
          <view v-for="bar in analysis.bars" :key="bar.slot" class="memory-sample" :style="`height:${bar.height}%`" />
        </view>
        <view class="note">WASM {{ analysis.wasm }} · 快照 {{ analysis.snapshots }} MiB · 告警 {{ memoryAlerts >= 0 ? memoryAlerts : '不可用' }}</view>
        <view class="note">最近 30 次采样 · Worker 主要缓冲区，非进程总内存。</view>
      </view>
    </view>
    <view v-if="interactive && library" class="archive">
      <view class="tools controls">
        <button v-if="importing" id="cancelImport" :disabled="cancelled" @tap="cancelImport">取消导入</button>
        <button v-else id="back" :disabled="busy" @tap="files">返回</button>
        <button v-if="clip.mode === 'replay'" id="save" class="active" :disabled="busy" @tap="exportClip(true)">保存本地</button>
        <button v-else id="load" class="active" :disabled="busy" @tap="importClip(true)">读取本地</button>
        <button v-if="clip.mode === 'replay'" id="export" :disabled="busy" @tap="exportClip(false)">导出</button>
        <button v-else id="file" :disabled="busy" @tap="chooseFile">选择文件</button>
      </view>
      <view v-if="clip.mode === 'replay'">
        <view class="note">{{ clip.length }} 步 · {{ clip.keys }} 个关键帧 · 本地仅保留最近一次保存</view>
        <text v-if="preview" id="code" class="code" selectable>{{ preview }}</text>
        <view v-if="generated && !busy" class="tools controls">
          <button id="copyCode" @tap="copyCode">复制复现码</button>
          <button id="sendFile" @tap="sendFile">导出文件</button>
        </view>
      </view>
      <view v-else>
        <input id="paste" class="code" type="text" :disabled="busy" :maxlength="maxArchive" placeholder="粘贴 WVR 复现码" @input="inputCode">
        <view class="tools controls">
          <button id="import" :disabled="busy" @tap="importClip(false)">导入复现码</button>
        </view>
        <view class="note">按原始输入重建，校验通过才切换回放。导入不覆盖本地存档。</view>
      </view>
      <view class="note">{{ status }}</view>
    </view>
    <view v-if="progress" class="note">{{ progress }}</view>
    <view v-if="interactive && !library && clip.mode === 'replay'" class="replay">
      <view class="tools controls">
        <button id="prev" :disabled="clip.index === 0" @tap="seekBy(-1)">上一步</button>
        <button id="play" :disabled="!clip.length" class="active" @tap="playClip">{{ playing ? '暂停' : '播放' }}</button>
        <button id="next" :disabled="clip.index === clip.length" @tap="seekBy(1)">下一步</button>
        <button id="archive" @tap="files">存档</button>
        <button id="leave" @tap="leaveClip">回现场</button>
      </view>
      <view class="stats readout">
        <text>回放 {{ clip.index }} / {{ clip.length }} 步</text><text>第 {{ clip.step }} 步 · {{ clip.contacts }} 对</text>
      </view>
      <view v-if="clip.incident" class="incident">
        <text>{{ incident }}</text>
        <view>帧间隔 {{ clip.incident.gap }} · 往返 {{ clip.incident.roundTrip }} ms · 候选 {{ clip.incident.candidates }} 对</view>
        <view>积分 {{ clip.incident.integrate }} · 碰撞 {{ clip.incident.solve }} · 打包 {{ clip.incident.pack }} · 通信 {{ clip.incident.transport }} ms</view>
        <view>输入 {{ clip.incident.input }} · 调试 {{ clip.incident.diagnostics }} · 上传 {{ clip.incident.upload }} · 提交 {{ clip.incident.submit }} ms</view>
        <view class="tools controls">
          <button id="jumpAlert" @tap="seekAlert">定位异常步</button>
          <button v-if="clip.incident.hotId" id="hotAlert" @tap="locate(clip.incident.hotId)">跟随 #{{ clip.incident.hotId }} · {{ clip.incident.hotHits }} 次</button>
        </view>
      </view>
      <slider id="scrub" class="scrub" :min="0" :max="clip.length || 1" :disabled="!clip.length" :value="clip.index" :block-size="18" active-color="#61448f" @changing="seekClip" @change="seekClip" />
      <view class="tools controls">
        <button id="keyPrev" @tap="jump(true, -1)">上一快照</button>
        <button id="pin" :disabled="!clip.canMark" @tap="markClip">{{ clip.marked ? '已存' : '存快照' }} · {{ clip.keys }}</button>
        <button id="keyNext" @tap="jump(true, 1)">下一快照</button>
      </view>
      <view class="tools controls">
        <button id="begin" :class="{ active: clip.kind === 'begin' }" @tap="filterEvent('begin')">新碰 {{ clip.begin }}</button>
        <button id="stay" :class="{ active: clip.kind === 'stay' }" @tap="filterEvent('stay')">持续 {{ clip.stay }}</button>
        <button id="end" :class="{ active: clip.kind === 'end' }" @tap="filterEvent('end')">分离 {{ clip.end }}</button>
      </view>
      <view class="tools controls events">
        <button id="eventPrev" aria-label="上一事件" @tap="jump(false, -1)">‹</button>
        <button id="pair" :disabled="!clip.pair" @tap="nextPair">{{ clip.pair || clip.notice || '当前步无匹配事件' }}</button>
        <button id="eventNext" aria-label="下一事件" @tap="jump(false, 1)">›</button>
      </view>
      <view class="note">{{ clip.notice || '点编号换一对，跟随筛选单体' }} · {{ loaded ? '导入回放' : '回现场前请保存' }}</view>
    </view>
    <view v-if="interactive && !library" class="tools controls">
      <button v-if="clip.mode !== 'replay'" id="bodies" :class="{ active: mode === 'bodies' }" @tap="switchMode('bodies')">刚体</button>
      <button id="camera" :class="{ active: mode === 'camera' }" @tap="switchMode('camera')">镜头</button>
      <button id="lens" :class="{ active: mode === 'lens' }" @tap="switchMode('lens')">放大镜</button>
      <button id="follow" :class="{ active: mode === 'follow' }" @tap="switchMode('follow')">跟随</button>
    </view>
    <view v-if="interactive && !library" class="tools controls">
      <button id="section" :class="{ active: cut > 0 }" @tap="section">{{ cut ? `剖切 X≤${cut}` : '剖切 · 全部' }}</button>
      <button v-if="clip.mode !== 'replay'" id="debug" :disabled="analyzing || clip.mode !== 'idle'" :class="{ active: debug }" @tap="toggleDebug">碰撞调试</button>
      <button id="home" @tap="resetCamera">复位</button>
      <button v-if="!analyzing && clip.mode !== 'replay'" id="analyze" @tap="toggleAnalysis">性能</button>
      <button v-if="debug && clip.mode === 'idle'" id="open" :disabled="!stepNumber" @tap="files">读取</button>
    </view>
    <view v-if="interactive && !library && debug && clip.mode !== 'replay'" class="diagnostics">
      <view class="tools controls">
        <button id="pause" :disabled="!stepNumber" :class="{ active: paused }" @tap="togglePause">{{ paused ? '继续' : '暂停' }}</button>
        <button id="step" :disabled="!paused" @tap="stepOnce">单步</button>
        <button id="tune" :class="{ active: tuning }" @tap="toggleTune">调参</button>
        <button id="record" :disabled="!stepNumber" :class="{ recording: clip.mode === 'record' }" @tap="record">{{ clip.mode === 'record' ? '停录' : '录制' }}</button>
      </view>
      <view class="stats readout">
        <text>{{ paused ? '已暂停' : '1/60 秒' }} · 第 {{ stepNumber }} 步</text><text>首轮 {{ pairs }} 对</text>
      </view>
      <view v-if="clip.mode === 'record'" class="tools controls">
        <text class="note">{{ clip.index }} / {{ maxSteps }} 步 · 最长 5 分钟</text>
        <button id="mark" :disabled="!clip.canMark" @tap="markClip">{{ clip.marked ? '已存快照' : '存快照' }}</button>
      </view>
      <view v-if="tuning">
        <view class="tools controls">
          <button id="gravity" :class="{ active: selectedParam === 0 }" @tap="chooseParam(0)">重力 {{ gravity }}</button>
          <button id="bounce" :class="{ active: selectedParam === 1 }" @tap="chooseParam(1)">弹性 {{ bounce }}</button>
          <button id="friction" :class="{ active: selectedParam === 2 }" @tap="chooseParam(2)">摩擦 {{ friction }}</button>
        </view>
        <view class="tools controls adjust">
          <button id="minus" aria-label="减小参数" @tap="setParam(sliderValue - 1)">−</button>
          <slider id="value" class="parameter-range" :min="0" :max="selectedParam === 0 ? 30 : 100" :value="sliderValue" :block-size="18" active-color="#61448f" @changing="slide" @change="slide" />
          <button id="plus" aria-label="增大参数" @tap="setParam(sliderValue + 1)">+</button>
          <button id="defaults" @tap="restoreParams">默认</button>
        </view>
        <view class="note">{{ selectedParam === 0 ? '重力沿 −Y 轴' : '作用于刚体和边界' }} · 下一物理步生效</view>
      </view>
      <view v-else>
        <view class="tools controls layers">
          <button id="points" :class="{ enabled: points }" @tap="layer(0)">接触点</button>
          <button id="normals" :class="{ enabled: normals }" @tap="layer(1)">法线</button>
          <button id="speeds" :class="{ enabled: speeds }" @tap="layer(2)">速度</button>
        </view>
        <view class="legend">
          <text>接触</text><text class="none">无</text><text class="single">1 对</text><text class="multi">多对</text>
        </view>
        <view class="note">全景抽样 · 跟随看单体 · 长度限幅</view>
      </view>
    </view>
    <view v-if="!library">
      <view v-if="interactive && mode === 'lens'" class="heading">拖动小框 · 局部放大 4 倍</view>
      <view v-else-if="interactive && mode === 'follow'" class="heading">点选刚体跟随 · 自动移除前景遮挡</view>
      <view v-else class="heading">{{ interactive && mode === 'camera' ? '单指旋转 · 双指缩放和平移' : title }}</view>
      <view v-if="interactive && mode === 'follow'" class="caption">跟随时暂停剖切，切换剖面可重新选取。</view>
      <view v-else-if="interactive && mode === 'lens'" class="caption">黄框标出取景范围。放大窗会自动避开手指。</view>
      <view v-else class="caption">{{ interactive && mode === 'camera' ? '松手后惯性滑动，轻触停止；切回刚体即可抓取。' : detail }}</view>
    </view>
    <view v-if="!library && clip.mode === 'idle'" class="tools">
      <button id="interact" :disabled="!done && !interactive" @tap="interact">{{ interactive ? '结束交互' : '万体触摸交互' }}</button>
    </view>
    <view v-if="!library" class="numbers">{{ result }}</view>
    <view v-if="!interactive" class="tools">
      <button :disabled="!done" @tap="selectCount(5000)">5000 体</button>
      <button :disabled="!done" @tap="selectCount(10000)">10000 体</button>
      <button :disabled="!done" @tap="selectCount(10000, true)">耐久 5 分</button>
      <button id="flow" :disabled="!done" @tap="selectCount(10000, true, true)">施力 5 分</button>
      <button id="worker" :disabled="!done" @tap="selectCount(10000, false, false, true)">独立线程</button>
      <button id="threadFlow" :disabled="!done" @tap="selectCount(10000, true, true, true)">线程施力 5 分</button>
      <button id="smooth" :disabled="!done" @tap="selectCount(10000, false, false, true, true)">快照插值</button>
      <button id="smoothFlow" :disabled="!done" @tap="selectCount(10000, true, true, true, true)">插值施力 5 分</button>
      <button id="again" :disabled="!done" @tap="run">重新压测</button>
      <button id="copy" class="active" :disabled="!result" @tap="copy">复制数据</button>
    </view>
    <view v-if="!interactive" class="caption">每步固定 1/60 秒。插值按 60 Hz 播放，缺帧不外推。提交耗时不等于 GPU 执行耗时。</view>
  </view>
</template>

<style src="../src/engines/study.css"></style>

<style>
.timings { display: flex; flex-wrap: wrap; justify-content: space-between; }
.metric { display: flex; justify-content: space-between; width: 47%; font-size: 12px; line-height: 26px; }
.metric text:last-child { font-weight: 600; color: #61448f; }
.memory-plot { display: flex; align-items: flex-end; height: 70px; background: #fbf9ff; border-bottom: 1px solid #b7abc9; }
.memory-sample { width: 3%; margin-right: 0.33%; background: #7654ac; }
.incident { font-size: 12px; line-height: 1.65; color: #473654; }
.incident > text { font-weight: 600; color: #9a264a; }
.incident .controls { margin-top: 6px; }
.controls { margin-bottom: 8px; }
.controls button { padding: 0 4px; }
.code { box-sizing: border-box; display: block; width: 100%; height: 50px; padding: 10px; margin: 10px 0; font-family: monospace; font-size: 13px; line-height: 1.5; word-break: break-all; background: #fbf9ff; }
#code { height: 88px; overflow: hidden; }
.controls .recording { color: white; background: #b32e55; }
.scrub { margin: 9px 10px 13px; }
.readout { margin: 7px 0; }
.events button { flex: none; width: 44px; font-size: 21px; }
.events #pair { flex: 1; font-size: 13px; }
.adjust button { flex: none; min-width: 44px; }
.adjust .parameter-range { flex: 1; margin: 0 6px; }
.layers button.enabled { color: white; background: #262334; }
.layers button::before { display: inline-block; width: 9px; height: 9px; margin-right: 6px; content: ""; background: #9890a4; border-radius: 50%; }
.layers #points.enabled::before { background: #fffce8; }
.layers #normals.enabled::before { background: #c77dff; }
.layers #speeds.enabled::before { background: #29ffc4; }
.note { margin: 8px 0 14px; font-size: 13px; color: #564b68; }
.legend { display: flex; gap: 12px; align-items: center; margin: 12px 0; font-size: 13px; }
.legend text::before { display: inline-block; width: 10px; height: 10px; margin-right: 4px; border-radius: 50%; }
.legend .none::before { content: ""; background: #2b4761; }
.legend .single::before { content: ""; background: #ff7a1f; }
.legend .multi::before { content: ""; background: #ff1f7a; }
.numbers { margin-bottom: 12px; font-size: 13px; line-height: 1.65; white-space: pre-wrap; }
</style>
