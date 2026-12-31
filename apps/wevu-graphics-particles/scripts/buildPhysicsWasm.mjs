import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'

const dir = 'wasm-lab/kernel/generated'
mkdirSync(dir, { recursive: true })
const br = readFileSync(new URL(import.meta.resolve('@wevu/pixijs/physics.wasm.br')))
writeFileSync(`${dir}/physics.wasm.br`, br)
writeFileSync(`${dir}/sizes.json`, `${JSON.stringify({ br: br.length }, null, 2)}\n`)
