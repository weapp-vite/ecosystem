import type { Cell } from './navigation'

/** 圆盘角色。每步前写入期望速度；位置、实际速度和期望速度使用不同的向量。 */
export interface CrowdAgent {
  /** 群内唯一，也决定同一步内的避让优先级。 */
  readonly id: string
  readonly position: Cell
  readonly velocity: Cell
  /** 每秒移动的格数，不会被避让器改写。 */
  readonly preferred: Cell
  readonly radius: number
  /** 设为 0 时充当固定障碍。 */
  readonly maxSpeed: number
}

interface Motion {
  wishX: number
  wishY: number
  vx: number
  vy: number
  next: number
}

const horizon = 1
// 从直行向两侧依次试探，同样可行时靠右。末档精确垂直，允许贴着圆盘切向走。
const turns = [[1, 0]]
for (let i = 1; i <= 6; i++) {
  const angle = i * Math.PI / 12
  const cos = i === 6 ? 0 : Math.cos(angle)
  const sin = Math.sin(angle)
  turns.push([cos, sin], [cos, -sin])
}

function checkAgent(agent: CrowdAgent) {
  const { position, velocity, preferred, radius, maxSpeed } = agent
  if (!agent.id || !Number.isFinite(position.x) || !Number.isFinite(position.y)
    || !Number.isFinite(velocity.x) || !Number.isFinite(velocity.y)
    || !Number.isFinite(preferred.x) || !Number.isFinite(preferred.y)
    || !Number.isFinite(radius) || radius <= 0 || !Number.isFinite(maxSpeed) || maxSpeed < 0
    || position === velocity || position === preferred || velocity === preferred) {
    throw new RangeError('Invalid crowd agent')
  }
}

// 相对速度沿圆心连线靠近时，求首次接触时间；擦边或正脱离重叠不阻挡。
function contact(dx: number, dy: number, vx: number, vy: number, radius: number): number {
  const dot = dx * vx + dy * vy
  if (dot <= 0) {
    return Infinity
  }
  const speed2 = vx * vx + vy * vy
  const cross = dx * vy - dy * vx
  const discriminant = radius * radius * speed2 - cross * cross
  return discriminant <= 0 ? Infinity : (dot - Math.sqrt(discriminant)) / speed2
}

/**
 * 按连续格坐标就地更新位置和实际速度。单步 0～0.1 秒，0 不改变状态。
 * lineClear 检查整个扫掠圆盘能否通行；终点向量仅供回调期间读取。
 * 局部避让不代替寻路，堵死时停下。初始重叠也只会限速移开，不会瞬移。
 */
export function createCrowd(options: { lineClear?: (a: Readonly<Cell>, b: Readonly<Cell>, radius: number) => boolean } = {}) {
  const order: CrowdAgent[] = []
  const motions: Motion[] = []
  const buckets = new Map<number, number>()
  const nearby: number[] = []
  const end = { x: 0, y: 0 }

  function steer(index: number, size: number, seconds: number) {
    const { position, radius, maxSpeed } = order[index]
    if (!maxSpeed) {
      return
    }
    const motion = motions[index]
    let x = motion.wishX
    let y = motion.wishY
    let penetration = 0
    const column = Math.floor(position.x / size)
    const row = Math.floor(position.y / size)
    nearby.length = 0
    for (let oy = -1; oy <= 1; oy++) {
      for (let ox = -1; ox <= 1; ox++) {
        const key = ((row + oy) << 16) | ((column + ox) & 0xFFFF)
        for (let j = buckets.get(key) ?? -1; j !== -1; j = motions[j].next) {
          if (j === index) {
            continue
          }
          const other = order[j]
          const dx = position.x - other.position.x
          const dy = position.y - other.position.y
          const distance2 = dx * dx + dy * dy
          const sum = radius + other.radius
          const reach = sum + (maxSpeed + other.maxSpeed) * horizon
          if (distance2 > reach * reach) {
            continue
          }
          nearby.push(j)
          if (distance2 < sum * sum) {
            const distance = Math.sqrt(distance2)
            const depth = sum - distance
            if (depth > penetration) {
              penetration = depth
              const speed = Math.min(maxSpeed, depth / seconds)
              x = distance ? dx / distance * speed : index < j ? -speed : speed
              y = distance ? dy / distance * speed : 0
            }
          }
        }
      }
    }
    if (!x && !y) {
      return
    }

    let best = -Infinity
    for (const [cos, sin] of turns) {
      const vx = x * cos - y * sin
      const vy = y * cos + x * sin
      let safe = horizon
      for (const j of nearby) {
        const other = order[j]
        const plan = motions[j]
        const dx = other.position.x - position.x
        const dy = other.position.y - position.y
        const sum = radius + other.radius
        // 已选速度锁定，未选者先预留原地不动的退路，保证后者即便被墙挡住也安全。
        if (contact(dx, dy, vx - plan.vx, vy - plan.vy, sum) < seconds) {
          safe = -Infinity
          break
        }
        // 期望速度只参与预测评分，不能否决本步安全的退让，尤其是正在脱离的重叠。
        safe = Math.min(safe, Math.max(0, contact(dx, dy, vx - plan.wishX, vy - plan.wishY, sum)))
        if (safe <= best) {
          break
        }
      }
      if (safe <= best) {
        continue
      }
      end.x = position.x + vx * seconds
      end.y = position.y + vy * seconds
      if (options.lineClear && !options.lineClear(position, end, radius)) {
        continue
      }
      motion.vx = vx
      motion.vy = vy
      best = safe
      if (safe === horizon) {
        break
      }
    }
  }

  function step(agents: readonly CrowdAgent[], seconds: number) {
    if (!Number.isFinite(seconds) || seconds < 0 || seconds > 0.1) {
      throw new RangeError('Invalid crowd time step')
    }
    if (!seconds) {
      return
    }
    let size = 0
    order.length = 0
    for (const agent of agents) {
      checkAgent(agent)
      order.push(agent)
      size = Math.max(size, 2 * (agent.radius + agent.maxSpeed * horizon))
    }
    order.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
    buckets.clear()
    for (let i = 0; i < order.length; i++) {
      const { position, preferred, maxSpeed, id } = order[i]
      if (i && id === order[i - 1].id) {
        throw new RangeError('Duplicate crowd agent id')
      }
      const speed = Math.hypot(preferred.x, preferred.y)
      const scale = speed > maxSpeed ? maxSpeed / speed : 1
      const motion = motions[i] ??= { wishX: 0, wishY: 0, vx: 0, vy: 0, next: -1 }
      motion.wishX = preferred.x * scale
      motion.wishY = preferred.y * scale
      motion.vx = motion.vy = 0
      // 桶宽覆盖任意两者的预见距离，只查九宫格。远处哈希冲突再按实际距离排除。
      const key = (Math.floor(position.y / size) << 16) | (Math.floor(position.x / size) & 0xFFFF)
      motion.next = buckets.get(key) ?? -1
      buckets.set(key, i)
    }
    for (let i = 0; i < order.length; i++) {
      steer(i, size, seconds)
    }
    for (let i = 0; i < order.length; i++) {
      const { position, velocity } = order[i]
      const { vx, vy } = motions[i]
      position.x += vx * seconds
      position.y += vy * seconds
      velocity.x = vx
      velocity.y = vy
    }
    order.length = 0
  }

  return { step }
}
