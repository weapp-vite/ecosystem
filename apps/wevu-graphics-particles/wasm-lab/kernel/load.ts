import { createPhysicsWasmLoader } from '@wevu/pixijs/physics-wasm'

export function labLoader(report: (message: string) => void, loadRaw: () => Promise<WebAssembly.Instance>) {
  return createPhysicsWasmLoader(async () => {
    if (typeof WXWebAssembly === 'undefined' || typeof WXWebAssembly.instantiate !== 'function') {
      throw new Error('WXWebAssembly 不可用')
    }
    return WXWebAssembly.instantiate('/kernel/generated/physics.wasm.br', {})
  }, () => {
    report('Brotli 加载失败或超时，改用原包')
    return loadRaw()
  })
}
