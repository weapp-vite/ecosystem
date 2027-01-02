import type { Battle, CombatDenial, CombatEvent, CombatProject, CombatUnit } from '@wevu/pixijs/combat'
import { combatStepMs, createBattle, createCombatEditor } from '@wevu/pixijs/combat'

const errors: Record<CombatDenial, string> = {
  finished: '战斗已结束',
  unknown: '技能不可用',
  defeated: '已倒下',
  stunned: '眩晕',
  casting: '施法中',
  recovery: '后摇',
  cooldown: '冷却',
  combo: '等待前招',
  energy: '能量不足',
  target: '无效目标',
}
export const seconds = (ticks: number) => `${((ticks * combatStepMs) / 1000).toFixed(2)}s`
export const parameters = ['倍率', '固定值', '耗能', '冷却', '前摇', '后摇', '连招窗口', '命中时刻', '状态时长', '层数上限']
const options = ['power', 'flat', 'cost', 'cooldown', 'windup', 'recovery', 'window', 'at', 'duration', 'maxStacks'] as const
function validate(p: CombatProject) {
  const hero = p.fighters.find(f => f.id === 'hero')
  const boss = p.fighters.find(f => f.id === 'boss')
  if (
    p.fighters.length !== 2
    || !hero
    || !boss
    || hero.team === boss.team
    || !boss.skills.includes('slam')
    || !boss.skills.includes('claw')
  ) {
    throw new Error('本关需要 hero 和 boss，以及守卫的 slam、claw 技能')
  }
  const roots = (ids: readonly string[], budget: number) =>
    p.skills.some(
      s =>
        ids.includes(s.id)
        && !s.combo
        && s.target === 'enemy'
        && s.cost <= budget
        && s.hits.some(h => h.effects.some(e => e.kind === 'damage' && (e.power > 0 || e.flat > 0))),
    )
  if (!roots(hero.skills, hero.stats.regen > 0 ? hero.stats.maxMp : 0) || !roots(['slam', 'claw'], boss.stats.regen > 0 ? boss.stats.maxMp : 0)) {
    throw new Error('双方至少保留一个能量可持续的基础攻击')
  }
}
export function describe(p: CombatProject, e: CombatEvent) {
  const actor = p.fighters.find(f => f.id === e.source)?.name ?? '战场'
  const victim = p.fighters.find(f => f.id === e.target)?.name ?? ''
  const name
    = p.skills.find(s => s.id === e.cause)?.name
      ?? p.auras.find(a => a.id === e.cause)?.name
      ?? p.gear.find(g => g.id === e.cause)?.name
      ?? e.cause
  switch (e.kind) {
    case 'cast':
      return `${actor} · ${name}  起手`
    case 'damage':
      return `${name} → ${victim}  −${e.amount}${e.critical ? ' 暴击' : ''}${e.absorbed ? ` · 盾挡 ${e.absorbed}` : ''}`
    case 'heal':
      return `${name} · ${victim}  ＋${e.amount}`
    case 'interrupt':
      return `${victim} · ${name} 被打断`
    case 'aura':
      return `${victim} · 获得${name}`
    case 'expire':
      return `${victim} · ${name} 消退`
    case 'equip':
      return `${actor} · 装备${name}`
    case 'unequip':
      return `${actor} · 已卸下装备`
    case 'defeat':
      return `${victim} 倒下`
    case 'finish':
      return '战斗结束'
  }
}
function bar(n: number, max: number) {
  return `${max ? Math.round((n / max) * 100) : 0}%`
}
function statName(key: string) {
  switch (key) {
    case 'attack':
      return '攻击'
    case 'defense':
      return '防御'
    case 'maxHp':
      return '生命'
    case 'maxMp':
      return '能量'
    case 'regen':
      return '回能'
    case 'crit':
      return '暴击'
    case 'critPower':
      return '暴伤'
    default:
      return key
  }
}

