import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { it } from 'vitest'
import { createGitFixture, invalid, valid } from './fixture'

export function registerStagedChangesetTests() {
  it('staged gate reads index blobs in both partial-staging directions, including unborn HEAD', () => {
    const f = createGitFixture()
    try {
      f.write('.changeset/example.md', invalid)
      f.git(['add', '.changeset/example.md'])
      f.write('.changeset/example.md', valid())
      f.assertResult(f.check(), 1)
      f.assertResult(f.check(false), 0)
      f.git(['add', '.changeset/example.md'])
      f.write('.changeset/example.md', invalid)
      f.assertResult(f.check(), 0)
      f.assertResult(f.check(false), 1)
    }
    finally { f.cleanup() }
  })

  it('staged gate preserves frontmatter/package rules and reads workspace identity from the index', () => {
    const f = createGitFixture()
    try {
      f.write('pnpm-workspace.yaml', 'packages:\n  - staged-packages/*\n')
      f.write('staged-packages/new/package.json', '{"name":"@scope/staged"}\n')
      f.write('.changeset/example.md', valid('feat(scope)!: 更新接口', '@scope/staged'))
      f.git(['add', '.'])
      f.write('pnpm-workspace.yaml', 'packages:\n  - packages/*\n')
      f.write('staged-packages/new/package.json', '{"name":"@scope/unstaged"}\n')
      f.assertResult(f.check(), 0)
      f.assertResult(f.check(false), 1)
      f.write('.changeset/example.md', valid('fix: 更新接口', '@scope/unstaged'))
      f.git(['add', '.changeset/example.md'])
      f.assertResult(f.check(), 1)
      f.write('.changeset/example.md', 'fix: 缺少 frontmatter\n')
      f.git(['add', '.changeset/example.md'])
      assert.match(f.check().stderr, /frontmatter 格式无效/)
    }
    finally { f.cleanup() }
  })

  it('staged gate selects additions/modifications and rename destinations while ignoring deletions and unrelated summaries', () => {
    const f = createGitFixture()
    try {
      f.write('.changeset/unchanged.md', invalid)
      f.write('.changeset/deleted.md', invalid)
      f.write('.changeset/modified.md', valid())
      f.write('incoming.md', invalid)
      f.git(['add', '.'])
      f.assertResult(f.commit(), 0)
      f.write('.changeset/untracked.md', invalid)
      f.write('.changeset/README.md', '说明无需 Conventional 摘要。\n')
      f.git(['rm', '.changeset/deleted.md'])
      f.git(['add', '.changeset/README.md'])
      f.assertResult(f.check(), 0)
      f.write('.changeset/modified.md', invalid)
      f.git(['add', '.changeset/modified.md'])
      assert.match(f.check().stderr, /modified\.md/)
      f.write('.changeset/modified.md', valid('perf: 减少重复分析'))
      f.git(['add', '.changeset/modified.md'])
      f.git(['mv', 'incoming.md', '.changeset/renamed destination.md'])
      assert.match(f.check().stderr, /renamed destination\.md/)
      f.git(['mv', '.changeset/renamed destination.md', 'outgoing.md'])
      f.git(['mv', '.changeset/unchanged.md', 'former changeset.md'])
      f.assertResult(f.check(), 0)
    }
    finally { f.cleanup() }
  })

  it('staged gate honors an alternate Git index instead of hardcoding .git/index', () => {
    const f = createGitFixture()
    try {
      f.assertResult(f.commit(), 0)
      f.write('.changeset/example.md', invalid)
      f.git(['add', '.changeset/example.md'])
      const alternateIndex = path.join(f.directory, 'alternate index')
      fs.copyFileSync(path.join(f.root, f.git(['rev-parse', '--git-path', 'index']).trim()), alternateIndex)
      f.env.GIT_INDEX_FILE = alternateIndex
      f.write('.changeset/example.md', valid())
      f.git(['add', '.changeset/example.md'])
      f.assertResult(f.check(), 0)
      delete f.env.GIT_INDEX_FILE
      f.assertResult(f.check(), 1)
    }
    finally { f.cleanup() }
  })

  it('actual Lefthook rejects a bad staged summary and preserves the unstaged repair', () => {
    const f = createGitFixture(true)
    try {
      f.assertResult(f.commit(), 0)
      f.enableHooks()
      f.write('.changeset/example.md', invalid)
      f.git(['add', '.changeset/example.md'])
      f.write('.changeset/example.md', valid())
      const result = f.lefthook(['run', 'pre-commit'])
      assert.notEqual(result.status, 0)
      assert.match(`${result.stdout}${result.stderr}`, /Conventional 类型或非空摘要/)
      assert.equal(f.git(['show', ':.changeset/example.md']), invalid)
      assert.equal(fs.readFileSync(path.join(f.root, '.changeset/example.md'), 'utf8'), valid())
    }
    finally { f.cleanup() }
  }, 60_000)
}
