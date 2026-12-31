export interface ContactHeatOptions3D {
  /** 参与统计的动态体数，ID 从 1 开始；传入的视图不含静态墙。 */
  count: number
  /** 统计轴及其世界坐标范围。越界的位置归入最近的端区。 */
  axis?: 'x' | 'y' | 'z'
  min: number
  max: number
  /** 默认按 10 个区域累计 30 步，输出命中最多的三个刚体。 */
  bins?: number
  window?: number
  top?: number
}

export interface ContactHotspot3D {
  id: number
  hits: number
}

/** 收集实际物理步的首轮接触端点，而非渲染帧。窗口不重叠；同数时按槽位升序。 */
export function createContactHeat3D(options: ContactHeatOptions3D) {
  const { count, axis = 'z', min, max, bins = 10, window = 30, top = 3 } = options
  const offset = axis === 'x' ? 0 : axis === 'y' ? 1 : axis === 'z' ? 2 : -1
  const span = (max - min) / bins
  if (offset < 0 || !Number.isSafeInteger(count) || count < 1 || count > 1_000_000
    || !Number.isSafeInteger(bins) || bins < 1 || bins > 65536
    || !Number.isSafeInteger(window) || window < 1 || window > 65536
    || !Number.isSafeInteger(top) || top < 1 || top > 64 || !(span > 0 && Number.isFinite(span))) {
    throw new RangeError('Invalid contact heat limits')
  }
  const hits = new Uint32Array(count)
  const zones = new Float64Array(bins)
  let steps = 0
  let hotId = 0
  let hotHits = 0
  function reset() {
    hits.fill(0)
    zones.fill(0)
    steps = hotId = hotHits = 0
  }
  return {
    bytes: hits.byteLength + zones.byteLength,
    /** 本步峰值端点；本步没有接触时为 0。 */
    get hotId() { return hotId },
    get hotHits() { return hotHits },
    reset,
    /** 每步调用一次。仅窗口结束返回独立的排行和分区快照。 */
    collect(source: Uint16Array, pose: Float32Array) {
      if (source.length !== count || pose.length !== count * 7) {
        throw new RangeError('Mismatched contact and pose counts')
      }
      hotId = hotHits = 0
      for (let i = 0; i < count; i++) {
        const n = source[i]!
        if (!n) {
          continue
        }
        const position = pose[i * 7 + offset]!
        if (!Number.isFinite(position)) {
          reset()
          throw new RangeError('Non-finite contact coordinate')
        }
        if (n > hotHits) {
          hotHits = n
          hotId = i + 1
        }
        hits[i] = hits[i]! + n
        const zone = Math.max(0, Math.min(bins - 1, Math.floor((position - min) / span)))
        zones[zone] = zones[zone]! + n
      }
      if (++steps < window) {
        return
      }
      const bodies: ContactHotspot3D[] = []
      for (let i = 0; i < count; i++) {
        const n = hits[i]!
        if (!n || (bodies.length === top && n <= bodies[top - 1]!.hits)) {
          continue
        }
        let rank = bodies.length
        while (rank && bodies[rank - 1]!.hits < n) {
          rank--
        }
        bodies.splice(rank, 0, { id: i + 1, hits: n })
        if (bodies.length > top) {
          bodies.pop()
        }
      }
      let index = 0
      for (let i = 1; i < bins; i++) {
        if (zones[i]! > zones[index]!) {
          index = i
        }
      }
      const zone = zones[index] ? { axis, index, hits: zones[index]!, min: min + index * span, max: index === bins - 1 ? max : min + (index + 1) * span } : null
      steps = 0
      hits.fill(0)
      zones.fill(0)
      return { bodies, zone }
    },
  }
}
