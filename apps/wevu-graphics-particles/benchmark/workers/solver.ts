import initLarge from '@wevu/pixijs/dense3d-large.wasm?init'
import initOrdered from '../ordered.wasm?init'
import initProbe from '../probe.wasm?init'
import { solveComparison, solverOptions } from '../solverBreakdown'
import { measure } from './measure'

measure(async (short) => {
  const ordinary = await initLarge({})
  const ordered = await initOrdered({})
  const probe = await initProbe({})
  return solveComparison([ordinary, ordered, probe], solverOptions(short))
})
