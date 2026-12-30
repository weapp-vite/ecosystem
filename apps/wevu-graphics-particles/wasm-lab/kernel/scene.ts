import type { WasmWorld2D } from '@wevu/pixijs/physics-wasm'
import { createGridRigidWorld2D } from '@wevu/pixijs/physics'

const fields = ['x', 'y', 'vx', 'vy', 'angle', 'angularVelocity'] as const

export const dt = 1 / 60

function seed(i: number, columns: number) {
  const gap = 320 / columns
  return {
    x: (i % columns + 0.5) * gap,
    y: (Math.floor(i / columns) + 0.5) * gap,
    vx: Math.cos(i * 2.4) * 90,
    vy: Math.sin(i * 2.4) * 90,
    angle: 0,
    angularVelocity: i % 2 ? 1.8 : -1.8,
  }
}

export function bodySize(count: number) {
  return count > 3000 ? 3 : count > 2000 ? 4 : 6
}

export function createReference(count: number, world = createGridRigidWorld2D({ gravityY: 90, cellSize: 9 })) {
  const size = bodySize(count)
  // 墙在场外互相覆盖，避免两个共端点的短边把高速旋转方块挤出角落。
  for (const edge of [-10, 330]) {
    world.add({ shape: 'box', x: edge, y: 160, width: 20, height: 360, mass: 0 })
    world.add({ shape: 'box', x: 160, y: edge, width: 360, height: 20, mass: 0 })
  }
  const columns = Math.ceil(Math.sqrt(count))
  const bodies = Array.from({ length: count }, (_, i) => world.add({
    ...(i % 2 ? { shape: 'box' as const, width: size, height: size } : { shape: 'circle' as const, radius: size / 2 }),
    ...seed(i, columns),
    restitution: 1,
  }))
  return { bodies, world }
}

/** 质量均为 1，按圆和方块的实际转动惯量统计两倍机械能；只在自检和帧采样外调用。 */
export function mechanicalEnergy(bodies: ReturnType<typeof createReference>['bodies']) {
  const size = bodySize(bodies.length)
  let energy = 0
  for (const b of bodies) {
    if (!(b.x >= 0 && b.x <= 320 && b.y >= 0 && b.y <= 320 && Number.isFinite(b.angle))) {
      throw new Error('刚体中心越界或姿态异常')
    }
    const inertia = size ** 2 / (b.shape === 'circle' ? 8 : 6)
    energy += b.vx ** 2 + b.vy ** 2 + inertia * b.angularVelocity ** 2 + 180 * (320 - b.y)
  }
  if (!Number.isFinite(energy)) {
    throw new TypeError('机械能非有限值')
  }
  return energy
}

/** libm 与宿主三角函数的舍入差会经碰撞放大，只在短程逐体对照。 */
export function checkNative(world: WasmWorld2D) {
  const reference = createReference(100)
  let hits = 0
  try {
    const { bodies } = createReference(100, world)
    for (let step = 1; step <= 100; step++) {
      world.advance(dt)
      if (world.stats.steps !== 1) {
        throw new Error(`第 ${step} 步时钟异常`)
      }
      hits += world.stats.contacts
      if (step <= 12) {
        reference.world.advance(dt)
        if (reference.world.stats.contacts !== world.stats.contacts || reference.world.stats.candidatePairs !== world.stats.candidatePairs) {
          throw new Error(`第 ${step} 步接触或候选不一致`)
        }
      }
      let energy = 0
      for (let i = 0; i < bodies.length; i++) {
        const b = bodies[i]!
        if (step <= 12) {
          for (const field of fields) {
            if (!(Math.abs(b[field] - reference.bodies[i]![field]) <= 1e-7)) {
              throw new Error(`第 ${step} 步 #${i} ${field} 偏差过大`)
            }
          }
        }
        if (!(b.x >= 0 && b.x <= 320 && b.y >= 0 && b.y <= 320 && Number.isFinite(b.angle))) {
          throw new Error(`第 ${step} 步 #${i} 越界或姿态异常`)
        }
        energy += b.vx ** 2 + b.vy ** 2 + (i % 2 ? 6 : 4.5) * b.angularVelocity ** 2 + 180 * (320 - b.y)
      }
      if (!(energy > 0 && energy < 100 * 80000)) {
        throw new Error(`第 ${step} 步能量异常`)
      }
    }
    if (!hits) {
      throw new Error('未产生有效碰撞')
    }
  }
  finally {
    reference.world.clear()
    world.clear()
  }
}