function readout(b: Battle, u: CombatUnit) {
  const s = b.project.skills.find(s => s.id === u.casting)
  return {
    name: u.name,
    hp: `${u.hp} / ${u.stats.maxHp}`,
    life: bar(u.hp, u.stats.maxHp),
    mp: `${u.mp} / ${u.stats.maxMp}`,
    energy: bar(u.mp, u.stats.maxMp),
    shield: u.shield,
    stats: `攻 ${u.stats.attack} · 防 ${u.stats.defense} · 暴击 ${u.stats.crit}% · 回能 ${u.stats.regen}/s`,
    action:
      u.hp === 0
        ? '倒下'
        : u.stunned
          ? '眩晕'
          : s
            ? `${s.name} · ${seconds(u.remaining)}`
            : u.recovery
              ? `后摇 ${seconds(u.recovery)}`
              : '就绪',
    effects: u.auras.map(a => `${a.name}${a.stacks > 1 ? `×${a.stacks}` : ''} ${seconds(a.remaining)}`).join(' · '),
  }
}
/** 敌方读条和战斗事件使用相同的逻辑步。训练仅关闭敌人自动施法，仍有完整结算。 */
export function createTrial(raw: unknown) {
  const editor = createCombatEditor(raw, validate)
  let battle = createBattle(editor.project)
  let practice = false
  let elapsed = 0
  let lastEnemy = ''
  let focus = 0
  let hitIndex = 0
  let parameter = 0
  let effectIndex = 0
  let effects = 0
  let lastLog: ReturnType<typeof logLines> = []
  function reset(training = practice) {
    practice = training
    battle = createBattle(editor.project)
    elapsed = effects = 0
    lastEnemy = ''
    lastLog = []
  }
  function tick() {
    if (battle.winner !== undefined) {
      return
    }
    if (!practice) {
      for (const id of lastEnemy === 'slam' ? ['claw', 'slam'] : ['slam', 'claw']) {
        if (battle.cast('boss', id, 'hero')) {
          lastEnemy = id
          break
        }
      }
    }
    battle.step()
  }
  function advance(ms: number) {
    elapsed += ms
    while (elapsed >= combatStepMs) {
      elapsed -= combatStepMs
      tick()
    }
  }
  function ability(i: number) {
    const hero = battle.project.fighters.find(f => f.id === 'hero')!
    return battle.project.skills.find(s => s.id === hero.skills[i])!
  }
  function logLines() {
    return battle.events
      .slice(-6)
      .reverse()
      .map(e => ({ id: e.serial, text: `${(e.tick / 20).toFixed(2)}  ${describe(battle.project, e)}` }))
  }
  function snapshot() {
    const hero = battle.unit('hero')
    const boss = battle.unit('boss')
    const ended = battle.winner !== undefined
    const skills = battle.project.fighters
      .find(f => f.id === 'hero')!
      .skills
      .map((id, i) => {
        const s = ability(i)
        const why = battle.check('hero', id, s.target === 'ally' ? 'hero' : 'boss')
        const left = battle.comboRemaining('hero', id)
        const prior = battle.project.skills.find(k => k.id === s.combo?.from)
        const sub
          = why === 'cooldown'
            ? seconds(battle.cooldown('hero', id))
            : why === 'combo'
              ? `接 ${prior?.name}`
              : why
                ? errors[why]
                : left
                  ? `连招 ${seconds(left)}`
                  : `消耗 ${s.cost}`
        return { id, name: s.name, sub, active: !!left && !why, available: !why }
      })
    if (effects !== battle.serial) {
      effects = battle.serial
      lastLog = logLines()
    }
    const equipment = battle.project.gear.map(g => ({
      id: g.id,
      name: g.name,
      equipped: hero.equipment.some(item => item.id === g.id),
      bonus: Object.entries(g.stats)
        .map(([k, n]) => `${statName(k)}${Number(n) >= 0 ? '+' : ''}${n}`)
        .join(' / '),
    }))
    return {
      hero: readout(battle, hero),
      boss: readout(battle, boss),
      skills,
      gear: equipment,
      history: lastLog,
      ended,
      practice,
      clock: seconds(battle.tick),
      result: !ended ? '' : battle.winner === '' ? '平局' : battle.winner === hero.team ? '试炼成功' : '试炼失败',
      dirty: battle.project !== editor.project,
    }
  }
  function cast(i: number) {
    const s = ability(i)
    const target = s.target === 'ally' ? 'hero' : 'boss'
    const why = battle.check('hero', s.id, target)
    if (why) {
      return errors[why]
    }
    battle.cast('hero', s.id, target)
    return ''
  }
  function equip(i: number) {
    const item = battle.project.gear[i]!
    const worn = battle.unit('hero').equipment.some(g => g.id === item.id)
    return worn ? battle.unequip('hero', item.slot) : battle.equip('hero', item.id)
  }
  function draft() {
    const project = editor.project
    focus = Math.min(focus, project.skills.length - 1)
    const s = project.skills[focus]!
    hitIndex = Math.min(hitIndex, s.hits.length - 1)
    const hit = s.hits[hitIndex]!
    effectIndex = Math.min(effectIndex, hit.effects.length - 1)
    const effect = hit.effects[effectIndex]!
    const damage = effect.kind === 'damage' || effect.kind === 'heal' ? effect : undefined
    const aura = effect.kind === 'aura' ? project.auras.find(a => a.id === effect.id) : undefined
    const values = [
      damage?.power,
      damage?.flat,
      s.cost,
      s.cooldown,
      s.windup,
      s.recovery,
      s.combo?.window,
      hit.at,
      aura?.duration,
      aura?.maxStacks,
    ]
    if (values[parameter] === undefined) {
      parameter = values[0] === undefined ? 2 : 0
    }
    return { s, hit, damage, aura, values }
  }
  function inspect() {
    const { s, hit, values } = draft()
    const last = s.hits[s.hits.length - 1]!.at
    const length = Math.max(10, last + s.recovery)
    const timed = [3, 4, 5, 6, 7, 8].includes(parameter)
    return {
      name: s.name,
      focus,
      hitIndex,
      parameter,
      label: parameters[parameter],
      value: `${values[parameter]}${timed ? ` 帧 · ${seconds(values[parameter]!)}` : parameter === 0 ? '%' : ''}`,
      skills: editor.project.skills.map(s => ({ name: s.name, id: s.id })),
      selectable: values.map(v => v !== undefined),
      hits: s.hits.map((h, i) => ({ key: `h${i}`, at: h.at, position: `left: ${(h.at / length) * 100}%` })),
      end: `${seconds(length)}`,
      effectIndex,
      effects: hit.effects.map((e, i) => {
        const tag = `ef${i}`
        if (e.kind === 'aura') {
          const definition = editor.project.auras.find(a => a.id === e.id)!
          return { tag, label: `${definition.name} ${seconds(definition.duration)}` }
        }
        if (e.kind === 'interrupt') {
          return { tag, label: '打断' }
        }
        return { tag, label: `${e.kind === 'damage' ? '伤害' : '治疗'} ${e.power}% + ${e.flat}` }
      }),
      undo: editor.canUndo,
      redo: editor.canRedo,
    }
  }
  function edit(cmd: string, i: number) {
    if (cmd === 'select') {
      focus = i
      hitIndex = parameter = effectIndex = 0
      return
    }
    if (cmd === 'segment') {
      hitIndex = i
      effectIndex = 0
      return
    }
    if (cmd === 'effect') {
      effectIndex = i
      return
    }
    if (cmd === 'property') {
      parameter = i
      return
    }
    if (cmd === 'undo') {
      editor.undo()
      return
    }
    if (cmd === 'redo') {
      editor.redo()
      return
    }
    const { s, hit, damage, aura, values } = draft()
    if (cmd === 'add') {
      const end = s.hits[s.hits.length - 1]!
      editor.hit(s.id, s.hits.length, end.at + 4, hit.effects)
      hitIndex = s.hits.length
      return
    }
    if (cmd === 'remove') {
      editor.removeHit(s.id, hitIndex)
      return
    }
    const key = options[parameter]!
    const value = values[parameter]! + i * (parameter === 0 ? 10 : 1)
    if (key === 'power' || key === 'flat') {
      editor.hit(
        s.id,
        hitIndex,
        hit.at,
        hit.effects.map(e => (e === damage ? { ...e, [key]: value } : e)),
      )
    }
    else if (key === 'at') {
      editor.hit(s.id, hitIndex, value, hit.effects)
    }
    else if (key === 'windup') {
      editor.retime(s.id, value)
    }
    else if (key === 'duration' || key === 'maxStacks') {
      editor.aura(aura!.id, { [key]: value })
    }
    else if (key === 'window') {
      editor.change(s.id, { combo: { from: s.combo!.from, window: value } })
    }
    else {
      editor.change(s.id, { [key]: value })
    }
  }
  return {
    editor,
    get battle() {
      return battle
    },
    reset,
    tick,
    advance,
    cast,
    equip,
    snapshot,
    inspect,
    edit,
  }
}
