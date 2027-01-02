import process from 'node:process'
import { defineConfig } from 'weapp-vite/config'

export default defineConfig(({ mode }) => {
  const lab = mode === 'benchmark' || mode === 'wasm-lab'
  const studio = process.env.WEVU_STUDIO === '1'
  const target = process.env.WEVU_DENSE_PHONE
  const worker = !studio && (target === 'diagnostic' || target === 'profile' || target === 'solver' || target === 'impulse' || target === 'locality' || target === 'refit' || target === 'voxel' || target === 'execution' || target === 'tiers') ? target : 'dense'
  return {
    build: {
      outDir: lab ? `dist/${mode}` : 'dist/weapp',
      target: 'es2018',
      minify: mode === 'production' || lab,
    },
    weapp: {
      srcRoot: lab ? mode : 'src',
      ...(mode === 'benchmark'
        ? {
            ...(!studio && (process.env.WEVU_EFFECTS === '1' || ['1', 'patrol', 'ui', 'audio', 'vfx', 'island', 'arena', 'signal', 'tale', 'duel', 'forge', 'beacon', 'scope', 'prism', 'cosmos', 'tether', 'rover', 'trail'].includes(process.env.WEVU_WORLD ?? '')) ? {} : { worker: { entry: [worker] } }),
            copy: { exclude: ['probe.wasm', 'ordered.wasm', 'sequential.wasm', 'tuned.wasm', 'timed.wasm', 'incremental.wasm', 'voxel.wasm', 'execution/**', 'tiered.wasm'] },
          }
        : {}),
      // 原包由 ?init 发布，只有 Brotli 文件需要按已知路径复制。
      ...(mode === 'wasm-lab' ? { copy: { include: ['kernel/generated/physics.wasm.br'], exclude: ['**/generated/*.wasm'] } } : {}),
      web: {
        pluginOptions: { runtime: { viewport: { mode: 'responsive' } } },
        vite: { build: { outDir: 'dist/web' } },
      },
    },
  }
})
