import type { VerificationTask } from './types.ts'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { sharedBuildPackages, usePreparedTypeChecks } from './build.ts'

async function createBuildGraphFixture() {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'verification-build-graph-')))
  const repositoryRoot = fileURLToPath(new URL('../../', import.meta.url))
  const manifest = JSON.parse(await readFile(path.join(repositoryRoot, 'package.json'), 'utf8')) as { packageManager: string }
  const write = async (file: string, content: string) => {
    const target = path.join(root, file)
    await mkdir(path.dirname(target), { recursive: true })
    await writeFile(target, content)
  }
  const cleanup = () => rm(root, { recursive: true, force: true })
  try {
    // 图解析不执行任务；只保留真实依赖关系与仓库任务配置，避免创建缓存产物和 Git 索引。
    await write('package.json', JSON.stringify({ private: true, packageManager: manifest.packageManager }))
    await write('pnpm-workspace.yaml', 'packages:\n  - packages/*\n  - mpcore/packages/*\n')
    await write('pnpm-lock.yaml', 'lockfileVersion: "9.0"\nimporters:\n  .: {}\n')
    await write('turbo.json', await readFile(path.join(repositoryRoot, 'turbo.json'), 'utf8'))
    for (const [directory, name] of [['packages/library', '@cache-fixture/library'], ['mpcore/packages/simulator', '@mpcore/simulator']]) {
      await write(`${directory}/package.json`, JSON.stringify({
        name,
        version: '1.0.0',
        ...(name === '@mpcore/simulator' ? { dependencies: { '@cache-fixture/library': 'workspace:*' } } : {}),
        scripts: { 'build': 'node --version', 'test:types:check': 'node --version' },
      }))
    }
    return { root, read: (file: string) => readFile(path.join(root, file), 'utf8'), write, cleanup }
  }
  catch (error) {
    await cleanup()
    throw error
  }
}

it('resolves the scoped Turbo entry with the execution environment and preserves generic packages', async () => {
  const fixture = await createBuildGraphFixture()
  try {
    const manifest = JSON.parse(await fixture.read('package.json')) as { scripts?: Record<string, string> }
    manifest.scripts = {
      'build:pkgs': 'node --import tsx scripts/run-scoped-turbo.ts run build --filter=./packages/*',
    }
    await fixture.write('package.json', JSON.stringify(manifest))
    const workspace = await fixture.read('pnpm-workspace.yaml')
    await fixture.write('pnpm-workspace.yaml', `${workspace}  - e2e-apps/*\n`)
    for (const project of ['uview-plus-compat', 'wot-ui-compat']) {
      await fixture.write(`e2e-apps/${project}/package.json`, JSON.stringify({
        name: `e2e-app-${project}`,
        scripts: { 'build': 'node --version', 'test:types:check': 'node --version' },
      }))
    }
    expect(await sharedBuildPackages(fixture.root, [])).toContain('@cache-fixture/library')
    const task: VerificationTask = {
      id: 'types',
      kind: 'types',
      command: 'pnpm',
      args: ['run', 'scoped-types'],
      directory: '.',
      dependencies: [],
      reason: 'fixture',
      env: { WEAPP_VITE_E2E_EXCLUDE_PROJECTS: 'uview-plus-compat' },
    }
    manifest.scripts['scoped-types'] = 'node --import tsx scripts/run-scoped-turbo.ts run test:types:check'
    await fixture.write('package.json', JSON.stringify(manifest))
    const unscoped = { ...task, args: [...task.args], env: { WEAPP_VITE_E2E_EXCLUDE_PROJECTS: '' } }
    await usePreparedTypeChecks(fixture.root, unscoped)
    expect(unscoped.args).toContain('--filter=e2e-app-uview-plus-compat')
    await usePreparedTypeChecks(fixture.root, task)
    expect(task.args).toContain('--filter=@cache-fixture/library')
    expect(task.args).toContain('--filter=@mpcore/simulator')
    expect(task.args).toContain('--filter=e2e-app-wot-ui-compat')
    expect(task.args).not.toContain('--filter=e2e-app-uview-plus-compat')
  }
  finally {
    await fixture.cleanup()
  }
})

it.each([
  'node --import tsx scripts/other-wrapper.ts run build',
  'node --import tsx scripts/run-scoped-turbo.ts run build && node after.mjs',
  'node --import tsx scripts/run-scoped-turbo.ts run build > output.log',
  'node --import tsx scripts/run-scoped-turbo.ts run build --filter=$PACKAGE',
])('refuses to infer a graph from unsupported shell or wrapper syntax: %s', async (script) => {
  const fixture = await createBuildGraphFixture()
  try {
    const manifest = JSON.parse(await fixture.read('package.json')) as { scripts?: Record<string, string> }
    manifest.scripts = { 'build:pkgs': script }
    await fixture.write('package.json', JSON.stringify(manifest))
    await expect(sharedBuildPackages(fixture.root, [])).rejects.toThrow('不能安全转换')
  }
  finally {
    await fixture.cleanup()
  }
})

it('refuses to discard an additional type prerequisite when reusing prepared builds', async () => {
  const fixture = await createBuildGraphFixture()
  try {
    const turbo = JSON.parse(await fixture.read('turbo.json')) as { tasks: Record<string, { dependsOn?: string[] }> }
    turbo.tasks['prepare:types'] = {}
    turbo.tasks['test:types:check']!.dependsOn!.push('prepare:types')
    await fixture.write('turbo.json', JSON.stringify(turbo))
    const manifest = JSON.parse(await fixture.read('packages/library/package.json')) as { scripts: Record<string, string> }
    manifest.scripts['prepare:types'] = 'node --version'
    await fixture.write('packages/library/package.json', JSON.stringify(manifest))
    const original: VerificationTask = {
      id: 'types',
      kind: 'types',
      command: 'pnpm',
      directory: '.',
      dependencies: [],
      reason: 'fixture',
      args: ['exec', 'turbo', 'run', 'test:types:check', '--filter=@cache-fixture/library'],
      env: { TURBO_TELEMETRY_DISABLED: '1' },
    }
    const originalArgs = [...original.args]
    await expect(usePreparedTypeChecks(fixture.root, original)).rejects.toThrow('未准备的前置检查')
    expect(original.args).toEqual(originalArgs)
  }
  finally {
    await fixture.cleanup()
  }
})
