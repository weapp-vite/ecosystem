import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'
import { stdout } from 'node:process'
import { createDenseWorld3D } from '@wevu/pixijs/physics'
import { benchDense3D } from './dense3D.mjs'

const dense = options => createDenseWorld3D({ ...options, cellSize: 1.35 })
const now = () => performance.now()
for (const count of [500, 1000, 2000]) {
  const scan = benchDense3D(count, now)
  const indexed = benchDense3D(count, now, dense)
  assert.equal(indexed.contacts, scan.contacts)
  assert.equal(indexed.digest, scan.digest)
  assert.equal(indexed.checksum, scan.checksum)
  assert.ok(indexed.candidates < scan.candidates)
  stdout.write(`${JSON.stringify({ scan, indexed })}\n`)
}
