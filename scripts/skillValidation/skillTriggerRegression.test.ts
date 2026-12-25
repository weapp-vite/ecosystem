import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { it } from 'vitest'
import { discoverPublicSkillSources } from '../../skills/scripts/package-skills.mjs'
import { calc, parseTableRows, validateResultRows } from '../../skills/scripts/score-skill-trigger-regression.mjs'
import { parseTriggerRegressionCases } from '../../skills/scripts/skill-trigger-regression-cases.mjs'

const checklist = await fs.readFile('skills/skill-trigger-regression-checklist.md', 'utf8')

it('derives every public skill scoring section from the trigger regression checklist', async () => {
  const cases = parseTriggerRegressionCases(checklist)
  for (const source of await discoverPublicSkillSources()) {
    assert.ok(cases.mainSkillCases[source.name], source.name)
  }
  assert.deepEqual(cases.mainSkillCases['weapp-acceptance'], ['M1', 'M2'])
  assert.deepEqual(cases.mainSkillCases['weapp-devtools-e2e-best-practices'], ['I1', 'I2', 'I3', 'I4', 'I5'])
  assert.deepEqual(cases.mainSkillCases['wevu-a2ui-best-practices'], ['O1', 'O2', 'O3', 'O4'])
  assert.equal(cases.expectedById.I1?.expectedSkill, 'weapp-devtools-e2e-best-practices')
  assert.equal(cases.expectedById.M1?.expectedSkill, 'weapp-acceptance')
  assert.equal(cases.expectedById.X14?.expectedSkill, 'weapp-acceptance')
  assert.ok(cases.kinds.boundary.has('I6') && cases.kinds.boundary.has('M3') && cases.kinds.boundary.has('O5'))
  assert.equal(cases.kinds.boundary.has('I5'), false)
  assert.ok(cases.kinds.conflict.has('X14') && cases.kinds.conflict.has('X19'))
})

it('rejects conflicting or incomplete case definitions', () => {
  const section = ['## 用例清单', '', '### S. weapp-acceptance', '', '1. 提问：问题', '   预期 skill：`weapp-acceptance`']
  assert.throws(() => parseTriggerRegressionCases([
    ...section,
    '',
    '## 验收场景新增用例',
    '',
    '| ID | 提问 | 预期 skill | 实际 skill | 备注 |',
    '| --- | --- | --- | --- | --- |',
    '| S1 | 问题 | docs-and-website-sync | | |',
  ].join('\n')), /Conflicting definitions for trigger regression case S1/u)
  assert.throws(() => parseTriggerRegressionCases(['## 冲突场景回归', '', '1. 提问：问题', '   预期次 skill：`docs-and-website-sync`'].join('\n')), /X1 is missing its expected skill line/u)
})

it('scores filled result rows against the derived expectations', () => {
  const cases = parseTriggerRegressionCases(checklist)
  const rows = parseTableRows([
    '| O1   | q |   | wevu-a2ui-best-practices | P | |',
    '| O2   | q |   | wevu-a2ui-best-practices | P | |',
    '| O3   | q |   | weapp-acceptance | F | |',
    '| O4   | q |   | wevu-a2ui-best-practices | P | |',
    '| O5   | q |   | wevu-a2ui-best-practices | P | |',
    '| X16  | q |   | wevu-a2ui-best-practices | P | |',
  ].join('\n'))
  const report = calc(rows, cases)
  assert.deepEqual(report.perSkill.find(item => item.skill === 'wevu-a2ui-best-practices'), { skill: 'wevu-a2ui-best-practices', pass: 3, filled: 4, rate: 0.75, passThreshold: true })
  assert.equal(report.boundary.pass, true)
  assert.equal(report.conflict.allPass, true)
  assert.equal(report.gate.mainSkillRule, true)
})

it('validates result rows against the checklist definitions', () => {
  const cases = parseTriggerRegressionCases(checklist)
  const question = cases.expectedById.I1?.question
  assert.ok(question)
  const rows = text => parseTableRows(text)
  assert.deepEqual(validateResultRows(rows(`| I1 | ${question} | weapp-devtools-e2e-best-practices | weapp-devtools-e2e-best-practices | P | |`), cases), [])
  assert.deepEqual(validateResultRows(rows('| I1 |  |  | weapp-devtools-e2e-best-practices | P | |'), cases), [])
  assert.match(validateResultRows(rows(`| I1 | ${question} | weapp-acceptance | weapp-devtools-e2e-best-practices | P | |`), cases)[0], /expected skill does not match/u)
  assert.match(validateResultRows(rows('| I1 | 其他提问 |  | weapp-devtools-e2e-best-practices | P | |'), cases)[0], /question does not match/u)
  assert.match(validateResultRows(rows('| I99 |  |  | weapp-devtools-e2e-best-practices | P | |'), cases)[0], /Unknown trigger regression case id in results: I99/u)
})

it('uses the derived expectation even when the results row disagrees', () => {
  const cases = parseTriggerRegressionCases(checklist)
  const report = calc(parseTableRows('| I1 |  | weapp-acceptance | weapp-devtools-e2e-best-practices | P | |'), cases)
  assert.equal(report.overall.passCount, 1)
})
