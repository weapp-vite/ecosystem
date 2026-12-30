import process from 'node:process'
import { defineConfig } from 'weapp-vite/config'

export default defineConfig(({ mode }) => {
  const lab = mode === 'benchmark' || mode === 'wasm-lab'
  const studio = process.env.WEVU_STUDIO === '1'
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
            ...(!studio && process.env.WEVU_EFFECTS === '1' ? {} : { worker: { entry: !studio && process.env.WEVU_DENSE_PHONE === 'diagnostic' ? ['diagnostic'] : ['dense'] } }),
            copy: { exclude: ['probe.wasm'] },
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
