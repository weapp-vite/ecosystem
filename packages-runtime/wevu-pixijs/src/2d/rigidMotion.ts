import type { Manifold, Rigid } from './rigidTypes'
import { collide, resolveContact } from './rigidGeometry'
import { sweep } from './rigidSweep'
import { orient, sleepNext } from './rigidTypes'

export function accepts(a: Rigid, b: Rigid) {
  return (a.inverse || b.inverse) && (a.mask & b.category) && (b.mask & a.category)
}

// 旋转扫掠自行裁剪外接圆轨迹。固定朝向只按相对位移扩张两轴。
function candidate(a: Rigid, b: Rigid, dt: number, rotation?: typeof sweep) {
  return (!b.bullet || b.id > a.id) && accepts(a, b)
    && ((rotation && (a.angularVelocity || b.angularVelocity))
      || (Math.abs(a.x - b.x) <= (a.halfX + b.halfX + Math.abs(a.vx - b.vx) * dt) * 1.000000001
        && Math.abs(a.y - b.y) <= (a.halfY + b.halfY + Math.abs(a.vy - b.vy) * dt) * 1.000000001))
}

export function wake(body: Rigid) {
  // 休眠组用环连接。抽走底层支撑时同步唤醒整列，并断开所有引用。
  let current: Rigid | undefined = body
  while (current) {
    const next: Rigid | undefined = current[sleepNext]
    current.sleeping = false
    current.idle = 0
    current[sleepNext] = undefined
    current = next === body ? undefined : next
  }
}

function advance(list: Rigid[], seconds: number, rotation?: typeof sweep) {
  for (const body of list) {
    if (body.inverse && !body.sleeping) {
      body.x += body.vx * seconds
      body.y += body.vy * seconds
      if (rotation && body.angularVelocity) {
        orient(body, body.angle + body.angularVelocity * seconds)
      }
    }
  }
}

/** 扫掠每次只前进到最早的实体碰撞，反弹后重新计算剩余路径，不能触发墙后的传感器。 */
export function createMotion(list: Rigid[], bullets: Rigid[], threshold: number, touch?: (a: Rigid, b: Rigid) => void, rotation?: typeof sweep) {
  const toi = rotation ?? sweep
  const hit: Manifold = { x: 0, y: 0, nx: 0, ny: 0, depth: 0 }
  // 同一时刻的命中必须一起解算，推进后再扫可能因浮点误差把相切误判为穿透。
  // 缓存只保留下标与数值，移除物体后不会通过碰撞记录继续持有它。
  const impacts: (Manifold & { projectile: number, target: number })[] = []
  return (dt: number) => {
    if (!bullets.length) {
      advance(list, dt, rotation)
      return
    }
    // 初始穿透会改变位置和速度，必须在计算任何候选的命中时间之前处理完。
    for (const a of bullets) {
      if (a.sensor) {
        continue
      }
      for (const b of list) {
        if (!b.sensor && candidate(a, b, 0) && collide(a, b, hit) && hit.depth > 0) {
          wake(a)
          wake(b)
          touch?.(a, b)
          resolveContact(a, b, hit, threshold)
        }
      }
    }
    let remaining = dt
    // 多体夹击时零时刻冲量可能来回传递。达到上限停在最后一个安全位置，不跨越阻挡物。
    for (let round = 0; remaining > 0 && round < 32 * bullets.length; round++) {
      let count = 0
      let earliest = remaining
      for (let i = 0; i < bullets.length; i++) {
        const a = bullets[i]!
        if (a.sensor) {
          continue
        }
        for (let j = 0; j < list.length; j++) {
          const b = list[j]!
          if (b.sensor || !candidate(a, b, earliest, rotation)) {
            continue
          }
          const time = toi(a, b, earliest, hit)
          if (time <= earliest) {
            if (time < earliest) {
              earliest = time
              count = 0
            }
            const impact = impacts[count]
            if (impact) {
              impact.projectile = i
              impact.target = j
              Object.assign(impact, hit)
            }
            else {
              impacts.push({ ...hit, projectile: i, target: j })
            }
            count++
          }
        }
      }
      if (touch) {
        for (const a of bullets) {
          for (const b of list) {
            if (!(a.sensor || b.sensor) || !candidate(a, b, earliest, rotation)) {
              continue
            }
            if (collide(a, b, hit) || toi(a, b, earliest, hit) <= earliest) {
              touch(a, b)
            }
          }
        }
      }
      advance(list, earliest, rotation)
      if (!count) {
        break
      }
      remaining -= earliest
      for (let i = 0; i < count; i++) {
        const impact = impacts[i]!
        const a = bullets[impact.projectile]!
        const b = list[impact.target]!
        wake(a)
        wake(b)
        touch?.(a, b)
        resolveContact(a, b, impact, threshold)
      }
    }
  }
}
