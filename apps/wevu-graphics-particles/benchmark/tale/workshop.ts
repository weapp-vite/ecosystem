import type { StoryChoice, StoryCondition, StoryNode, StoryProject } from '@wevu/pixijs/story'
import { createStoryEditor } from '@wevu/pixijs/story'
import { light, skies, sparks, sprites } from './art.ts'

export const itemTitles: Readonly<Record<string, string>> = { shell: '贝壳', lens: '透镜', stamp: '邮戳' }
export function labelItem(id: string) {
  return Object.hasOwn(itemTitles, id) ? itemTitles[id]! : id
}
export function conditions(option: StoryChoice) {
  const tokens = option.when.map(c =>
    c.kind === 'flag'
      ? `${c.id}=${c.value ? '是' : '否'}`
      : c.kind === 'quest'
        ? `${c.id} · ${c.status}`
        : `${labelItem(c.id)} ≥ ${c.count}`,
  )
  if (option.quest) {
    tokens.push(`${option.quest.action === 'claim' ? '结算' : '领取'} ${option.quest.id}`)
  }
  if (option.flag) {
    tokens.push(`写入 ${option.flag.id}=${option.flag.value ? '是' : '否'}`)
  }
  return tokens.join(' · ') || '无前置条件'
}
// 触点和可导入的任务共用同一份事件注册表。一个触点每局只有一张回执。
export const pickups = [
  ...sparks.map((position, i) => ({ ...position, event: 'wick', key: `wick${i}` })),
  { ...light, event: 'post', key: 'post' },
]
function validate(project: StoryProject) {
  const used = new Map<string, number>()
  for (const q of project.quests) {
    for (const g of q.goals) {
      const total = (used.get(g.event) ?? 0) + g.count
      if (total > pickups.filter(p => p.event === g.event).length) {
        throw new Error(`事件 ${g.event} 没有足够的场景触点`)
      }
      used.set(g.event, total)
    }
  }
  for (const node of project.nodes) {
    if (!skies.includes(node.backdrop)) {
      throw new Error('本关未注册该背景')
    }
    if (node.kind === 'cutscene' && node.shot.actors.some(actor => !sprites.includes(actor.id))) {
      throw new Error('本关未注册该角色')
    }
  }
}
/** 左右浏览节点，沿当前边跳转；状态只保存资源 ID，不持有撤销前的对象。 */
export function workshop(raw: unknown) {
  const editor = createStoryEditor(raw, validate)
  let selected = editor.project.start
  let choice = 0
  let task = 0
  let reward = 0
  let goal = 0
  let caption = 0
  function node() {
    return editor.project.nodes.find(n => n.id === selected) ?? editor.project.nodes[0]!
  }
  function select(id: string) {
    selected = id
    choice = caption = 0
  }
  function model() {
    const { nodes, quests } = editor.project
    const { unreachable, deadEnds } = editor.routes
    const warnings = []
    if (deadEnds.length) {
      warnings.push(`无结局路径：${deadEnds.slice(0, 3).join('、')}`)
    }
    if (unreachable.length) {
      warnings.push(`起点不可达：${unreachable.slice(0, 3).join('、')}`)
    }
    const n = node()
    selected = n.id
    const opts = n.kind === 'talk' ? n.choices : []
    choice = Math.max(0, Math.min(choice, opts.length - 1))
    const option = opts[choice]
    const q = quests[task] ?? quests[0]
    if (q) {
      task = quests.indexOf(q)
      reward = Math.max(0, Math.min(q.rewards.length - 1, reward))
    }
    const grant = q?.rewards[reward]
    if (q) {
      goal = Math.min(goal, q.goals.length - 1)
    }
    const current = q?.goals[goal]
    let used = 0
    if (current) {
      for (const entry of quests) {
        if (entry !== q) {
          used += entry.goals.find(g => g.event === current.event)?.count ?? 0
        }
      }
    }
    const scene = n.kind === 'cutscene' ? n.shot : undefined
    caption = Math.max(0, Math.min(caption, (scene?.captions.length ?? 0) - 1))
    const title = n.kind === 'talk' ? n.speaker : n.kind === 'end' ? n.title : '镜头演出'
    const line = n.kind === 'cutscene' ? (n.shot.captions[caption]?.text ?? '') : n.text
    const edge = n.kind === 'cutscene' ? n.next : option?.to
    const page = Math.floor(nodes.indexOf(n) / 5) * 5
    return {
      selected,
      warning: warnings.join(' · '),
      title,
      line,
      kind: n.kind,
      choice,
      backdrop: n.backdrop,
      nodes: nodes
        .slice(page, page + 5)
        .map(v => ({ id: v.id, type: v.kind === 'talk' ? '对话' : v.kind === 'end' ? '结局' : '演出' })),
      links: opts.map(c => ({ id: c.id, label: c.label, to: c.to })),
      link: option?.label ?? '',
      when: option ? conditions(option) : '',
      edge: edge ?? '',
      duration: scene?.duration ?? 0,
      caption,
      subtitles: scene?.captions.length ?? 0,
      quest: q?.title ?? '',
      goal: current ? `${current.event} × ${current.count}` : '',
      total: current?.count ?? 0,
      limit: pickups.filter(p => p.event === current?.event).length - used,
      rewards: q?.rewards.length ?? 0,
      grant: grant ? `${labelItem(grant.item)} × ${grant.count}` : '',
      undo: editor.canUndo,
      redo: editor.canRedo,
      start: n.id === editor.project.start,
    }
  }
  function edit(op: string, delta: number, text: string) {
    const project = editor.project
    const { nodes, quests } = project
    const n = node()
    const q = quests[task]
    function cycle<T>(list: readonly T[], idx: number) {
      return (idx + delta + list.length) % list.length
    }
    const next = (id: string) =>
      nodes[
        cycle(
          nodes,
          nodes.findIndex(v => v.id === id),
        )
      ]!.id
    const option = n.kind === 'talk' ? n.choices[choice] : undefined
    switch (op) {
      case 'node':
        select(next(n.id))
        break
      case 'chooseLink':
        choice = delta
        break
      case 'visit':
        if (n.kind === 'cutscene') {
          select(n.next)
        }
        else if (option) {
          select(option.to)
        }
        break
      case 'start':
        editor.setStart(n.id)
        break
      case 'backdrop':
        editor.putNode({ ...n, backdrop: skies[cycle(skies, skies.indexOf(n.backdrop))]! })
        break
      case 'line': {
        if (n.kind === 'cutscene') {
          const captions = n.shot.captions.slice()
          captions[caption] = { at: captions[caption]?.at ?? 0, text }
          editor.putNode({ ...n, shot: { ...n.shot, captions } })
        }
        else {
          editor.putNode({ ...n, text })
        }
        break
      }
      case 'title':
        if (n.kind === 'talk') {
          editor.putNode({ ...n, speaker: text })
        }
        else if (n.kind === 'end') {
          editor.putNode({ ...n, title: text })
        }
        break
      case 'label':
        if (option) {
          editor.putChoice(n.id, { ...option, label: text })
        }
        break
      case 'destination':
        if (option) {
          editor.putChoice(n.id, { ...option, to: next(option.to) })
        }
        else if (n.kind === 'cutscene') {
          for (let offset = 1; offset <= nodes.length; offset++) {
            const target = nodes[(nodes.findIndex(k => k.id === n.next) + nodes.length + delta * offset) % nodes.length]!
            if (target.kind !== 'cutscene') {
              editor.putNode({ ...n, next: target.id })
              break
            }
          }
        }
        break
      case 'condition':
        if (option) {
          const list: StoryCondition[][] = [
            [],
            [{ kind: 'flag', id: 'whale', value: true }],
            [{ kind: 'flag', id: 'whale', value: false }],
          ]
          if (quests[0]) {
            list.push([{ kind: 'quest', id: quests[0].id, status: 'claimed' }])
          }
          const item = quests[0]?.rewards[0]
          if (item) {
            list.push([{ kind: 'item', id: item.item, count: 1 }])
          }
          const index = list.findIndex(g => JSON.stringify(g) === JSON.stringify(option.when))
          editor.putChoice(n.id, { ...option, when: list[cycle(list, index)]! })
        }
        break
      case 'move':
        if (option) {
          editor.moveChoice(n.id, option.id, choice + delta)
          choice += delta
        }
        break
      case 'remove':
        if (option) {
          editor.removeChoice(n.id, option.id)
        }
        break
      case 'add':
        if (n.kind === 'talk') {
          let number = 1
          while (n.choices.some(c => c.id === `alt${number}`)) {
            number++
          }
          editor.putChoice(n.id, { id: `alt${number}`, label: text || '另一条路', when: [], to: next(n.id) })
          choice = n.choices.length
        }
        break
      case 'insert':
        if (n.kind === 'talk' && option) {
          let i = 1
          while (nodes.some(v => v.id === `line${i}`)) {
            i++
          }
          const id = `line${i}`
          const extra: StoryNode = {
            id,
            kind: 'talk',
            speaker: n.speaker,
            text: text || '海风稍歇，远处传来了回声。',
            backdrop: n.backdrop,
            choices: [{ id: 'follow', label: '继续', to: option.to, when: [] }],
          }
          const choices = n.choices.map(c => (c === option ? { ...c, to: id } : c))
          editor.importScene({ ...project, nodes: [...nodes.map(v => (v === n ? { ...n, choices } : v)), extra] })
          select(id)
        }
        break
      case 'subtitle':
        if (n.kind === 'cutscene' && n.shot.captions.length) {
          caption = cycle(n.shot.captions, caption)
        }
        break
      case 'duration':
        if (n.kind === 'cutscene') {
          editor.putNode({ ...n, shot: { ...n.shot, duration: Math.min(60000, Math.max(100, n.shot.duration + delta * 500)) } })
        }
        break
      case 'task':
        if (q) {
          task = cycle(quests, task)
          reward = goal = 0
        }
        break
      case 'goal':
        if (q) {
          goal = cycle(q.goals, goal)
        }
        break
      case 'count':
        if (q) {
          const goals = q.goals.slice()
          const before = goals[goal]!
          goals[goal] = { ...before, count: before.count + delta }
          editor.putQuest({ ...q, goals })
        }
        break
      case 'reward':
        if (q?.rewards.length) {
          reward = cycle(q.rewards, reward)
        }
        break
      case 'grant':
        if (q?.rewards[reward]) {
          const rewards = q.rewards.slice()
          const before = rewards[reward]!
          rewards[reward] = { ...before, count: before.count + delta }
          editor.putQuest({ ...q, rewards })
        }
        break
      case 'undo':
        editor.undo()
        break
      case 'redo':
        editor.redo()
        break
    }
  }
  return { editor, select, model, edit }
}
