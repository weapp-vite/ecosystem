import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { parentPort, workerData } from 'node:worker_threads'

// Node 不处理小程序构建时的 ?init。用同一个产物实例化，消息仍走独立线程的结构化克隆。
export default async function load() {
  const path = new URL(import.meta.resolve('@wevu/pixijs/dense3d-large.wasm'))
  const { instance } = await WebAssembly.instantiate(readFileSync(path), {})
  return instance
}

if (parentPort) {
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === '@wevu/pixijs/dense3d-large.wasm?init') {
        return { url: import.meta.url, shortCircuit: true }
      }
      return next(/^\.\.\/dense\w+$/.test(specifier) ? `${specifier}.ts` : specifier, context)
    },
  })
  if (workerData === 'profile') {
    globalThis.worker = { onMessage: fn => parentPort.on('message', fn), postMessage: reply => parentPort.postMessage(reply) }
    import('../benchmark/workers/profile.ts').then(() => hooks.deregister())
  }
  else {
    globalThis.worker = parentPort
    import('../benchmark/workers/simulation.ts').then(({ handleDense }) => {
      hooks.deregister()
      parentPort.on('message', request => handleDense(request))
    })
  }
}
