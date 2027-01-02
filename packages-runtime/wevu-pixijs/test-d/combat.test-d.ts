import type { CombatDenial, CombatEvent, CombatProject, CombatUnit } from '@wevu/pixijs/combat'
import { createBattle, createCombatEditor, readCombatProject } from '@wevu/pixijs/combat'
import { expectError, expectType } from 'tsd'

const p = readCombatProject('{}')
expectType<CombatProject>(p)
const b = createBattle(p)
expectType<CombatUnit>(b.unit('a'))
expectType<CombatDenial | undefined>(b.check('a', 'flame', 'b'))
expectType<boolean>(b.cast('a', 'flame', 'b'))
expectType<readonly CombatEvent[]>(b.events)
const e = createCombatEditor(p)
e.retime('flame', 3)
expectError(e.hit('flame', 0, 0, [{ kind: 'unknown' }]))
expectError(e.change('flame', { target: 'all' }))
expectError((b.unit('a').hp = 0))
