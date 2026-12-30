import { createRotatingWorld3D } from '@wevu/pixijs/physics'

// 每个单位格一个动态体。固定横截面，沿 Z 增加层数，不随档位缩小物体。
export function denseScene(count, create = createRotatingWorld3D) {
  const world = create({ iterations: 4, step: 1 / 60 })
  let seed = 713
  function random() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 2147483648 - 1
  }
  const bounds = [10, 10, count / 100]
  const material = { friction: 0.04, restitution: 0.94 }
  for (let k = 0; k < 3; k++) {
    for (const side of [-1, 1]) {
      const position = bounds.map(n => n / 2)
      const halfSize = position.slice()
      halfSize[k] = 0.5
      position[k] += side * (bounds[k] + 1) / 2
      world.add({ ...material, mass: 0, position, halfSize })
    }
  }
  const bodies = []
  for (let i = 0; i < count; i++) {
    const shape = i % 2 ? { halfSize: [0.41, 0.34, 0.38] } : { radius: 0.43 }
    bodies.push(world.add({
      ...material,
      ...shape,
      position: [i % 10 + 0.5, Math.floor(i / 10) % 10 + 0.5, Math.floor(i / 100) + 0.5],
      velocity: [random() * 4, random() * 4, random() * 4],
      rotation: [random(), random(), random()],
      angularVelocity: [random() * 3, random() * 3, random() * 3],
    }))
  }
  return { world, bodies, bounds }
}

export function benchDense3D(count, now, create) {
  const { world, bodies, bounds } = denseScene(count, create)
  const samples = []
  let contacts = 0
  let candidates = 0
  let total = 0
  let digest = 0
  for (let i = -8; i < 24; i++) {
    const start = now()
    world.advance(1 / 60)
    const elapsed = now() - start
    if (world.stats.steps !== 1) {
      throw new Error('Expected one full step')
    }
    if (i >= 0) {
      total += elapsed
      samples.push(elapsed)
      candidates += world.stats.candidatePairs
      contacts += world.stats.contacts
      digest = (Math.imul(digest, 31) + world.stats.contacts) | 0
    }
  }
  let checksum = 0
  for (let i = 0; i < count; i++) {
    const b = bodies[i]
    for (let k = 0; k < 3; k++) {
      const x = b.position[k]
      if (x < 0 || x > bounds[k] || b.sleeping) {
        throw new Error(`Inactive or escaped body ${i}`)
      }
      checksum += (i + 1) * (x + b.velocity[k] + b.rotation[k] + b.angularVelocity[k])
    }
  }
  if (!Number.isFinite(checksum) || contacts < count || !(total > 0)) {
    throw new Error('Invalid dense collision sample')
  }
  samples.sort((a, b) => a - b)
  return { count, mean: total / samples.length, p95: samples[22], contacts, candidates, digest, checksum }
}
