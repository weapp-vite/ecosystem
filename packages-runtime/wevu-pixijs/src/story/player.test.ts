import { expect, it } from 'vitest'
import { createStoryEditor } from './editor'
import { createStoryPlayer } from './player'
import { readStoryProject } from './project'

const key = { at: 0, x: 0, y: 0, scale: 1, alpha: 1 }
const shot = {
  duration: 1000,
  camera: [key, { ...key, at: 1, x: 1 }],
  actors: [],
  captions: [
    { at: 0, text: 'day' },
    { at: 0.5, text: 'night' },
  ],
}
const start = { id: 'start', label: 'go', when: [], to: 'room', quest: { id: 'find', action: 'accept' } }
const raw = {
  kind: 'wevu-story',
  version: 1,
  id: 'post',
  title: 'Letter',
  start: 'dock',
  quests: [
    {
      id: 'find',
      title: 'Find',
      requires: [],
      goals: [{ event: 'gem', count: 2, label: 'Gem' }],
      rewards: [{ item: 'seal', count: 2 }],
    },
  ],
  nodes: [
    { kind: 'talk', id: 'dock', backdrop: 'night', text: 'Hello', speaker: 'A', choices: [start] },
    {
      kind: 'talk',
      id: 'room',
      backdrop: 'night',
      text: 'Main',
      speaker: 'B',
      choices: [
        {
          id: 'claim',
          label: 'claim',
          to: 'room',
          when: [],
          flag: { id: 'open', value: true },
          quest: { id: 'find', action: 'claim' },
        },
        {
          id: 'end',
          label: 'end',
          to: 'pan',
          when: [
            { kind: 'flag', id: 'open', value: true },
            { kind: 'item', id: 'seal', count: 2 },
            { kind: 'quest', id: 'find', status: 'claimed' },
          ],
        },
      ],
    },
    { kind: 'cutscene', id: 'pan', backdrop: 'day', shot, next: 'fade' },
    { kind: 'cutscene', id: 'fade', backdrop: 'day', shot, next: 'out' },
    { kind: 'end', id: 'out', title: 'end', text: 'home', backdrop: 'night' },
  ],
}
function earned() {
  const p = createStoryPlayer(raw)
  expect(p.report('gem', 1, 'left')).toBe(false)
  p.choose('dock', 'start')
  expect(p.choose('dock', 'start')).toBe(false)
  expect(p.available('end')).toBe(false)
  expect(p.choose('room', 'claim')).toBe(false)
  expect(p.flag('open')).toBe(false)
  expect(p.report('gem', 1, 'left')).toBe(true)
  expect(p.report('gem', 1, 'left')).toBe(false)
  expect(p.progress('find', 'gem')).toBe(1)
  p.report('gem', 1, 'right')
  expect(p.choose('room', 'claim')).toBe(true)
  return p
}
it('重复交付和存档恢复后不重复奖励，过期选项不生效', () => {
  const p = earned()
  expect(p.available('end')).toBe(true)
  const save = p.save()
  p.reset()
  expect(p.amount('seal')).toBe(0)
  p.restore(save)
  expect(p.report('gem', 1, 'left')).toBe(false)
  expect(p.choose('room', 'claim')).toBe(false)
  expect(p.choose('dock', 'end')).toBe(false)
  expect(p.amount('seal')).toBe(2)
  expect(p.flag('open')).toBe(true)
})
it('跳过、顺播与跨镜头大步长到达相同结局，恢复字幕与镜头位置', () => {
  const p = earned()
  p.choose('room', 'end')
  p.advance(1650)
  expect(p.node.id).toBe('fade')
  expect(p.sample()?.camera.x).toBeCloseTo(0.65)
  const save = p.save()
  p.advance(1050)
  const end = p.save()
  p.restore(save)
  expect(p.sample()?.caption).toBe('night')
  p.seek(0)
  expect(p.sample()?.caption).toBe('day')
  expect(p.skip()).toBe(true)
  expect(p.skip()).toBe(false)
  expect(p.node.id).toBe('out')
  expect(p.save()).toEqual(end)
})
it('无效历史与跨版本读档不覆盖当前状态', () => {
  const p = earned()
  const saved = p.save()
  const bad = JSON.parse(saved)
  bad.history.push(['choose', 'room', 'claim'])
  expect(() => p.restore(JSON.stringify(bad))).toThrow()
  expect(() => p.restore(JSON.stringify({ ...JSON.parse(saved), elapsed: 50 }))).toThrow()
  expect(() => p.restore(createStoryPlayer({ ...raw, title: 'other' }).save())).toThrow()
  expect(p.save()).toBe(saved)
})
it('拒绝自动演出循环、未知条件、悬空引用，保留对话回环', () => {
  expect(() => readStoryProject({ ...raw, nodes: raw.nodes.map(n => (n.id === 'fade' ? { ...n, next: 'pan' } : n)) })).toThrow()
  for (const change of [
    { when: [{ kind: 'code', source: 'unsafe' }] },
    { to: 'missing' },
    { quest: { id: 'bad', action: 'accept' } },
  ]) {
    expect(() =>
      readStoryProject({ ...raw, nodes: [{ ...raw.nodes[0], choices: [{ ...start, ...change }] }, ...raw.nodes.slice(1)] }),
    ).toThrow()
  }
})
it('编辑失败不丢重做，试玩快照与修改分离', () => {
  const e = createStoryEditor(raw)
  const p = createStoryPlayer(e.project)
  e.putChoice('dock', { id: 'note', label: 'Note', to: 'room', when: [] })
  e.moveChoice('dock', 'note', 0)
  const saved = e.exportScene()
  e.undo()
  expect(() => e.removeNode('room')).toThrow()
  e.redo()
  expect(e.exportScene()).toBe(saved)
  expect(p.available('note')).toBe(false)
  expect(createStoryPlayer(saved).available('note')).toBe(true)
})

it('editor identifies unreachable nodes and closed loops, including after undo and redo', () => {
  const e = createStoryEditor(raw)
  expect(e.routes.deadEnds).toEqual([])
  const intro = e.project.nodes[0]!
  if (intro.kind !== 'talk') {
    throw new Error('Expected opening dialogue')
  }
  e.putChoice('dock', { ...intro.choices[0]!, to: 'dock' })
  expect(e.routes.deadEnds).toEqual(['dock'])
  expect(e.routes.unreachable).toEqual(['room', 'pan', 'fade', 'out'])
  e.undo()
  expect(e.routes.unreachable).toEqual([])
  e.redo()
  expect(e.routes.deadEnds).toEqual(['dock'])
})
