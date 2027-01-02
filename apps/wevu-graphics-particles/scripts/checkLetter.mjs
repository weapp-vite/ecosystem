import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createStoryEditor, createStoryPlayer } from '@wevu/pixijs/story'
import { workshop } from '../benchmark/tale/workshop.ts'

const letter = readFileSync(new URL('../benchmark/tale/letter.json', import.meta.url), 'utf8')
for (const whale of [true, false]) {
  test(`雾海来信：${whale ? '云鲸' : '归港'}，任务链、存档、结局与结算`, () => {
    const p = createStoryPlayer(letter)
    assert.equal(p.status('deliver'), 'locked')
    assert.ok(p.choose('dock', 'ask'))
    assert.ok(p.choose('note', 'back'))
    assert.ok(p.choose('dock', 'accept'))
    assert.ok(p.report('wick', 1, 'wick0'))
    const half = p.save()
    assert.equal(p.report('wick', 1, 'wick0'), false)
    assert.equal(p.available('ignite'), false)
    p.reset()
    p.restore(half)
    assert.equal(p.received('wick0'), true)
    assert.ok(p.report('wick', 1, 'wick1'))
    assert.ok(p.choose('shore', 'ignite'))
    assert.equal(p.amount('lens'), 1)
    assert.equal(p.status('deliver'), 'available')
    assert.ok(p.choose('tower', 'carry'))
    assert.ok(p.choose('route', whale ? 'whale' : 'ship'))
    assert.ok(p.report('post', 1, 'post'))
    assert.equal(p.choose('summit', whale ? 'harbor' : 'cloud'), false)
    assert.ok(p.choose('summit', whale ? 'cloud' : 'harbor'))
    assert.equal(p.amount('shell'), 8)
    assert.equal(p.amount('stamp'), 1)
    p.advance(2500)
    const point = p.sample()
    const save = p.save()
    assert.ok(point.actors.some(a => a.id === (whale ? 'whale' : 'boat')))
    p.advance(2500)
    const ending = p.node.id
    assert.equal(ending, whale ? 'song' : 'port')
    p.restore(save)
    assert.deepEqual(p.sample(), point)
    p.skip()
    assert.equal(p.node.id, ending)
    assert.equal(p.amount('shell'), 8)
  })
}
test('奖励定义修改后拒绝不兼容存档', () => {
  const e = createStoryEditor(letter)
  const q = e.project.quests[0]
  e.putQuest({ ...q, rewards: [{ item: 'lens', count: 2 }] })
  const p = createStoryPlayer(e.exportScene())
  assert.throws(() => p.restore(createStoryPlayer(letter).save()))
})

test('场景拒绝不存在的触点和超额目标；非法导入不破坏当前草稿', () => {
  const desk = workshop(JSON.parse(letter))
  desk.model()
  const original = desk.editor.exportScene()
  for (const patch of [{ event: 'unregistered' }, { count: 3 }]) {
    const broken = JSON.parse(original)
    Object.assign(broken.quests[0].goals[0], patch)
    assert.throws(() => desk.editor.importScene(broken), /场景触点/)
    assert.equal(desk.editor.exportScene(), original)
    assert.equal(desk.editor.canUndo, false)
  }
  desk.edit('count', -1, '')
  const p = createStoryPlayer(desk.editor.exportScene())
  p.choose('dock', 'accept')
  p.report('wick', 1, 'wick0')
  assert.equal(p.status('light'), 'ready')
  assert.equal(p.available('ignite'), true)
})
