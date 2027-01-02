import type { Reply } from './denseProfile'
import initLarge from '@wevu/pixijs/dense3d-large.wasm?init'
import { compareExecution } from './denseCompare'

export function openProfile(count: number, short: boolean, update: Parameters<typeof compareExecution>[3]) {
  const port = wx.createWorker('workers/profile.js')
  try {
    const trial = compareExecution({
      postMessage: request => port.postMessage(request),
      onMessage: receive => port.onMessage(data => receive(('message' in data ? data.message : data) as Reply)),
      onError(fail) {
        port.onError?.(event => fail(event.error ?? event))
        port.onProcessKilled?.(() => fail('Worker 被系统回收'))
      },
      terminate: () => port.terminate(),
    }, count, short, update)
    return { run: () => trial.run(initLarge), stop: trial.stop }
  }
  catch (error) {
    port.terminate()
    throw error
  }
}
