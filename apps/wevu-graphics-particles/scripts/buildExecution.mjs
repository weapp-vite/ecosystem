import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { brotliCompressSync } from 'node:zlib'

const dir = fileURLToPath(new URL('../benchmark/execution/', import.meta.url))
const build = fileURLToPath(new URL('../../../packages-runtime/wevu-pixijs/scripts/buildWasm.mjs', import.meta.url))
mkdirSync(dir, { recursive: true })
const sizes = []
for (const [name, flag, ...args] of [
  ['seq', '--sequential'],
  ['matrix', '--matrix'],
  ['outline', '--outline', '--opt=2'],
  ['o3', '--outline', '--opt=3'],
  ['os', '--outline', '--opt=s'],
  ['single', '--single'],
]) {
  const target = join(dir, `${name}.wasm`)
  execFileSync(process.execPath, [build, flag, target, ...args], { stdio: 'inherit' })
  const bytes = readFileSync(target)
  sizes.push(`${name} ${bytes.length}/${brotliCompressSync(bytes).length}`)
}

// 仅在构建机运行 Binaryen。将所测 O2 产物静态转成 ES 模块，不在小程序中 eval 或加载编译器。
const binary = name => fileURLToPath(import.meta.resolve(`binaryen/bin/${name}`))
const scratch = mkdtempSync(join(tmpdir(), 'wevu-execution-'))
try {
  const mvp = join(scratch, 'lowered.wasm')
  const features = ['--enable-bulk-memory', '--enable-sign-ext']
  execFileSync(process.execPath, [binary('wasm-opt'), join(dir, 'seq.wasm'), ...features, '--enable-nontrapping-float-to-int', '--llvm-nontrapping-fptoint-lowering', '-o', mvp])
  const output = join(dir, 'plain.mjs')
  execFileSync(process.execPath, [binary('wasm2js'), mvp, '-O2', ...features, '-o', output])
  const js = await import(pathToFileURL(output).href)
  assert.equal(js.memory.buffer.byteLength, 4 * 1024 * 1024)
  assert.equal(js.abi(), 1)
  assert.equal(typeof js.stepDriven, 'function')
  writeFileSync(join(dir, 'sizes.ts'), `export const sizes = ${JSON.stringify(sizes.join(' · '))}\n`)
}
finally {
  rmSync(scratch, { recursive: true, force: true })
}
