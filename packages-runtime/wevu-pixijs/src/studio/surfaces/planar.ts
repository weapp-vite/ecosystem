/** 按固定运算顺序归一化二维向量，消除不同宿主 hypot 舍入差异，避免直接平方溢出。 */
export function planarLength(x: number, y: number) {
  const a = Math.abs(x)
  const b = Math.abs(y)
  const scale = Math.max(a, b)
  if (!scale || scale === Infinity) {
    return scale
  }
  const ratio = Math.min(a, b) / scale
  return scale * Math.sqrt(1 + ratio * ratio)
}

/** 在常用角度内共用一次象限归约，同时求旋转轴分量，避免宿主三角函数末位差异累积。 */
export function rotationAxis(angle: number, out: [number, number]) {
  // 对极大角度交给宿主做高精度周期归约，不用短常量损失整个相位。
  if (Math.abs(angle) > 1048576) {
    out[0] = Math.cos(angle)
    out[1] = Math.sin(angle)
    return
  }
  // π/2 高位保留 33 位，乘以此范围内的整数象限数不发生舍入。
  const quadrant = Math.round(angle / (Math.PI / 2))
  const r = angle - quadrant * 1.5707963267341256 - quadrant * 6.077100506506192e-11
  const r2 = r * r
  let sine = 1
  let cosine = 1
  // |r| ≤ π/4；正弦到 17 次、余弦到 16 次，省略的首项均小于 3e-18。
  for (let n = 16; n >= 2; n -= 2) {
    sine = 1 - (r2 * sine) / (n * (n + 1))
    cosine = 1 - (r2 * cosine) / (n * (n - 1))
  }
  sine *= r
  const odd = quadrant & 1
  const x = odd ? sine : cosine
  const y = odd ? cosine : sine
  out[0] = (quadrant + 1) & 2 ? -x : x
  out[1] = quadrant & 2 ? -y : y
}
