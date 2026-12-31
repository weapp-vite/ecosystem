import type { Frozen } from '../denseDiagnostic'
import type { DenseRequest } from './simulation'
import initLarge from '@wevu/pixijs/dense3d-large.wasm?init'
import { fixedWorld } from '../denseDiagnostic'
import initProbe from '../probe.wasm?init'
import { handleDense } from './simulation'

declare const worker: {
  onMessage: (listener: (request: Request | DenseRequest) => void) => void
  postMessage: (message: object) => void
}
interface Request {
  op: 'start' | 'advance' | 'measure' | 'profile'
  count: number
  target: number
  late: boolean
  debug: boolean
  stage: number
}
let scene: ReturnType<typeof fixedWorld>
let early: Frozen | undefined
let late: Frozen | undefined
// 单入口打包，避免原生 Worker 依赖 CommonJS 的跨文件 require。
worker.onMessage(async (request) => {
  if ('type' in request) {
    return handleDense(request, true)
  }
  const { op, count, target, debug, late: last, stage } = request
  try {
    if (op === 'start') {
      early = late = undefined
      const instance = stage ? await initProbe({}) : await initLarge({})
      scene = fixedWorld(instance, count)
      worker.postMessage({ step: 0 })
    }
    else if (op === 'advance') {
      const step = scene.march(target, 180)
      if (step === target) {
        if (last) {
          // 同一施力相位测两种状态，避免把外力方向变化误算成密度成本。
          late = { ...scene.save(), step: early!.step }
        }
        else {
          early = scene.save()
        }
      }
      worker.postMessage({ step })
    }
    else {
      const source = last ? late : early
      if (!source) {
        throw new Error('缺少完整物理快照')
      }
      if (op === 'measure') {
        worker.postMessage({ sample: scene.measure(source, debug) })
      }
      else {
        worker.postMessage({ profile: scene.profile(source, stage) })
      }
    }
  }
  catch (error) {
    worker.postMessage({ error: String(error) })
  }
})
