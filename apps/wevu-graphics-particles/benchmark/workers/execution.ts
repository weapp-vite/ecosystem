import initMatrix from '../execution/matrix.wasm?init'
import initO3 from '../execution/o3.wasm?init'
import initOs from '../execution/os.wasm?init'
import initOutline from '../execution/outline.wasm?init'
import * as plain from '../execution/plain.mjs'
import initBase from '../execution/seq.wasm?init'
import initSingle from '../execution/single.wasm?init'
import { sizes } from '../execution/sizes'
import { compareExecution } from '../executionTrial'
import { solverOptions } from '../solverBreakdown'
import { measure } from './measure'

measure(async (short) => {
  const modules = {
    baseline: () => initBase({}),
    matrix: await initMatrix({}),
    outline: await initOutline({}),
    o3: await initO3({}),
    os: await initOs({}),
    js: { exports: plain },
    single: await initSingle({}),
  }
  return compareExecution(modules, solverOptions(short), sizes)
})
