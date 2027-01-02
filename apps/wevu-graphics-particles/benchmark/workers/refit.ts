import initIncremental from '../incremental.wasm?init'
import { compareRefit } from '../refitTrial'
import initBaseline from '../sequential.wasm?init'
import { solverOptions } from '../solverBreakdown'
import { measure } from './measure'

measure(async (short) => {
  const baseline = await initBaseline({})
  const candidate = await initIncremental({})
  const rebuild = await initIncremental({})
  const velocity = await initIncremental({})
  return compareRefit([baseline, candidate, rebuild, velocity], solverOptions(short))
})
