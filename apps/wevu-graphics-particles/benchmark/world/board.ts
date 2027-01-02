import type { PbrRenderer } from '@wevu/pixijs/studio'
import type { GameLevel, LevelViewOptions } from '@wevu/pixijs/world'
import { createPbrRenderer } from '@wevu/pixijs/studio'
import { createLevelView, createSceneManager } from '@wevu/pixijs/world'
import { onHide, onReady, onShow, onUnload, ref } from 'wevu'
import { canvasTouch } from '../../src/engines/canvasTouch'
import { useCanvasBounds } from '../canvasBounds'
import { frameDrivers } from '../scheduling'
import { islandTile } from './islands'

export const previewKey = 'wevu.graphics.level.preview.v1'
export const saveKey = 'wevu.graphics.level.project.v1'
const width = 576
const height = 384
export type BoardPhase = 'start' | 'move' | 'end' | 'cancel'
export type BoardView = ReturnType<typeof createLevelView>

/** 编辑与运行使用同一视口、同一模型和同一套拾取逻辑。 */
export function useBoard(initial: GameLevel, input: (phase: BoardPhase, x: number, y: number, view: BoardView) => void, options?: () => LevelViewOptions, afterStep?: () => void) {
  const view = createLevelView(width, height, islandTile)
  const scenes = createSceneManager()
  scenes.push(initial)
  const failure = ref('')
  let level = initial
  let pointer: number | undefined
  let canvas: WechatMiniprogram.Canvas | undefined
  let renderer: PbrRenderer | undefined
  let stopClock: (() => void) | undefined
  let visible = true
  let ready = false
  let playing = false
  let generation = 0

  function clearDrag() {
    if (pointer !== undefined) {
      pointer = undefined
      input('cancel', 0, 0, view)
    }
  }
  function release() {
    generation++
    stopClock?.()
    stopClock = undefined
    renderer?.dispose()
    renderer = canvas = undefined
    clearDrag()
  }
  function fail(error: unknown) {
    release()
    failure.value = `画布不可用：${String(error)}`
  }
  function draw() {
    try {
      renderer?.render(view.sample(level, options?.()))
    }
    catch (error) {
      fail(error)
    }
  }
  function cancel() {
    clearDrag()
    draw()
  }
  const bounds = useCanvasBounds('#board', cancel)
  function play(next: boolean) {
    playing = next
    stopClock?.()
    stopClock = undefined
    if (next && canvas) {
      let last = Date.now()
      stopClock = frameDrivers(canvas, Date.now)[0]!.start(() => {
        const now = Date.now()
        if (now - last < 32) {
          return
        }
        try {
          scenes.update(Math.min(0.1, (now - last) / 1000))
          last = now
          afterStep?.()
          draw()
        }
        catch (error) {
          fail(error)
        }
      })
    }
  }
  function replace(next: GameLevel) {
    scenes.replace(next)
    level = next
    draw()
  }
  function load() {
    if (!visible || !ready || renderer) {
      return
    }
    const token = ++generation
    wx.createSelectorQuery().select('#board').fields({ node: true, size: true, rect: true }).exec(([box]) => {
      if (generation !== token) {
        return
      }
      try {
        if (!box?.node || !box.width || !box.height) {
          throw new Error('缺少画布节点')
        }
        bounds.attach(box)
        const node: WechatMiniprogram.Canvas = box.node
        node.width = width
        node.height = height
        const gl = (node as unknown as HTMLCanvasElement).getContext('webgl', { depth: true, antialias: true })
        if (!gl) {
          throw new Error('需要 WebGL 1')
        }
        gl.viewport(0, 0, width, height)
        renderer = createPbrRenderer(gl)
        canvas = node
        failure.value = ''
        draw()
        play(playing)
      }
      catch (error) {
        fail(error)
      }
    })
  }
  function handle(phase: BoardPhase, e: Parameters<typeof canvasTouch>[1]) {
    const rect = bounds.current
    if (!rect || !renderer) {
      return
    }
    const finger = phase === 'cancel' ? null : canvasTouch(phase, e, pointer)
    if (finger === undefined) {
      return
    }
    if (finger === null) {
      cancel()
      return
    }
    const x = (finger.x ?? finger.clientX! - rect.left) * width / rect.width
    const y = (finger.y ?? finger.clientY! - rect.top) * height / rect.height
    if (!Number.isFinite(x + y)) {
      cancel()
      return
    }
    if (phase === 'start') {
      pointer = finger.identifier ?? -1
    }
    if (phase === 'end') {
      pointer = undefined
    }
    input(phase, x, y, view)
    draw()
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
  })
  onUnload(() => {
    visible = false
    release()
    scenes.dispose()
  })
  return { failure, draw, replace, play, load, handle }
}
