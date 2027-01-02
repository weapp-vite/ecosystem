import type { VfxFrame } from '@wevu/pixijs/vfx'
import { createVfxRenderer } from '@wevu/pixijs/vfx'
import { onHide, onReady, onShow, onUnload, ref } from 'wevu'
import { useCanvasBounds } from '../canvasBounds'
import { frameDrivers } from '../scheduling'

export const projectKey = 'wevu.graphics.vfx.v1'
export const previewKey = 'wevu.graphics.vfx.preview.v1'

/** 编辑器和独立播放器共享同一个 WebGL 宿主。定义画布时指定宽高比，像素比不参与项目坐标换算。 */
export function useVfxStage(getFrame: () => VfxFrame, advance: (seconds: number) => void, suspend: () => void) {
  const failure = ref('')
  const running = ref(false)
  const bounds = useCanvasBounds('#stage', suspend)
  let canvas: WechatMiniprogram.Canvas | undefined
  let stage: ReturnType<typeof createVfxRenderer> | undefined
  let gl: WebGLRenderingContext | undefined
  const area = { x: 0, y: 0, width: 1, height: 1 }
  let cancel: (() => void) | undefined
  let generation = 0
  let ready = false
  let visible = true

  function pause() {
    running.value = false
    cancel?.()
    cancel = undefined
  }
  function release() {
    generation++
    pause()
    stage?.dispose()
    stage = canvas = gl = undefined
  }
  function fail(error: unknown) {
    release()
    failure.value = `无法绘制：${String(error)}`
  }
  function render() {
    if (!gl || !stage || !canvas) {
      return
    }
    try {
      const preview = getFrame()
      const ratio = Math.min(canvas.width / preview.width, canvas.height / preview.height)
      const w = Math.max(1, Math.round(preview.width * ratio))
      const h = Math.max(1, Math.round(preview.height * ratio))
      const x = Math.floor((canvas.width - w) / 2)
      const y = Math.floor((canvas.height - h) / 2)
      area.x = x / canvas.width
      area.y = (canvas.height - y - h) / canvas.height
      area.width = w / canvas.width
      area.height = h / canvas.height
      gl.viewport(x, y, w, h)
      gl.clearColor(0.023, 0.043, 0.108, 1)
      gl.clear(gl.COLOR_BUFFER_BIT)
      stage.render(preview)
    }
    catch (error) {
      fail(error)
    }
  }
  function play() {
    if (!canvas || running.value) {
      return
    }
    const id = generation
    running.value = true
    let prior = Date.now()
    cancel = frameDrivers(canvas, Date.now)[0]!.start(() => {
      const now = Date.now()
      if (id !== generation || !running.value || now - prior < 30) {
        return
      }
      try {
        advance(Math.max(0, (now - prior) / 1000))
        prior = now
        render()
      }
      catch (error) {
        fail(error)
      }
    })
  }
  function load() {
    if (!ready || !visible || stage) {
      return
    }
    const token = ++generation
    wx.createSelectorQuery().select('#stage').fields({ node: true, size: true, rect: true }).exec(([box]) => {
      if (token !== generation) {
        return
      }
      try {
        if (!box?.node || !box.width || !box.height) {
          throw new Error('未取得特效画布')
        }
        bounds.attach(box)
        const node: WechatMiniprogram.Canvas = box.node
        node.width = 768
        node.height = 480
        const context = (node as unknown as HTMLCanvasElement).getContext('webgl', { alpha: false, depth: false, antialias: false })
        if (!context) {
          throw new Error('需要 WebGL 1')
        }
        context.viewport(0, 0, node.width, node.height)
        stage = createVfxRenderer(context)
        canvas = node
        gl = context
        failure.value = ''
        render()
      }
      catch (error) {
        fail(error)
      }
    })
  }
  onReady(() => {
    ready = true
    load()
  })
  onShow(() => {
    visible = true
    load()
  })
  onHide(() => {
    visible = false
    release()
    suspend()
  })
  onUnload(() => {
    visible = false
    release()
  })
  return { bounds, area, load, render, play, pause, running, failure }
}
