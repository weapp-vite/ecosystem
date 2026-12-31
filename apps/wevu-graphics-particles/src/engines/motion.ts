import type { GraphicsSceneClock } from '@wevu/pixijs'
import { ref } from 'wevu'

export function useMotion() {
  const paused = ref(false)
  const fps = ref(0)
  let stop: (() => void) | undefined
  let start: (() => void) | undefined

  function attach(assets: GraphicsSceneClock, advance: (seconds: number) => void) {
    start = () => {
      let elapsed = 0
      let frames = 0
      stop = assets.onFrame((seconds) => {
        if (!seconds) {
          elapsed = frames = 0
          return
        }
        advance(Math.min(seconds, 0.05))
        elapsed += seconds
        frames++
        if (elapsed >= 1) {
          fps.value = Math.round(frames / elapsed)
          elapsed = frames = 0
        }
      })
    }
    if (!paused.value) {
      start()
    }
  }

  function toggle() {
    paused.value = !paused.value
    if (paused.value) {
      stop?.()
    }
    else {
      start?.()
    }
  }
  return { paused, fps, attach, toggle }
}
