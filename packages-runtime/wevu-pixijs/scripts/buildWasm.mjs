import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { brotliCompressSync, brotliDecompressSync } from 'node:zlib'

const animation = process.argv.includes('--animation')
const diagnostic = process.argv.indexOf('--diagnostic')
const large = diagnostic >= 0 || process.argv.includes('--large')
const joints = process.argv.includes('--joints')
const dense = large || joints || process.argv.includes('--dense3d')
assert.ok(!joints || (!large && !animation), 'Choose one WASM kernel')
const memoryLimit = (large || joints || animation ? 4 : 2) * 1024 * 1024
const cwd = fileURLToPath(new URL(animation ? '../native/animation/' : dense ? '../native/dense3d/' : '../native/', import.meta.url))
const target = 'wasm32-unknown-unknown'
const check = process.argv.includes('--check')
const rustc = (...args) => execFileSync('rustc', args, { cwd, encoding: 'utf8' }).trim()
const version = rustc('--version')
assert.match(version, /^rustc 1\.100\.1 /, 'Use Rust 1.100.1 to reproduce the published physics binary')
// 装有 rust-src 时编译器可能写入本地标准库路径；统一为官方最小工具链的源码前缀。
const sysroot = rustc('--print', 'sysroot')
const commit = /^commit-hash: ([a-f0-9]{40})$/m.exec(rustc('-vV'))?.[1]
assert.ok(commit, 'Expected the official Rust compiler revision')
const flags = [
  '-Ctarget-cpu=mvp',
  ...(dense || animation ? ['-Clink-arg=--compress-relocations', `-Clink-arg=--initial-memory=${memoryLimit}`, `-Clink-arg=--max-memory=${memoryLimit}`] : []),
  '-Clink-arg=-zstack-size=65536',
  '-Clink-arg=--no-export-dynamic',
  `--remap-path-prefix=${homedir()}=/home/build`,
  `--remap-path-prefix=${sysroot}=/rust`,
  `--remap-path-prefix=${sysroot}/lib/rustlib/src/rust=/rustc/${commit}`,
  `--remap-path-prefix=${cwd}=/physics/`,
]
const feature = joints ? 'joints' : diagnostic >= 0 ? 'diagnostic' : large ? 'large' : ''
const log = execFileSync('cargo', ['build', '--locked', '--release', ...(feature ? ['--features', feature] : []), '--target', target, '--message-format=json'], {
  cwd,
  encoding: 'utf8',
  env: { ...process.env, CARGO_ENCODED_RUSTFLAGS: flags.join('\x1F') },
})
const artifact = log.trim().split('\n').map(line => JSON.parse(line)).find(entry => entry.reason === 'compiler-artifact' && entry.target.name === (animation ? 'wevu_animation' : dense ? 'wevu_dense3d' : 'wevu_physics'))
const raw = readFileSync(artifact.filenames.find(name => name.endsWith('.wasm')))
assert.ok(!raw.includes(homedir()) && !raw.includes(cwd), 'Local build path in WASM')
const module = new WebAssembly.Module(raw)
assert.deepEqual(WebAssembly.Module.imports(module), [])
assert.ok(WebAssembly.Module.exports(module).every(e => e.kind === 'memory' || e.kind === 'function'))
const { memory, abi, probeRound } = new WebAssembly.Instance(module).exports
assert.equal(abi(), joints ? 2 : 1)
assert.ok(memory.buffer.byteLength <= memoryLimit, 'WASM memory budget exceeded')
if (diagnostic >= 0) {
  const output = process.argv[diagnostic + 1]
  assert.ok(output && !check && !animation && typeof probeRound === 'function')
  writeFileSync(output, raw)
  console.log({ version, diagnostic: raw.length, memory: memory.buffer.byteLength })
  process.exit(0)
}
assert.equal(probeRound, undefined)
const path = fileURLToPath(new URL(`../native/assets/${animation ? 'animation' : joints ? 'dense3d-joints' : large ? 'dense3d-large' : dense ? 'dense3d' : 'physics'}.wasm`, import.meta.url))
const br = check ? readFileSync(`${path}.br`) : brotliCompressSync(raw)
assert.ok(raw.length <= 100 * 1024 && br.length <= (dense || animation ? 24 : 16) * 1024, 'Physics WASM size budget exceeded')
assert.ok(brotliDecompressSync(br).equals(raw), 'Brotli physics asset does not match source')
if (check) {
  assert.ok(readFileSync(path).equals(raw), 'Rust sources and packaged physics.wasm diverged')
}
else {
  mkdirSync(new URL('../native/assets/', import.meta.url), { recursive: true })
  writeFileSync(path, raw)
  writeFileSync(`${path}.br`, br)
}
console.log({ version, raw: raw.length, br: br.length, memory: memory.buffer.byteLength })
