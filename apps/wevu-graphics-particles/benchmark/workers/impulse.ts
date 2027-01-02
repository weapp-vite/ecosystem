import initLarge from '@wevu/pixijs/dense3d-large.wasm?init'
import { compareImpulses } from '../impulseTrial'
import initSequential from '../sequential.wasm?init'
import { solverOptions } from '../solverBreakdown'
import { measure } from './measure'

measure(async (short) => {
  const ordinary = await initLarge({})
  const candidate = await initSequential({})
  return compareImpulses([ordinary, candidate], solverOptions(short))
})
