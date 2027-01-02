import type { Cost, ItemStack, ProgressionFailure, ProgressionResult, StatBonus } from '@wevu/pixijs/progression'
import { readCombatProject } from '@wevu/pixijs/combat'
import { createProgression, progressionGear, progressionStats } from '@wevu/pixijs/progression'
import { createTrial } from '../duel/match.ts'

const labels: Record<keyof StatBonus, string> = {
  attack: '攻击',
  defense: '防御',
  crit: '暴击',
  critPower: '暴伤',
  maxHp: '生命',
  maxMp: '能量',
  regen: '回能',
}
const failure: Record<ProgressionFailure, string> = {
  gold: '金币不足',
  items: '材料不足',
  capacity: '背包已满，卖出材料后重试',
  stock: '商店库存不足',
  unavailable: '当前不可用',
  overflow: '数量超过上限',
  level: '等级不足',
  requires: '前置未满足',
  points: '天赋点不足',
  maximum: '已满级',
  duplicate: '已领取',
  limit: '本地记录已满',
}
const benefit = (bonus: StatBonus) => (Object.keys(bonus) as (keyof StatBonus)[]).map(k => `${labels[k]} +${bonus[k]}`).join(' · ')
export type GuildCommand = 'buy' | 'sell' | 'learn' | 'refund' | 'craft' | 'enhance' | 'claim'
export type ExpeditionPhase = 'camp' | 'fight' | 'victory' | 'defeat' | 'claimed'

