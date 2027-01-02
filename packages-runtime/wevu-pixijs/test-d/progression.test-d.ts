import type { CombatGear, CombatStats } from '@wevu/pixijs/combat'
import type { ItemStack, LootReward, ProgressionProject, ProgressionResult } from '@wevu/pixijs/progression'
import { createProgression, progressionGear, progressionStats, readProgressionProject } from '@wevu/pixijs/progression'
import { expectError, expectType } from 'tsd'

declare const gear: CombatGear
declare const stats: CombatStats
const project = readProgressionProject('{}')
expectType<ProgressionProject>(project)
const p = createProgression(project)
expectType<ProgressionResult>(p.award('reef', 'fight1'))
expectType<LootReward | undefined>(p.lastReward)
expectType<readonly ItemStack[]>(p.inventory)
expectType<CombatGear>(progressionGear(p, gear))
expectType<CombatStats>(progressionStats(p, stats))
expectError(p.buy('ore', '5'))
expectError(p.award('reef'))
expectError((p.inventory[0]!.count = 1000))
expectError((p.gold = 99))
