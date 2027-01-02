import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createChamber, modes } from '../benchmark/prism/lab.ts'

function steps(lab, n) {
  for (let i = 0; i < n; i++) {
    lab.single()
  }
}

test('多边形碰撞会产生真实冲量，重置后相同步骤得到同一姿态', () => {
  const lab = createChamber('polygon')
  steps(lab, 90)
  assert.ok(lab.report().contacts > 0)
  assert.ok(lab.report().peak > 0)
  const result = lab.subject.vertices.map(p => [...p])
  lab.reset()
  steps(lab, 90)
  assert.deepEqual(lab.subject.vertices, result)
  lab.pulse(lab.subject.x + 3, lab.subject.y)
  assert.equal(lab.subject.vy, -245)
  lab.dispose()
})
test('软体压缩改变形状；帆面离开原平面但保持铆钉固定', () => {
  const lab = createChamber('soft')
  const original = lab.soft.restVolume
  lab.pulse(149, 46)
  lab.single()
  assert.notEqual(lab.soft.volume, original)
  assert.ok(Number.parseFloat(lab.report().detail) > 0)
  steps(lab, 120)
  assert.ok(Math.abs(lab.soft.volume / original - 1) < 0.25)
  lab.reset()
  assert.equal(lab.soft.volume, original)
  lab.dispose()
  const cloth = createChamber('cloth')
  cloth.pulse(95, 130)
  steps(cloth, 12)
  assert.ok(cloth.report().value > 1)
  for (const i of [0, 5, 10]) {
    assert.deepEqual(cloth.cloth.positions[i], [55 + i * 25, 34, 0])
  }
  cloth.reset()
  assert.equal(cloth.report().value, 0)
  cloth.dispose()
})
test('水槽压力、波浪和浮块响应来自粒子回推', () => {
  const lab = createChamber('water')
  const x = lab.subject.x
  lab.pulse(78, 112)
  steps(lab, 90)
  assert.ok(lab.report().particleContacts > 0)
  assert.ok(Math.abs(lab.subject.x - x) > 0.2)
  assert.ok(Math.abs(Number.parseFloat(lab.report().detail) - (lab.subject.x - x)) < 0.006)
  assert.ok(lab.report().value > 1)
  for (const [x, y, z] of lab.water.positions) {
    assert.ok(x >= 10 && x <= 350 && y >= 10 && y <= 208)
    assert.equal(z, 0)
  }
  lab.dispose()
})
test('落地冲击和主动击碎均只产生八片，模拟四秒后回收，重置可再用', () => {
  const lab = createChamber('glass')
  steps(lab, 90)
  assert.equal(lab.report().broken, 8)
  assert.ok(lab.report().impact >= 95)
  assert.equal(lab.report().value, 8)
  assert.equal(lab.report().bodies, 8)
  const shards = [...lab.world.polygons()].filter(lab.world.isFragment)
  assert.ok(Math.abs(shards.reduce((sum, item) => sum + item.mass, 0) - 4) < 1e-9)
  steps(lab, 480)
  assert.equal(lab.report().value, 0)
  assert.equal(lab.report().bodies, 0)
  lab.reset()
  assert.equal(lab.report().bodies, 1)
  lab.pulse(2, 2)
  lab.pulse(240, 90)
  assert.equal(lab.report().broken, 8)
  assert.equal(lab.report().impact, 0)
  lab.dispose()
})
test('全部实验可清理并重新进入，固定步与运行时钟不会跨场景串用', () => {
  for (const mode of modes) {
    const lab = createChamber(mode)
    lab.advance(1 / 60)
    assert.equal(lab.report().tick, 2)
    lab.dispose()
    assert.equal(lab.world.size, 0)
    assert.equal(lab.world.groupCount, 0)
    assert.throws(() => lab.single(), /disposed/)
  }
})
