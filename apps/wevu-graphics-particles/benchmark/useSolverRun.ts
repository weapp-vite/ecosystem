import type { Progress } from './solverBreakdown'
import { onHide, onLoad, onReady, onUnload, ref } from 'wevu'
import { loads } from './denseDiagnostic'
import { solverOptions } from './solverBreakdown'

export function useSolverRun(version: 'P20-2' | 'P20-3' | 'P20-4' | 'P20-5' | 'P20-6' | 'P20-7', label: string, note: string) {
  const entry = { 'P20-2': 'workers/solver.js', 'P20-3': 'workers/impulse.js', 'P20-4': 'workers/locality.js', 'P20-5': 'workers/refit.js', 'P20-6': 'workers/voxel.js', 'P20-7': 'workers/execution.js' }[version]
  const info = wx.getDeviceInfo()
  const device = `${info.platform} · ${info.model} · ${info.system} · SDK ${wx.getAppBaseInfo?.().SDKVersion ?? '未知'}`
  const title = ref(label)
  const progress = ref(0)
  const active = ref(false)
  const settings = ref('')
  const result = ref('')
  let running: WechatMiniprogram.Worker | undefined
  let timer: ReturnType<typeof setInterval> | undefined
  let awake = false
  let auto = false
  let short = false
  let total = 0

  function release() {
    const previous = running
    running = undefined
    active.value = false
    if (timer !== undefined) {
      clearInterval(timer)
      timer = undefined
    }
    previous?.terminate()
    if (awake) {
      wx.setKeepScreenOn({ keepScreenOn: false })
      awake = false
    }
  }
  function interrupt(reason: unknown) {
    if (!active.value) {
      return
    }
    result.value = `${title.value}：${String(reason)}`
    title.value = '诊断中断 · 样本无效'
    release()
  }
  function begin() {
    if (active.value) {
      return
    }
    active.value = true
    title.value = '初始化 WASM 实例'
    result.value = ''
    progress.value = 0
    try {
      if (wx.canIUse('setKeepScreenOn')) {
        wx.setKeepScreenOn({ keepScreenOn: true })
        awake = true
      }
      const port = wx.createWorker(entry)
      running = port
      let id = 1
      let last = Date.now()
      let displayed = 0
      let previous = 0
      function fail(reason: unknown) {
        if (running === port) {
          interrupt(reason)
        }
      }
      port.onError?.(event => fail(event.error ?? event))
      port.onProcessKilled?.(() => fail('Worker 已被回收'))
      port.onMessage((message) => {
        if (running !== port) {
          return
        }
        try {
          const row = ('message' in message ? message.message : message) as Progress & { id: number, finished: boolean, error?: string }
          const now = Date.now()
          if (row.error || id !== row.id || now < last || now - last > 15000
            || !(row.done > previous && row.done <= total) || (row.finished && (row.done !== total || !row.line))) {
            throw new Error(row.error || '取样顺序、时钟或结果异常')
          }
          last = now
          previous = row.done
          // 回执逐条处理，进度最多每 250 ms 刷新一次，不让视图重排跟每个探针争抢 CPU。
          if (row.finished || now - displayed >= 250) {
            displayed = now
            progress.value = Math.floor(row.done * 100 / total)
            title.value = row.stage
          }
          if (row.finished) {
            title.value = short ? '快速校验完成 · 非性能结论' : row.stage
            result.value = row.line!
            release()
          }
          else {
            port.postMessage({ id: ++id, short })
          }
        }
        catch (error) {
          fail(error)
        }
      })
      timer = setInterval(() => {
        if (Date.now() - last > 15000) {
          fail('超过 15 秒没有求解进度')
        }
      }, 1000)
      port.postMessage({ id, short })
    }
    catch (error) {
      interrupt(error)
    }
  }
  function copy() {
    wx.setClipboardData({ data: `${version} · ${device}\n${settings.value}\n${title.value}\n${note}\n${result.value}` })
  }
  onLoad((query) => {
    short = query?.mode === 'short'
    auto = short || query?.mode === 'full'
    const p = solverOptions(short)
    let setup: string
    if (version === 'P20-7') {
      total = loads.length * 7 * (p.warm + p.steps) + 1
      settings.value = `${loads.join(' / ')} 体 · 1/60 秒 · 4 轮\n每档 7 组 · 各预热 ${p.warm} 步、采样 ${p.steps} 步 · 交替次序`
      return
    }
    if (version === 'P20-6') {
      setup = `三维网格 · SAT 逐位复核 · ${p.probes} 个下限现场`
      total = p.warm * 3 + p.steps * 4 + p.probes + 1
    }
    else if (version === 'P20-5') {
      setup = '增量补检 · 速度剪枝单测 · 全量重建复核'
      total = p.warm * 4 + p.steps * 6 + 1
    }
    else if (version === 'P20-4') {
      setup = `SI 全精度复核 · ${p.probes} 个现场 × 4 组开关`
      total = p.warm * 3 + p.steps * 3 + p.probes * 4 + 1
    }
    else if (version === 'P20-3') {
      setup = 'SI 四轮速度与位置投影 · 末态穿透审计'
      total = p.warm * 2 + p.steps * 3 + 1
    }
    else {
      setup = `${p.probes} 个现场 × 7 种探针`
      total = p.warm * 3 + p.steps * 2 + p.probes * 7 + 1
    }
    settings.value = `${p.count} 体 · 1/60 秒 · 4 轮 · 持续施力取整到 1e-9\n各预热 ${p.warm} 步 · A/B 各 ${p.steps} 步 · ${setup}`
  })
  onReady(() => {
    if (auto) {
      begin()
    }
  })
  onHide(() => interrupt('已切到后台，请重测'))
  onUnload(release)
  return { title, device, active, progress, result, settings, begin, copy, interrupt }
}