/** 只在开战前把成长和装备装入 P31 战斗模板；胜负直接取自战斗引擎。 */
export function createExpedition(data: unknown, template: unknown) {
  const role = createProgression(data)
  const spec = role.project
  const base = readCombatProject(template)
  const rewards = spec.loot
  if (
    rewards[0]?.id !== 'shoal'
    || rewards[1]?.id !== 'rift'
    || spec.enhancements.some(row => !base.gear.some(g => g.id === row.gear))
  ) {
    throw new Error('Invalid expedition equipment or loot tables')
  }
  const items = new Map(spec.items.map(item => [item.id, item.name]))
  const itemText = (stacks: readonly ItemStack[]) => stacks.map(s => `${items.get(s.item)} ×${s.count}`).join('、')
  const price = (c: Cost) => [itemText(c.items), c.gold ? `${c.gold} 金` : ''].filter(Boolean).join(' + ')
  let zone = 0
  let phase: ExpeditionPhase = 'camp'
  let receipt = ''
  let blocked = false
  let automatic = true
  let pace = 0
  function prepare() {
    const gear = base.gear.map(item => progressionGear(role, item))
    const fighters = base.fighters.map((f) => {
      if (f.id === 'hero') {
        return { ...f, stats: progressionStats(role, f.stats), equipment: ['saber', 'mail'] }
      }
      if (zone === 1) {
        return { ...f, name: '深渊守卫', stats: { ...f.stats, maxHp: 920, attack: 48, defense: 55 } }
      }
      return f
    })
    return createTrial({ ...base, gear, fighters })
  }
  let duel = prepare()
  function start(index: number) {
    if (phase === 'victory' || phase === 'fight') {
      return '请先完成当前远征并领取战利品。'
    }
    if (!role.remainingActions) {
      return '本地记录已满，请先载入较早的存档。'
    }
    if (index === 1 && role.level < 2) {
      return '达到 2 级后解锁深渊。'
    }
    if (index !== 0 && index !== 1) {
      throw new RangeError('Invalid expedition')
    }
    zone = index
    blocked = false
    phase = 'fight'
    // 导入合法的外部存档时，已有回执不一定按本关编号。
    let number = role.wins + 1
    do {
      receipt = `run-${number++}`
    } while (role.claimed(receipt))
    pace = 0
    duel = prepare()
    return ''
  }
  function resolve() {
    const team = duel.battle.winner
    if (team !== undefined) {
      phase = team === 'tide' ? 'victory' : 'defeat'
    }
  }
  function step() {
    if (phase !== 'fight') {
      return
    }
    const b = duel.battle
    if (automatic) {
      const foe = b.unit('boss')
      const block = foe.casting === 'slam' && foe.remaining <= 8
      for (const index of block ? [3, 4, 2, 1, 0] : [2, 1, 0, 5]) {
        if (!duel.cast(index)) {
          break
        }
      }
    }
    duel.tick()
    resolve()
  }
  function advance(ms: number) {
    if (!Number.isFinite(ms) || ms < 0 || ms > 60000) {
      throw new RangeError('Invalid battle time')
    }
    pace += ms
    while (pace >= 50) {
      if (phase !== 'fight') {
        break
      }
      pace -= 50
      step()
    }
  }
  function settle(cmd: GuildCommand, index: number, count: number): ProgressionResult {
    switch (cmd) {
      case 'claim':
        return role.award(rewards[zone]!.id, receipt)
      case 'learn':
        return role.learn(spec.talents[index]!.id)
      case 'refund':
        return role.refund()
      case 'buy':
      case 'sell':
        return role[cmd](spec.items[index]!.id, count)
      case 'craft':
        return role.craft(spec.recipes[index]!.id, count)
      case 'enhance':
        return role.enhance(spec.enhancements[index]!.gear)
    }
  }
  function trade(cmd: GuildCommand, index = 0, count = 1) {
    if (phase === 'fight') {
      return '战斗中无法交易。'
    }
    if (phase === 'victory' && cmd !== 'claim' && cmd !== 'sell' && cmd !== 'craft') {
      return '请先领取战利品，背包已满可出售或合成。'
    }
    if (cmd === 'claim' && phase !== 'victory') {
      return phase === 'claimed' ? '本场奖励已领取。' : '尚未胜利。'
    }
    const result = settle(cmd, index, count)
    if (!result.ok) {
      if (cmd === 'claim') {
        blocked = true
      }
      return failure[result.reason]
    }
    if (cmd === 'claim') {
      blocked = false
      phase = 'claimed'
    }
    if (cmd === 'learn' || cmd === 'refund' || cmd === 'claim' || cmd === 'enhance') {
      duel = prepare()
    }
    return ''
  }
  function report() {
    const u = duel.battle.unit('hero')
    const enemy = duel.battle.unit('boss')
    const current = spec.levels[role.level - 1]!.xp
    const next = role.nextXp
    const reward = role.lastReward
    const table = rewards[zone]!
    const ability = phase === 'fight' && !automatic ? duel.snapshot().skills : []
    return {
      zone,
      phase,
      blocked,
      automatic,
      label: rewards[zone]!.name,
      level: role.level,
      xp: role.xp,
      next: next ?? '满级',
      wins: role.wins,
      gold: role.gold,
      points: role.points,
      percent: next ? Math.floor(((role.xp - current) / (next - current)) * 100) : 100,
      stats: `攻击 ${u.stats.attack} · 防御 ${u.stats.defense} · 暴击 ${u.stats.crit}%`,
      hero: `${u.hp}/${u.stats.maxHp}`,
      enemy: `${enemy.hp}/${enemy.stats.maxHp}`,
      elapsed: `${(duel.battle.tick / 20).toFixed(2)} s`,
      enemyAction: enemy.casting === 'slam' ? '重锤蓄力' : enemy.stunned ? '眩晕' : enemy.casting ? '裂地钳' : '',
      action: ability.map((s, i) => ({ id: s.id, name: s.name, no: i, available: s.available })),
      expected: `${Math.min(table.xp, spec.levels[spec.levels.length - 1]!.xp - role.xp)} 经验 · ${table.gold} 金 · ${itemText(table.guaranteed)} · 随机掉落 ×${table.rolls}`,
      loot: reward ? `经验 +${reward.xp} · 金币 +${reward.gold} · ${itemText(reward.items)}` : '暂无战利品',
    }
  }
  function town() {
    return {
      talents: spec.talents.map((t) => {
        const rank = role.rank(t.id)
        const next = t.ranks[rank]
        const reason = role.canLearn(t.id)
        const need = t.requires.map(link => `${spec.talents.find(v => v.id === link.id)!.name} ${link.rank}阶`).join(' + ')
        return {
          id: t.id,
          name: t.name,
          rank,
          max: t.ranks.length,
          need: `Lv.${t.level}${need ? ` · ${need}` : ''}`,
          cost: reason ? failure[reason] : `学习 · ${next!.cost} 点`,
          gain: next ? benefit(next.bonus) : '已满级',
          ready: !reason,
        }
      }),
      gear: spec.enhancements.map((g) => {
        const rank = role.gearRank(g.gear)
        const next = g.ranks[rank]
        return {
          id: g.gear,
          name: g.name,
          rank,
          max: g.ranks.length,
          need: next ? `Lv.${next.level} · ${price(next.cost)}` : '已达上限',
          gain: next ? benefit(next.bonus) : '已满级',
        }
      }),
      recipes: spec.recipes.map(r => ({
        id: r.id,
        name: r.name,
        need: `Lv.${r.level} · ${price(r.cost)}`,
        out: itemText([r.output]),
      })),
      items: spec.items.map(item => ({
        id: item.id,
        name: item.name,
        count: role.amount(item.id),
        capacity: item.capacity,
        stock: role.stock(item.id) ?? '不限',
        buy: item.buy ?? 0,
        sell: item.sell ?? 0,
      })),
      bag: itemText(role.inventory) || '背包为空',
    }
  }
  return {
    get battle() {
      return duel.battle
    },
    get phase() {
      return phase
    },
    start,
    step,
    advance,
    report,
    town,
    trade,
    discard() {
      if (!blocked || phase !== 'victory') {
        return false
      }
      blocked = false
      phase = 'camp'
      duel = prepare()
      return true
    },
    control() {
      automatic = !automatic
    },
    cast(index: number) {
      if (phase !== 'fight') {
        return '请先出发。'
      }
      const message = duel.cast(index)
      resolve()
      return message
    },
    save: () => role.save(),
    restore(text: string) {
      if (phase === 'fight' || phase === 'victory') {
        throw new Error('请先结束远征并领取奖励')
      }
      role.restore(text)
      phase = 'camp'
      zone = 0
      duel = prepare()
    },
  }
}
