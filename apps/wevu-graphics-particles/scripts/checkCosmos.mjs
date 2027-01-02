import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createLab } from '../benchmark/cosmos/lab.ts'

test('旋转凸包对撞改变自旋与速度，重置后重演一致', () => {
  const lab = createLab(0)
  lab.steps(90)
  assert.ok(lab.report().hits > 0)
  assert.ok(lab.report().peak > 0)
  assert.notEqual(lab.focus.angularVelocity[1], 1.1)
  const state = lab.report()
  lab.restart()
  lab.steps(90)
  assert.deepEqual(lab.report(), state)
  lab.dispose()
})
test('改变网格形状后位置更新，旋转折面参与接触，重置恢复原几何', () => {
  const lab = createLab(1)
  const ref = lab.platform.vertices[0]
  const original = [...ref]
  lab.pulse()
  assert.ok(ref[1] > original[1])
  lab.steps(100)
  assert.ok(lab.report().meshHits > 0)
  assert.ok(lab.report().triangle >= 0)
  assert.notEqual(lab.focus.velocity[2], 0)
  lab.restart()
  assert.deepEqual(ref, original)
  lab.dispose()
})
test('碰撞或手动破碎均生成八个可继续运动的实体，三秒后回收', () => {
  const lab = createLab(2)
  lab.steps(100)
  assert.equal(lab.report().created, 8)
  assert.equal(lab.report().fragments, 8)
  assert.ok(lab.report().peak >= 2.5)
  lab.steps(360)
  assert.equal(lab.report().fragments, 0)
  lab.restart()
  lab.pulse()
  assert.equal(lab.report().fragments, 8)
  lab.steps(15)
  assert.ok([...lab.world.bodies()].some(s => s.kind === 'fragment' && Math.abs(s.velocity[2]) > 0.5))
  lab.dispose()
})
test('三维软体面内接触反推刚体，约束仍保持体积', () => {
  const lab = createLab(3)
  const v = lab.gel.restVolume
  lab.steps(110)
  assert.ok(lab.report().cells > 0)
  assert.ok(lab.report().softHits > 0)
  assert.ok(lab.report().vz > 0.1)
  assert.ok(Math.abs(lab.report().volume / v - 1) < 0.1)
  lab.restart()
  assert.equal(lab.report().vz, 0)
  assert.equal(lab.report().volume, v)
  lab.dispose()
})
