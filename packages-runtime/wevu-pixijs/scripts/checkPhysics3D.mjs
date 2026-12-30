import { performance } from 'node:perf_hooks'
import { stdout } from 'node:process'
import { benchPhysics3D } from './physics3D.mjs'

stdout.write(`${JSON.stringify(benchPhysics3D(() => performance.now()), null, 2)}\n`)
