import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const base = fileURLToPath(new URL('../dist/benchmark/', import.meta.url))
const config = JSON.parse(readFileSync(`${base}app.json`, 'utf8'))
const roots = config.subPackages.map(p => p.root)
assert.ok(config.subPackages.some(p => p.root === 'codecs' && p.independent))
const totals = new Map(['main', ...roots].map(name => [name, 0]))
const wasm = new Set()
for (const path of readdirSync(base, { recursive: true, encoding: 'utf8' })) {
  const info = statSync(base + path)
  if (!info.isFile()) {
    continue
  }
  const [folder] = path.split(/[\\/]/)
  const group = roots.includes(folder) ? folder : 'main'
  totals.set(group, totals.get(group) + info.size)
  const match = /(?:^|[\\/])(basis|draco|meshopt)(?:-[^/]+)?\.wasm$/.exec(path)
  if (match) {
    assert.equal(group, 'codecs', `Decoder outside the independent package: ${path}`)
    wasm.add(match[1])
  }
}
assert.deepEqual(wasm, new Set(['basis', 'draco', 'meshopt']))
for (const [name, bytes] of totals) {
  const budget = name === 'main' ? 1536 * 1024 : 2 * 1024 * 1024
  assert.ok(bytes > 0 && bytes <= budget, `${name}: ${bytes} B; budget ${budget} B`)
  console.log(`${name}: ${bytes} B`)
}
