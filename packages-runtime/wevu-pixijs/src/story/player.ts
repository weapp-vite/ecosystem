import type { StoryChoice, StoryCondition, StoryProject } from './project'
import type { ShotFrame } from './shot'
import { readStoryProject } from './project'
import { createQuestLog, storyId } from './quests'
import { compileStoryShot } from './shot'

// 保留可核验的离散操作而不是任由存档指定背包、标记和领奖记录。
type Command = readonly ['choose', string, string] | readonly ['report', string, number, string] | readonly ['finish', string]
const logLimit = 2048
function fresh(project: StoryProject) {
  return {
    log: createQuestLog(project.quests),
    flags: new Map<string, boolean>(),
    events: new Set<string>(),
    history: [] as Command[],
    current: project.start,
    elapsed: 0,
  }
}
/** 时间单位为毫秒。演出仅负责表现；下一节点、任务和奖励只在逻辑提交时生效。 */
export function createStoryPlayer(input: unknown) {
  const project = readStoryProject(input)
  const nodes = new Map(project.nodes.map(n => [n.id, n]))
  const shots = new Map<string, ReturnType<typeof compileStoryShot>>()
  const canonical = JSON.stringify(project)
  let state = fresh(project)
  function eligible(s: typeof state, c: StoryCondition) {
    switch (c.kind) {
      case 'flag':
        return (s.flags.get(c.id) ?? false) === c.value
      case 'item':
        return s.log.amount(c.id) >= c.count
      case 'quest':
        return s.log.status(c.id) === c.status
    }
  }
  function allowed(s: typeof state, option: StoryChoice) {
    const q = option.quest
    return (!q || s.log.status(q.id) === (q.action === 'claim' ? 'ready' : 'available')) && option.when.every(c => eligible(s, c))
  }
  function apply(s: typeof state, action: Command) {
    const node = nodes.get(s.current)!
    if (node.kind === 'end') {
      return false
    }
    if (s.history.length >= logLimit) {
      throw new RangeError('Story save event limit reached')
    }
    switch (action[0]) {
      case 'choose': {
        if (action.length !== 3 || node.kind !== 'talk' || action[1] !== node.id) {
          return false
        }
        const option = node.choices.find(c => c.id === action[2])
        if (!option || !allowed(s, option)) {
          return false
        }
        const q = option.quest
        if (q && !s.log[q.action](q.id)) {
          return false
        }
        if (option.flag) {
          s.flags.set(option.flag.id, option.flag.value)
        }
        s.current = option.to
        break
      }
      case 'report': {
        if (action.length !== 4) {
          return false
        }
        const [, event, count, receipt] = action
        if (!Number.isSafeInteger(count) || count < 1 || count > 9999) {
          return false
        }
        if (receipt !== '' && s.events.has(storyId(receipt))) {
          return false
        }
        if (!s.log.report(storyId(event), count)) {
          return false
        }
        if (receipt) {
          s.events.add(receipt)
        }
        break
      }
      case 'finish': {
        if (action.length !== 2 || node.kind !== 'cutscene' || action[1] !== node.id) {
          return false
        }
        s.current = node.next
        break
      }
      default:
        return false
    }
    if (action[0] !== 'report') {
      s.elapsed = 0
    }
    s.history.push(action)
    return true
  }
  function skip() {
    return apply(state, ['finish', state.current])
  }
  function advance(milliseconds: number) {
    if (!Number.isFinite(milliseconds) || milliseconds < 0) {
      throw new RangeError('Invalid elapsed story time')
    }
    let rest = milliseconds
    while (rest > 0) {
      const node = nodes.get(state.current)!
      if (node.kind !== 'cutscene') {
        break
      }
      const left = node.shot.duration - state.elapsed
      if (rest < left) {
        state.elapsed += rest
        break
      }
      rest -= left
      skip()
    }
  }
  function sample(out?: ShotFrame) {
    const node = nodes.get(state.current)!
    if (node.kind !== 'cutscene') {
      return
    }
    let shot = shots.get(node.id)
    if (!shot) {
      shot = compileStoryShot(node.shot)
      shots.set(node.id, shot)
    }
    return shot.sample(state.elapsed, out)
  }
  function restore(text: string) {
    if (typeof text !== 'string' || text.length > 1048576) {
      throw new RangeError('Invalid story save size')
    }
    const data = JSON.parse(text)
    if (
      data?.kind !== 'wevu-story-save'
      || data.version !== 1
      || JSON.stringify(data.project) !== canonical
      || !Array.isArray(data.history)
      || data.history.length > logLimit
    ) {
      throw new TypeError('Incompatible story save')
    }
    const next = fresh(project)
    for (const action of data.history) {
      if (!Array.isArray(action) || !apply(next, action as unknown as Command)) {
        throw new TypeError('Invalid story history')
      }
    }
    const node = nodes.get(next.current)!
    const t = data.elapsed
    if (!Number.isFinite(t) || t < 0 || (node.kind === 'cutscene' ? t >= node.shot.duration : t !== 0)) {
      throw new RangeError('Invalid story playhead')
    }
    next.elapsed = t
    state = next
  }
  return {
    project,
    get node() {
      return nodes.get(state.current)!
    },
    get elapsed() {
      return state.elapsed
    },
    get inventory() {
      return state.log.inventory
    },
    status: (id: string) => state.log.status(id),
    progress: (id: string, event: string) => state.log.progress(id, event),
    amount: (item: string) => state.log.amount(item),
    flag: (id: string) => state.flags.get(id) ?? false,
    received: (receipt: string) => state.events.has(receipt),
    available(id: string) {
      const node = nodes.get(state.current)!
      return node.kind === 'talk' && node.choices.some(c => c.id === id && allowed(state, c))
    },
    /** 显式传入当前节点 id，防止上一段对话的迟到点击误选下一段。 */
    choose: (node: string, id: string) => apply(state, ['choose', node, id]),
    /** 仅实际推进目标时才消耗一次性事件标识。 */
    report: (event: string, count = 1, receipt = '') => apply(state, ['report', event, count, receipt]),
    advance,
    skip,
    sample,
    seek(ms: number) {
      const node = nodes.get(state.current)!
      if (!Number.isFinite(ms) || node.kind !== 'cutscene' || ms < 0 || ms >= node.shot.duration) {
        throw new RangeError('Invalid cutscene time')
      }
      state.elapsed = ms
    },
    save: () => JSON.stringify({ kind: 'wevu-story-save', version: 1, project, history: state.history, elapsed: state.elapsed }),
    restore,
    reset() {
      state = fresh(project)
    },
  }
}
