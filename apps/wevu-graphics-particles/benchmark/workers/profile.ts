import type { Request } from '../denseProfile'
import initLarge from '@wevu/pixijs/dense3d-large.wasm?init'
import { profileWorld } from '../denseProfile'

declare const worker: {
  onMessage: (listener: (request: Request) => void) => void
  postMessage: (reply: object) => void
}

let scene: ReturnType<typeof profileWorld>
worker.onMessage(async (request) => {
  const { id, op } = request
  try {
    if (op === 'init') {
      scene = profileWorld(await initLarge({}), request.count)
      worker.postMessage({ id, step: 0 })
    }
    else if (op === 'warm' || op === 'reset') {
      const step = op === 'warm' ? scene.warm(request.target) : scene.reset()
      worker.postMessage({ id, step })
    }
    else {
      worker.postMessage(scene.run(op, id))
    }
  }
  catch (error) {
    worker.postMessage({ id, error: String(error) })
  }
})
