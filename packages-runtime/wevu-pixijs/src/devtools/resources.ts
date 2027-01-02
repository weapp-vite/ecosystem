/** 资源读数由缓存、纹理监控或资源包提供，不代表进程或 GPU 的物理占用。 */
export interface DebugResourceSource {
  readonly id: string
  readonly label: string
  read: () => {
    bytes: number
    budgetBytes: number
    count: number
    pinnedBytes?: number
    hits?: number
    misses?: number
    evicted?: number
  }
  /** 回收空闲资源。使用中的资源必须保留。 */
  trim?: () => void
}
function measure(source: DebugResourceSource) {
  const { bytes, budgetBytes, count, pinnedBytes, hits, misses, evicted } = source.read()
  for (const v of [bytes, budgetBytes, count, pinnedBytes ?? 0, hits ?? 0, misses ?? 0, evicted ?? 0]) {
    if (!Number.isSafeInteger(v) || v < 0) {
      throw new RangeError('Invalid resource reading')
    }
  }
  if (pinnedBytes !== undefined && pinnedBytes > bytes) {
    throw new RangeError('Pinned size exceeds allocation')
  }
  return {
    id: source.id,
    label: source.label,
    bytes,
    budgetBytes,
    count,
    pinnedBytes,
    hits,
    misses,
    evicted,
    reclaimable: !!source.trim,
    overBudget: bytes > budgetBytes,
  }
}
/** 按池汇总，只有请求快照时才访问宿主。峰值只计已采集的读数。 */
export function createResourceMonitor() {
  const sources = new Map<string, DebugResourceSource>()
  let peakBytes = 0
  function sample() {
    const rows = Array.from(sources.values(), measure)
    let bytes = 0
    let count = 0
    let budgetBytes = 0
    for (const row of rows) {
      bytes += row.bytes
      count += row.count
      budgetBytes += row.budgetBytes
    }
    peakBytes = Math.max(peakBytes, bytes)
    return { rows, bytes, count, budgetBytes, peakBytes }
  }
  return {
    attach(source: DebugResourceSource) {
      const id = source.id
      if (!id || sources.has(id)) {
        throw new Error('Invalid or duplicate resource pool')
      }
      const binding = { id, label: source.label, read: source.read.bind(source), trim: source.trim?.bind(source) }
      sources.set(id, binding)
      return () => {
        if (sources.get(id) === binding) {
          sources.delete(id)
        }
      }
    },
    sample,
    collect(id: string) {
      const source = sources.get(id)
      if (!source?.trim) {
        throw new Error('Pool cannot be reclaimed')
      }
      const before = measure(source).bytes
      source.trim()
      return Math.max(0, before - measure(source).bytes)
    },
    clear() {
      sources.clear()
      peakBytes = 0
    },
  }
}
