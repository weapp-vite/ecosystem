import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { build } from 'esbuild'

const resolve = createRequire(import.meta.url).resolve
// 只发布 WebAssembly 解码器；Node 的编码器和文件系统分支不进入小程序。
await build({
  entryPoints: {
    'draco': resolve('draco3d/draco_decoder.wasm'),
    'basis': resolve('@h00w/basis-universal-transcoder/basis_capi_transcoder.wasm'),
    'codec-bindings': 'wevu-codec-bindings',
  },
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2018',
  minify: true,
  legalComments: 'inline',
  loader: { '.wasm': 'copy' },
  define: { 'globalThis.process': 'undefined' },
  external: ['node:fs', 'fs'],
  outExtension: { '.js': '.mjs' },
  outdir: 'dist',
  plugins: [{
    name: 'codec-bindings',
    setup(builder) {
      builder.onResolve({ filter: /^wevu-codec-bindings$/ }, () => ({ path: 'bindings', namespace: 'codecs' }))
      builder.onLoad({ filter: /.*/, namespace: 'codecs' }, () => ({
        resolveDir: fileURLToPath(new URL('../', import.meta.url)),
        contents: `export { default as createDraco } from 'draco3d/draco_decoder_nodejs.js'
export { BasisUniversal } from '@h00w/basis-universal-transcoder'`,
      }))
    },
  }],
})

// 上游把普通版和 SIMD 版二进制嵌在解码器里。只在构建时让其解包普通版，
// 不修改 Node 全局 WebAssembly，也不把动态编译、Worker 或内联字节带进小程序。
const filename = resolve('meshoptimizer/decoder.cjs')
const bindings = {}
let kernel
runInNewContext(await readFile(filename, 'utf8'), {
  exports: bindings,
  WebAssembly: {
    validate: () => false,
    instantiate(bytes, imports) {
      kernel = new Uint8Array(bytes)
      return WebAssembly.instantiate(kernel, imports)
    },
  },
}, { filename })
await bindings.MeshoptDecoder.ready
await writeFile(new URL('../dist/meshopt.wasm', import.meta.url), kernel)
