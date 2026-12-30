import { handleDense } from './simulation'

declare const worker: { onMessage: (listener: typeof handleDense) => void }
worker.onMessage(request => handleDense(request))
