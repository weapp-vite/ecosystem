import { readFile } from 'node:fs/promises'
import { createAutoChangesetPlan } from 'repoctl'
import { describe, expect, it } from 'vitest'
import { changesetFixture } from './fixture.mjs'

const policy = JSON.parse(await readFile(new URL('../../.github/repoctl-auto-changeset.json', import.meta.url), 'utf8'))
const plan = options => createAutoChangesetPlan(changesetFixture(policy, options))
const names = report => report.packages.map(pkg => pkg.name)

describe('ecosystem policy through the public repoctl engine', () => {
  it('links component changes to dependent renderer packages', async () => {
    expect(names(await plan({ files: ['packages-runtime/json-render-components/src/index.ts'] }))).toEqual([
      '@wevu/json-render',
      '@wevu/json-render-components',
    ])
  })

  it('keeps docs, tests, generated artifacts and package tooling out of release plans', async () => {
    const files = ['README.md', 'CHANGELOG.md', 'docs/api.md', 'src/index.test.ts', 'src/__tests__/helper.ts', 'dist/index.js', 'tsconfig.json'].map(file => `packages-runtime/bloub/${file}`)
    expect(names(await plan({ files }))).toEqual([])
  })

  it('uses patch for dependency maintenance, minor for features and requires an explicit breaking level', async () => {
    expect((await plan({ title: 'chore(deps): update upstream major' })).packages.every(pkg => pkg.level === 'patch')).toBe(true)
    expect((await plan({ title: 'feat: 新增能力' })).packages.every(pkg => pkg.level === 'minor')).toBe(true)
    await expect(plan({ title: 'chore(deps)!: 收紧环境要求' })).rejects.toThrow('explicit release level')
    expect((await plan({ title: 'chore(deps)!: 收紧环境要求', labels: ['release:minor'] })).packages.every(pkg => pkg.level === 'minor')).toBe(true)
  })

  it('produces Chinese conventional summaries', async () => {
    expect((await plan({ title: 'fix: lifecycle' })).change.content).toContain('fix: 修复问题，fix: lifecycle（#1）')
    expect((await plan({ title: 'feat: capability' })).change.content).toContain('feat: 新增能力，feat: capability（#1）')
  })
})
