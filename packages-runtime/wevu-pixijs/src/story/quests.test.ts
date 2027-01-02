import { expect, it } from 'vitest'
import { createQuestLog, readQuests, storyId } from './quests'

const gather = { event: 'gather', label: '采集', count: 2 }
const coin = { item: 'coin', count: 3 }
const first = { id: 'first', title: '采集药草', requires: [], goals: [gather], rewards: [coin] }

it('只推进已接取的任务，同一事件分别封顶，所有前置任务领奖后才可接取', () => {
  const log = createQuestLog([
    { ...first, id: 'final', requires: ['first', 'second'], rewards: [] },
    { ...first, id: 'second', goals: [{ ...gather, count: 4 }, { event: 'deliver', label: '交付', count: 1 }] },
    first,
  ])
  expect(log.status('final')).toBe('locked')
  expect(log.accept('final')).toBe(false)
  expect(log.report('gather')).toBe(false)
  expect(log.progress('first', 'gather')).toBe(0)
  expect(log.status('first')).toBe('available')
  expect(log.accept('first')).toBe(true)
  expect(log.accept('second')).toBe(true)
  expect(log.report('unrelated')).toBe(false)
  expect(log.report('gather')).toBe(true)
  expect(log.accept('first')).toBe(false)
  expect(log.progress('first', 'gather')).toBe(1)
  expect(log.report('gather', 2)).toBe(true)
  expect(log.progress('first', 'gather')).toBe(2)
  expect(log.progress('second', 'gather')).toBe(3)
  expect(log.status('first')).toBe('ready')
  expect(log.claim('first')).toBe(true)
  expect(log.report('gather', 9999)).toBe(true)
  expect(log.report('gather')).toBe(false)
  expect(log.status('second')).toBe('active')
  expect(log.claim('second')).toBe(false)
  expect(log.amount('coin')).toBe(3)
  expect(log.report('deliver')).toBe(true)
  expect(log.status('second')).toBe('ready')
  expect(log.status('final')).toBe('locked')
  expect(log.claim('second')).toBe(true)
  expect(log.status('final')).toBe('available')
  expect(log.accept('final')).toBe(true)
  expect(log.progress('final', 'gather')).toBe(0)
  expect(log.report('gather', 2)).toBe(true)
  expect(log.claim('final')).toBe(true)
  expect(log.status('final')).toBe('claimed')
  expect(log.amount('coin')).toBe(6)
})

it('奖励不可重复领取或从外部篡改；旧背包快照不随新奖励变化', () => {
  const reward = { ...coin }
  const log = createQuestLog([
    { ...first, rewards: [reward] },
    { ...first, id: 'more', rewards: [coin, { item: 'gem', count: 1 }] },
  ])
  reward.count = 9999
  log.accept('first')
  log.accept('more')
  log.report('gather', 2)
  expect(log.amount('coin')).toBe(0)
  expect(log.claim('first')).toBe(true)
  const before = log.inventory
  expect(Reflect.set(before[0]!, 'count', 100)).toBe(false)
  expect(Reflect.set(before, 'length', 0)).toBe(false)
  expect(log.claim('first')).toBe(false)
  expect(log.accept('first')).toBe(false)
  expect(log.report('gather')).toBe(false)
  expect(log.progress('first', 'gather')).toBe(2)
  expect(log.claim('more')).toBe(true)
  expect(before).toEqual([coin])
  expect(log.inventory).toEqual([{ item: 'coin', count: 6 }, { item: 'gem', count: 1 }])
  expect(log.amount('coin')).toBe(6)
})

it('去除多余字段和首尾空白，任务定义的每一层均为只读且可以 JSON 往返', () => {
  const quests = readQuests([{
    ...first,
    title: ` ${first.title} `,
    goals: [{ ...gather, label: ' 采集 ', progress: 2 }],
    rewards: [{ ...coin, granted: true }],
    claimed: true,
  }])
  const quest = quests[0]!
  expect(JSON.parse(JSON.stringify(quests))).toEqual([first])
  for (const value of [quests, quest, quest.requires, quest.goals, quest.goals[0], quest.rewards, quest.rewards[0]]) {
    expect(Object.isFrozen(value)).toBe(true)
  }
  const a = createQuestLog(quests)
  a.accept('first')
  a.report('gather')
  expect(createQuestLog(quests).status('first')).toBe('available')
})

it('拒绝重复、缺失和循环依赖，包括非首个分支中的前向环', () => {
  const second = { ...first, id: 'second' }
  expect(() => readQuests([first, first])).toThrow()
  expect(() => readQuests([{ ...first, requires: ['second'] }])).toThrow()
  expect(() => readQuests([{ ...first, requires: ['first'] }])).toThrow()
  expect(() => readQuests([first, { ...second, requires: ['first', 'first'] }])).toThrow()
  expect(() => readQuests([
    first,
    { ...second, requires: ['first', 'third'] },
    { ...first, id: 'third', requires: ['fourth'] },
    { ...first, id: 'fourth', requires: ['second'] },
  ])).toThrow()
})

it('允许空任务集和上限规模，拒绝越界、缺项和重复目标或奖励', () => {
  expect(createQuestLog([]).report('gather')).toBe(false)
  const goals = Array.from({ length: 9 }, (_, i) => ({ ...gather, event: `goal${i}`, count: 9999 }))
  const rewards = Array.from({ length: 9 }, (_, i) => ({ ...coin, item: `item${i}`, count: 9999 }))
  const quests = Array.from({ length: 48 }, (_, i) => ({ ...first, id: `q${i}` }))
  const last = { ...first, goals: goals.slice(0, 8), rewards: rewards.slice(0, 8), requires: quests.slice(1).map(q => q.id) }
  expect(createQuestLog([last, ...quests.slice(1)]).status('first')).toBe('locked')
  expect(() => readQuests([first, ...quests])).toThrow()
  const long = 'a'.repeat(49)
  for (const patch of [
    { title: ' ' },
    { title: long },
    { requires: null },
    { goals: [] },
    { goals },
    { rewards },
    { goals: [null] },
    { goals: [gather, gather] },
    { rewards: [coin, coin] },
    { goals: [{ ...gather, event: 'prototype' }] },
    { rewards: [{ ...coin, item: 'bad.id' }] },
    { goals: [{ ...gather, label: ' ' }] },
    { goals: [{ ...gather, label: long }] },
    { goals: [{ ...gather, count: 0 }] },
    { rewards: [{ ...coin, count: 10000 }] },
    { goals: [{ ...gather, count: 1.5 }] },
    { rewards: [{ ...coin, count: '1' }] },
  ]) {
    expect(() => readQuests([{ ...first, ...patch }])).toThrow()
  }
})

it('非法标识、未知任务或非法上报不会改变进度', () => {
  const log = createQuestLog([first])
  log.accept('first')
  for (const id of ['', '1a', 'a b', 'a'.repeat(41), '__proto__', 'prototype', 'constructor']) {
    expect(() => storyId(id)).toThrow(TypeError)
  }
  expect(storyId(`A-b_0${'x'.repeat(35)}`)).toHaveLength(40)
  expect(() => log.claim('missing')).toThrow(RangeError)
  expect(() => log.report('prototype')).toThrow(TypeError)
  expect(() => log.amount('constructor')).toThrow(TypeError)
  for (const count of [0, -1, 1.5, Number.NaN, Infinity, 10000]) {
    expect(() => log.report('gather', count)).toThrow(RangeError)
  }
  expect(log.progress('first', 'gather')).toBe(0)
  expect(log.progress('first', 'other')).toBe(0)
})
