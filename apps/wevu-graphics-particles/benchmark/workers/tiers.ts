import type { Signal, TierScene } from '../tierScene'
import initSequence from '../sequential.wasm?init'
import initTiers from '../tiered.wasm?init'
import { prepareTiers } from '../tierScene'

type Request = { type: 'init', full: boolean } | { type: 'warm' } | { type: 'step', actions: Signal[] }
declare const worker: {
  onMessage: (receive: (request: Request) => void) => void
  postMessage: (message: object) => void
}

let warming: ReturnType<typeof prepareTiers> | undefined
let scene: TierScene
const buffers: Float32Array<ArrayBuffer>[] = []

worker.onMessage(async (message) => {
  try {
    if (message.type === 'step') {
      const result = scene.advance(message.actions)
      const data = buffers[result.tick % 2] ??= new Float32Array(scene.pose.length)
      data.set(scene.pose)
      worker.postMessage({ type: 'frame', ...result, pose: data.buffer })
      return
    }
    if (message.type === 'init') {
      warming = prepareTiers(await initSequence({}), message.full ? undefined : await initTiers({}))
    }
    const state = warming!.next()
    if (state.done) {
      scene = state.value
      warming = undefined
      worker.postMessage({ type: 'ready', shapes: scene.shapes.buffer, pose: scene.pose.slice().buffer })
    }
    else {
      worker.postMessage({ type: 'warm', step: state.value })
    }
  }
  catch (error) {
    worker.postMessage({ type: 'error', message: String(error) })
  }
})
