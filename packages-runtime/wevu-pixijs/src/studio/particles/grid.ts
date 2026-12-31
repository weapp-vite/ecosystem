import type { XYZ } from '../../3d/rotationTypes'

/** 固定大小哈希桶，重建时只更新格坐标和桶内逆序链，不复制粒子位置。 */
export function particleGrid(positions: XYZ[], h: number) {
  const count = positions.length
  const heads = new Int32Array(2 ** Math.ceil(Math.log2(4 * count)))
  const next = new Int32Array(count)
  const x = new Int32Array(count)
  const y = new Int32Array(count)
  const z = new Int32Array(count)
  function bucket(a: number, b: number, c: number) {
    return (Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791)) & (heads.length - 1)
  }
  function rebuild() {
    heads.fill(-1)
    for (let i = 0; i < count; i++) {
      const p = positions[i]!
      x[i] = Math.floor(p[0] / h)
      y[i] = Math.floor(p[1] / h)
      z[i] = Math.floor(p[2] / h)
      const key = bucket(x[i]!, y[i]!, z[i]!)
      next[i] = heads[key]!
      heads[key] = i
    }
  }
  // 默认每对只访问一次；指定连续组区间后，沿逆序链只查后续组，不扫描本组邻居。
  function pairs(visit: (i: number, j: number) => void, start = 0, groupEnd?: number) {
    const end = groupEnd ?? count
    for (let i = start; i < end; i++) {
      const first = groupEnd ?? i + 1
      for (let dx = -1; dx <= 1; dx++) {
        const a = (x[i]! + dx) | 0
        for (let dy = -1; dy <= 1; dy++) {
          const b = (y[i]! + dy) | 0
          for (let dz = -1; dz <= 1; dz++) {
            const c = (z[i]! + dz) | 0
            for (let j = heads[bucket(a, b, c)]!; j >= first; j = next[j]!) {
              // 逐格核对坐标，哈希碰撞不会重复计入邻居。
              if (x[j] === a && y[j] === b && z[j] === c) {
                visit(i, j)
              }
            }
          }
        }
      }
    }
  }
  return { rebuild, pairs }
}
