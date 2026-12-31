import type { Showcase, StudioFrame } from './contract'
import { onHide, onLoad, onReady, onShow, onUnload, ref } from 'wevu'
import { useCanvasBounds } from '../canvasBounds'
import { frameDrivers } from '../scheduling'

export function useStudio(modules: (Showcase | string)[], slugs: string[], route = 'studio') {
  const heading = ref('')
  const unit = ref(0)
  const action = ref(0)
  const kind = ref('')
  const options = ref<readonly string[]>([])
  const message = ref('准备画布')
  const playing = ref(false)
  const clock = ref('0.00 s')
  const dragAction = ref(-1)
  let scene: Showcase | undefined
  let frame: StudioFrame | undefined
  let node: WechatMiniprogram.Canvas | undefined
  let cancel: (() => void) | undefined
  let token = 0
  let ready = false
  let visible = true
  let running = false
  let time = 0
  let shown = -1
  const viewport = useCanvasBounds('.board')
  function pause() {
    cancel?.()
    cancel = undefined
    playing.value = false
  }
  function release() {
    token++
    pause()
    frame?.dispose()
    frame = node = undefined
  }
  function fail(error: unknown) {
    release()
    message.value = `绘制失败：${String(error)}`
  }
  function render(force = false) {
    if (!frame) {
      return
    }
    try {
      const status = frame.render(time, action.value)
      if (force || time - shown >= 0.25) {
        shown = time
        clock.value = `${time.toFixed(2)} s`
        message.value = status
      }
    }
    catch (error) {
      fail(error)
    }
  }
  function pick(event: { type?: string, touches?: { x?: number, y?: number, clientX?: number, clientY?: number }[] }) {
    if (event.type === 'touchmove' && dragAction.value !== action.value) {
      return
    }
    const touch = event.touches?.[0]
    const bounds = viewport.current
    if (!touch || !frame?.pick || !bounds || !visible) {
      return
    }
    const x = touch.x ?? touch.clientX! - bounds.left
    const y = touch.y ?? touch.clientY! - bounds.top
    if (x >= 0 && y >= 0 && x <= bounds.width && y <= bounds.height) {
      frame.pick(x * 384 / bounds.width, y * 288 / bounds.height)
      render(true)
    }
  }
  function play() {
    if (cancel) {
      pause()
      render(true)
      return
    }
    if (!node || !frame) {
      return
    }
    playing.value = true
    let previous: number | undefined
    const id = token
    cancel = frameDrivers(node, Date.now)[0]!.start((stamp) => {
      if (id !== token || !playing.value) {
        return
      }
      const now = stamp ?? Date.now()
      time += previous === undefined ? 1 / 60 : Math.min(0.1, Math.max(0, now - previous) / 1000)
      previous = now
      render()
    })
  }
  function setAction(i: number) {
    frame?.reset?.()
    action.value = i
    render(true)
  }
  function step(reset: boolean) {
    pause()
    if (reset) {
      frame?.reset?.()
    }
    time = reset ? 0 : time + 1 / 30
    render(true)
  }
  function launch(path: string) {
    wx.navigateTo({ url: `/${path}`, fail: error => message.value = error.errMsg })
  }
  function open(i: number | 'director' | 'spatial') {
    if (i === unit.value) {
      return
    }
    const target = typeof i === 'number' ? modules[i] : undefined
    const url = typeof i === 'string' ? `/${i}` : `/${typeof target === 'string' ? target : route}?unit=${slugs[i]}`
    pause()
    wx.redirectTo({ url, fail: error => message.value = error.errMsg })
  }
  async function mount(canvas: WechatMiniprogram.Canvas, id: number) {
    try {
      canvas.width = 384
      canvas.height = 288
      const result = scene!.create(canvas)
      const next = 'then' in result ? await result : result
      if (id !== token) {
        next.dispose()
        return
      }
      node = canvas
      frame = next
      dragAction.value = next.dragAction ?? -1
      render(true)
      if (running) {
        play()
      }
    }
    catch (error) {
      if (id === token) {
        fail(error)
      }
    }
  }
  function load() {
    if (!visible || !ready || !scene || frame) {
      return
    }
    const id = ++token
    wx.createSelectorQuery().select(kind.value === '2d' ? '#flat' : '#space').fields({ node: true, size: true, rect: true }).exec(([box]) => {
      if (id === token) {
        if (!box?.node) {
          fail('找不到画布节点')
          return
        }
        viewport.attach(box)
        void mount(box.node, id)
      }
    })
  }
  onLoad((query) => {
    unit.value = Math.max(0, slugs.indexOf(String(query?.unit)))
    const selectedModule = modules[unit.value]!
    if (typeof selectedModule === 'string') {
      // 旧收藏链接仍可带模式、采样时间和自动播放进入独立解码分包。
      const args = ['unit', 'action', 'time', 'play'].filter(k => query?.[k] !== undefined).map(k => `${k}=${encodeURIComponent(String(query![k]))}`)
      wx.redirectTo({ url: `/${selectedModule}?${args.join('&')}`, fail: error => message.value = error.errMsg })
      return
    }
    scene = selectedModule
    heading.value = scene.title
    options.value = scene.actions
    kind.value = scene.kind
    const selected = Number(query?.action)
    if (Number.isInteger(selected) && selected >= 0 && selected < options.value.length) {
      action.value = selected
    }
    running = query?.play === '1'
    const initial = Number(query?.time)
    if (Number.isFinite(initial) && initial >= 0 && initial <= 60) {
      time = initial
    }
  })
  onReady(() => {
    ready = true
    load()
  })
  onHide(() => {
    visible = false
    running = playing.value
    release()
  })
  onShow(() => {
    visible = true
    load()
  })
  onUnload(release)
  return { heading, unit, action, kind, options, message, playing, clock, dragAction, open, launch, play, step, setAction, pick }
}
