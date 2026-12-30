import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { releaseCi } from 'repoctl'
import { expect, it } from 'vitest'

async function writeJson(filePath: string, value: unknown) {
  await mkdir(path.dirname(filePath), { recursive: true })
  await writeFile(filePath, JSON.stringify(value))
}

it('excludes packages owned by nested git repositories from release candidates', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'repoctl-release-scope-'))
  try {
    await writeJson(path.join(cwd, 'package.json'), { private: true, packageManager: 'pnpm@12.30.1' })
    await writeFile(path.join(cwd, 'pnpm-workspace.yaml'), [
      'packages:',
      '  - packages-runtime/*',
      '  - weapp-vite/packages/*',
      '',
    ].join('\n'))
    await writeJson(path.join(cwd, 'packages-runtime/eco/package.json'), { name: '@fixture/eco', version: '0.1.0' })
    await writeJson(path.join(cwd, 'weapp-vite/packages/core/package.json'), { name: '@fixture/core', version: '1.0.0' })
    await writeFile(path.join(cwd, 'weapp-vite/packages/core/CHANGELOG.md'), [
      '# @fixture/core',
      '',
      '## 1.0.0',
      '',
      '- prepared nested repository release',
      '',
      '## 0.9.0',
      '',
      '- previous release',
      '',
    ].join('\n'))
    // 子模块在工作区中以嵌套 Git 仓库存在；其包不属于当前仓库的发布候选。
    await writeFile(path.join(cwd, 'weapp-vite/.git'), 'gitdir: ../.git/modules/weapp-vite\n')
    await mkdir(path.join(cwd, '.changeset'), { recursive: true })
    await writeFile(path.join(cwd, '.changeset/update-eco.md'), [
      '---',
      '\'@fixture/eco\': patch',
      '---',
      '',
      'fix(eco): 验证发布候选范围。',
      '',
    ].join('\n'))

    execFileSync('git', ['init'], { cwd, stdio: 'ignore' })
    execFileSync('git', ['config', 'user.email', 'fixture@example.com'], { cwd })
    execFileSync('git', ['config', 'user.name', 'Fixture'], { cwd })
    execFileSync('git', ['add', '.'], { cwd })
    execFileSync('git', ['commit', '-m', 'init'], { cwd, stdio: 'ignore' })
    const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd, encoding: 'utf8' }).trim()

    await releaseCi({
      cwd,
      branch: 'main',
      stage: 'plan',
      mode: 'auto',
      config: { qualityScripts: [] },
      env: {
        ...process.env,
        GITHUB_EVENT_NAME: 'workflow_dispatch',
        GITHUB_RUN_ID: '1',
        GITHUB_RUN_ATTEMPT: '1',
        GITHUB_REF_NAME: 'main',
        GITHUB_SHA: sha,
        GITHUB_REPOSITORY: 'weapp-vite/ecosystem',
      },
    })

    const receipt = JSON.parse(await readFile(path.join(cwd, '.git/repoctl-release-ci/receipt.json'), 'utf8')) as {
      candidates: Array<{ name: string, version: string }>
    }
    expect(receipt.candidates).toEqual([{ name: '@fixture/eco', version: '0.1.0' }])
  }
  finally {
    await rm(cwd, { recursive: true, force: true })
  }
})
