import { createJointWorld3D, createRotatingWorld3D } from '@wevu/pixijs/physics'

const step = 1 / 60
const halfSize = [0.45, 0.45, 0.45]

function scene(kind, count) {
  const joint = kind === 'joint'
  const stack = kind === 'stack'
  const world = (joint ? createJointWorld3D : createRotatingWorld3D)({ step, gravity: [0, kind === 'spin' ? 0 : -9.8, 0], iterations: stack ? 16 : joint ? 8 : 4 })
  const bodies = []
  if (stack) {
    world.add({ position: [0, -0.5, 0], halfSize: [40, 0.5, 40], mass: 0 })
  }
  for (let i = 0; i < count; i++) {
    const column = stack ? Math.floor(i / 4) : i
    const x = column % 8 * 4
    const z = Math.floor(column / 8) * 4
    if (joint) {
      const pin = world.add({ position: [x, 0, z], radius: 0.1, mass: 0 })
      const b = world.add({ position: [x + 0.6, -0.8, z], halfSize })
      world.addJoint(pin, b, { type: 'distance', length: 1 })
      bodies.push(b)
    }
    else if (stack) {
      bodies.push(world.add({ position: [x, 0.45 + i % 4 * 0.9, z], halfSize }))
    }
    else {
      bodies.push(world.add({ position: [x, 0, z], halfSize, angularVelocity: [1, 2, 0.2 + i / count] }))
    }
  }
  function check() {
    let drift = 0
    let checksum = 0
    for (let i = 0; i < count; i++) {
      const b = bodies[i]
      const [x, y, z] = b.position
      checksum += (i + 1) * (x + y + z + b.rotation[0] + b.rotation[1] + b.rotation[2] + Math.hypot(...b.velocity, ...b.angularVelocity))
      if (joint) {
        drift = Math.max(drift, Math.abs(Math.hypot(x - i % 8 * 4, y, z - Math.floor(i / 8) * 4) - 1))
      }
      if (stack) {
        drift = Math.max(drift, Math.abs(y - 0.45 - i % 4 * 0.9), Math.abs(x - Math.floor(i / 4) % 8 * 4), Math.abs(z - Math.floor(i / 32) * 4))
      }
    }
    if (!Number.isFinite(checksum) || drift > (joint ? 1e-6 : 0.01)) {
      throw new Error(`${kind} ${count}: invalid motion, drift=${drift}`)
    }
    return { drift, checksum }
  }
  return { world, check }
}

// 使用同一组固定步长脚本比较宿主；一批多步，降低毫秒时钟量化误差。不含建场、渲染和验证。
export function benchPhysics3D(now) {
  const rows = []
  for (const [kind, count] of [['spin', 128], ['spin', 512], ['stack', 32], ['joint', 32]]) {
    const { world, check } = scene(kind, count)
    const samples = []
    let elapsed = 0
    let steps = 0
    let candidates = 0
    let contacts = 0
    for (let batch = -4; batch < 20; batch++) {
      const start = now()
      for (let i = 0; i < 8; i++) {
        world.advance(step)
        if (batch >= 0) {
          steps += world.stats.steps
          candidates += world.stats.candidatePairs
          contacts += world.stats.contacts
        }
      }
      if (batch >= 0) {
        const duration = now() - start
        samples.push(duration / 8)
        elapsed += duration
      }
    }
    if (steps !== 160 || !(elapsed > 0) || (kind === 'stack' && contacts < steps * count / 2)) {
      throw new Error(`${kind}: incomplete run (${steps} steps, ${elapsed} ms, ${contacts} contacts)`)
    }
    samples.sort((a, b) => a - b)
    rows.push({ kind, count, steps, mean: elapsed / steps, p95: samples[18], candidates, contacts, ...check() })
  }
  return rows
}
