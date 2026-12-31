import type { StudioMeshoptDecoder } from './studio/compressedGltf'
import type { DracoDecoderModule } from './studio/draco'
import type { Ktx2Basis } from './studio/ktx2'
import { BasisUniversal, createDraco } from './codec-bindings.mjs'
import { meshoptLayout } from './studio/meshopt'

/** 接受 weapp-vite 的 .wasm?init 或标准 WebAssembly.instantiate 返回值。 */
export type StudioWasmInit = (imports: WebAssembly.Imports) => Promise<WebAssembly.Instance | WebAssembly.WebAssemblyInstantiatedSource>

async function instantiate(init: StudioWasmInit, imports: WebAssembly.Imports) {
  const result = await init(imports)
  return 'instance' in result ? result.instance : result
}

/** 创建独立的 Draco 解码器。同一页面的网格可以共用一个实例。 */
export function loadDracoDecoder(init: StudioWasmInit): Promise<DracoDecoderModule> {
  return new Promise((resolve, reject) => {
    createDraco({
      instantiateWasm(imports, receive) {
        instantiate(init, imports).then(receive).catch(reject)
      },
      onAbort: reject,
    }).then(resolve, reject)
  })
}

let basis: Promise<Ktx2Basis> | undefined

/** Basis 的模块为单例。共享并发初始化；加载失败后允许传入新的初始化器。 */
export function loadBasisTranscoder(init: StudioWasmInit): Promise<Ktx2Basis> {
  // Emscripten 只提供成功回调。宿主加载和绑定导出时的错误均需回到调用者。
  basis ??= new Promise<Ktx2Basis>((resolve, reject) => {
    BasisUniversal.getInstance(imports => ({
      then(receive) {
        instantiate(init, imports).then(instance => receive({ instance })).catch(reject)
      },
    })).then(resolve, reject)
  }).catch((error) => {
    basis = undefined
    throw error
  })
  return basis
}

type Decode = (dst: number, count: number, stride: number, src: number, length: number) => number
type Filter = (dst: number, count: number, stride: number) => void

interface MeshoptKernel {
  memory: WebAssembly.Memory
  __wasm_call_ctors: () => void
  sbrk: (bytes: number) => number
  meshopt_decodeVertexBuffer: Decode
  meshopt_decodeIndexBuffer: Decode
  meshopt_decodeIndexSequence: Decode
  meshopt_decodeFilterOct: Filter
  meshopt_decodeFilterQuat: Filter
  meshopt_decodeFilterExp: Filter
  meshopt_decodeFilterColor: Filter
}

/** 加载包内非 SIMD 版 Meshopt 解码器。只在本次同步解码期间使用实例的临时内存。 */
export async function loadMeshoptDecoder(init: StudioWasmInit): Promise<StudioMeshoptDecoder> {
  const kernel = (await instantiate(init, {})).exports as unknown as MeshoptKernel
  kernel.__wasm_call_ctors()
  const { memory, sbrk } = kernel
  const decode: Record<string, Decode> = {
    ATTRIBUTES: kernel.meshopt_decodeVertexBuffer,
    TRIANGLES: kernel.meshopt_decodeIndexBuffer,
    INDICES: kernel.meshopt_decodeIndexSequence,
  }
  const filters: Record<string, Filter> = {
    OCTAHEDRAL: kernel.meshopt_decodeFilterOct,
    QUATERNION: kernel.meshopt_decodeFilterQuat,
    EXPONENTIAL: kernel.meshopt_decodeFilterExp,
    COLOR: kernel.meshopt_decodeFilterColor,
  }
  return {
    ready: Promise.resolve(),
    decodeGltfBuffer(target, count, stride, bytes, mode, filter = 'NONE') {
      const length = meshoptLayout(count, stride, mode, filter)
      if (target.byteLength < length || !bytes.byteLength || bytes.byteLength > 64 * 1024 * 1024) {
        throw new RangeError('Invalid meshopt buffer size')
      }
      const padded = (count + 3) & ~3
      const capacity = padded * stride
      const base = sbrk(capacity + bytes.byteLength)
      if (base < 0) {
        throw new RangeError('Cannot allocate meshopt buffers')
      }
      try {
        const src = base + capacity
        new Uint8Array(memory.buffer, src, bytes.byteLength).set(bytes)
        if (decode[mode]!(base, count, stride, src, bytes.byteLength) !== 0) {
          throw new TypeError('Malformed meshopt stream')
        }
        if (filter !== 'NONE') {
          filters[filter]!(base, padded, stride)
        }
        target.set(new Uint8Array(memory.buffer, base, length))
      }
      finally {
        sbrk(base - sbrk(0))
      }
    },
  }
}
