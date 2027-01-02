import { compareLocality } from '../localTrial'
import initBaseline from '../sequential.wasm?init'
import { solverOptions } from '../solverBreakdown'
import initTimed from '../timed.wasm?init'
import initTuned from '../tuned.wasm?init'
import { measure } from './measure'

measure(async (short) => {
  const baseline = await initBaseline({})
  const tuned = await initTuned({})
  const timed = await initTimed({})
  return compareLocality([baseline, tuned, timed], solverOptions(short))
})
