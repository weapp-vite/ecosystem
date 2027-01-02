import type { GroundPoint, IslandProject, IslandView, SkySample } from '@wevu/pixijs/landscape'
import { createIslandRenderer, islandCamera, pickIslandTerrain, sampleIslandSky } from '@wevu/pixijs/landscape'
import { onHide, onReady, onShow, onUnload, ref } from 'wevu'
import { useCanvasBounds } from '../canvasBounds'
import { frameDrivers } from '../scheduling'

export const projectKey = 'wevu.landscape.v1'
export const previewKey = 'wevu.landscape.preview.v1'
export const forecast = ['晴空', '多云', '雨', '雪', '雾']
export const weather = ['clear', 'cloudy', 'rain', 'snow', 'fog'] as const
export function hourLabel(hour: number) {
  const minutes = Math.floor(hour * 60) % 1440
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
}

/** 两个入口使用固定 3:2 视口。输入用画布局部的逻辑坐标，不能再次乘 DPR。 */
export function useIslandStage(project: () => IslandProject | undefined, cancelGesture?: () => void, autoplay = false) {
  const bounds = useCanvasBounds('#stage', cancelGesture)
  const failure = ref('')
  const running = ref(false)
  const clock = ref('')
  const visible = ref(0)
  let canvas: WechatMiniprogram.Canvas | undefined
  let renderer: ReturnType<typeof createIslandRenderer> | undefined
  let framed: IslandProject | undefined
  let sky: SkySample | undefined
  let ready = false
  let shown = true
  let id = 0
  let elapsed = 0
  let cancel: (() => void) | undefined
  let yaw = 0.36
  let pitch = 0.4
  let zoom = 1
  const view: IslandView = { aspect: 1.5 }

  function pause() {
    running.value = false
    cancel?.()
    cancel = undefined
  }
  function release() {
    ++id
    pause()
    renderer?.dispose()
    canvas = renderer = undefined
  }
  function fail(error: unknown) {
    release()
    failure.value = `渲染失败：${String(error)}`
  }
  function render() {
    try {
      const p = project()
      if (!p) {
        return
      }
      sky = sampleIslandSky(p.climate, p.water, elapsed, sky)
      const label = hourLabel(sky.hour)
      if (label !== clock.value) {
        clock.value = label
      }
      if (renderer) {
        if (!view.camera || framed?.terrain !== p.terrain || framed.water !== p.water) {
          view.camera = islandCamera(p, yaw, pitch, zoom)
          framed = p
        }
        visible.value = renderer.render(p, elapsed, view)
      }
    }
    catch (error) {
      fail(error)
    }
  }
  function play() {
    if (!canvas || running.value) {
      return
    }
    const generation = id
    running.value = true
    let last = Date.now()
    cancel = frameDrivers(canvas, Date.now)[0]!.start(() => {
      const now = Date.now()
      if (!running.value || generation !== id || now - last < 30) {
        return
      }
      elapsed += (now - last) / 1000
      last = now
      render()
    })
  }
  function load() {
    if (!ready || !shown || renderer || !project()) {
      return
    }
    const generation = ++id
    wx.createSelectorQuery().select('#stage').fields({ node: true, size: true, rect: true }).exec(([box]) => {
      if (id !== generation) {
        return
      }
      try {
        if (!box?.node || !box.width || !box.height) {
          throw new Error('无法获取场景画布')
        }
        bounds.attach(box)
        const node: WechatMiniprogram.Canvas = box.node
        node.width = 900
        node.height = 600
        const gl = (node as unknown as HTMLCanvasElement).getContext('webgl', { alpha: false, depth: true, antialias: true })
        if (!gl) {
          throw new Error('需要 WebGL 和深度缓冲')
        }
        gl.viewport(0, 0, node.width, node.height)
        renderer = createIslandRenderer(gl)
        canvas = node
        failure.value = ''
        render()
        if (autoplay) {
          play()
        }
      }
      catch (error) { fail(error) }
    })
  }
  function orbit(dx = 0, dy = 0, multiplier = 1) {
    yaw -= dx * 5
    pitch = Math.max(0.16, Math.min(1.49, pitch + dy * 2.6))
    zoom = Math.max(0.6, Math.min(2.2, zoom * multiplier))
    const current = project()
    if (!current) {
      return
    }
    view.camera = islandCamera(current, yaw, pitch, zoom)
    render()
  }
  function resetView() {
    yaw = 0.36
    pitch = 0.4
    zoom = 1
    orbit()
  }
  function pick(u: number, v: number) {
    const current = project()
    return view.camera && current ? pickIslandTerrain(current.terrain, view.camera, 900, 600, u * 900, v * 600) : null
  }
  function cursor(point?: GroundPoint, radius = 0) {
    if (point) {
      view.brush = { x: point.x, z: point.z, radius }
    }
    else { delete view.brush }
    render()
  }
  function resetClock() {
    elapsed = 0
    render()
  }
  onReady(() => {
    ready = true
    load()
  })
  onShow(() => {
    shown = true
    load()
  })
  onHide(() => {
    shown = false
    release()
    cancelGesture?.()
  })
  onUnload(() => {
    shown = false
    release()
  })
  return { get hour() {
    return sky?.hour ?? project()?.climate.hour ?? 0
  }, running, failure, visible, clock, load, play, pause, bounds, render, orbit, resetView, pick, cursor, resetClock }
}
