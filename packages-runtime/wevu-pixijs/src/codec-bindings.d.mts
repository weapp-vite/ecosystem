import type { DracoDecoderModule } from './studio/draco'
import type { Ktx2Basis } from './studio/ktx2'

type Imports = WebAssembly.Imports
export declare function createDraco(options: {
  instantiateWasm: (imports: Imports, receive: (instance: WebAssembly.Instance) => void) => void
  onAbort: (reason: unknown) => void
}): Promise<DracoDecoderModule>

export declare const BasisUniversal: {
  getInstance: (load: (imports: Imports) => {
    then: (receive: (result: { instance: WebAssembly.Instance }) => void) => void
  }) => Promise<Ktx2Basis>
}
