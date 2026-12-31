type Vector = [number, number, number]

export interface SphereHit3D {
  /** 首次接触占本步的比例，初始相交时为 0。 */
  time: number
  /** 从第二球指向第一球的单位法线。 */
  normal: Vector
}

/** 以两球相对位置、相对位移和半径和扫描一步；未命中不改写 out。 */
export function sweepSphere3D(offset: Readonly<Vector>, delta: Readonly<Vector>, radius: number, out: SphereHit3D) {
  const [x, y, z] = offset
  const [u, v, w] = delta
  const a = u * u + v * v + w * w
  const b = x * u + y * v + z * w
  const c = x * x + y * y + z * z - radius * radius
  if (!(radius > 0) || !Number.isFinite(a + c)) {
    throw new RangeError('Invalid sphere sweep')
  }
  let time = 0
  if (c > 0) {
    if (b >= 0) {
      return null
    }
    // 用叉积求直线到球心的距离，避免高速掠过时两个大数相减。
    const h = a * radius * radius - (y * w - z * v) ** 2 - (z * u - x * w) ** 2 - (x * v - y * u) ** 2
    if (h < 0) {
      return null
    }
    time = c / (Math.sqrt(h) - b)
    if (!(time <= 1)) {
      return null
    }
  }
  let nx = x + time * u
  let ny = y + time * v
  let nz = z + time * w
  let length = Math.hypot(nx, ny, nz)
  if (!length) {
    nx = a ? -u : 1
    ny = -v
    nz = -w
    length = Math.sqrt(a) || 1
  }
  out.time = time
  out.normal[0] = nx / length
  out.normal[1] = ny / length
  out.normal[2] = nz / length
  return out
}

/** 无摩擦、无自旋球体的法向冲量。速度原地修改，逆质量为 0 表示固定体。 */
export function resolveSphere3D(hit: SphereHit3D, a: Vector, b: Vector, invA: number, invB: number, restitution = 1) {
  if (!(invA >= 0 && invB >= 0 && Number.isFinite(invA + invB) && restitution >= 0 && restitution <= 1)) {
    throw new RangeError('Invalid sphere response')
  }
  const n = hit.normal
  const speed = (a[0] - b[0]) * n[0] + (a[1] - b[1]) * n[1] + (a[2] - b[2]) * n[2]
  if (speed >= 0 || !(invA + invB)) {
    return 0
  }
  const impulse = -(1 + restitution) * speed / (invA + invB)
  for (let i = 0; i < 3; i++) {
    a[i] += impulse * invA * n[i]!
    b[i] -= impulse * invB * n[i]!
  }
  return impulse
}
