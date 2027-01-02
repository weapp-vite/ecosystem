import initBaseline from '../sequential.wasm?init'
import { solverOptions } from '../solverBreakdown'
import initGrid from '../voxel.wasm?init'
import { compareVoxels } from '../voxelTrial'
import { measure } from './measure'

measure(async (short) => {
  const original = await initBaseline({})
  const matrix = await initGrid({})
  const scalar = await initGrid({})
  return compareVoxels([original, matrix, scalar], solverOptions(short))
})
