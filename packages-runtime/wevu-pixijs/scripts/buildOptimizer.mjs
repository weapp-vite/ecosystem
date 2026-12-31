import { chmod, copyFile } from 'node:fs/promises'
import { build } from 'esbuild'

// PNG 与 Meshopt 编码器只进入 Node 工具，不成为游戏运行时的必装依赖。
await build({
  entryPoints: ['scripts/optimizeAssets.mjs'],
  bundle: true,
  format: 'esm',
  target: 'node22',
  platform: 'node',
  external: ['@wevu/pixijs/*'],
  banner: { js: `import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);` },
  outfile: 'dist/optimizeAssets.mjs',
})
await copyFile('scripts/optimizeAssets/index.d.mts', 'dist/optimizeAssets.d.mts')
await chmod('dist/optimizeAssets.mjs', 0o755)
