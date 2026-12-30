import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { glob } from 'tinyglobby'
import { describe, expect, it } from 'vitest'
import { readWorkflowFixture, readWorkflowGraph } from '../workflowFixture.mjs'

type WorkflowStep = {
  name?: string
  uses?: string
  if?: string
  run?: string
  with?: Record<string, unknown>
  env?: Record<string, unknown>
} & Partial<Record<'continue-on-error', boolean>>

interface Workflow {
  on?: { workflow_call?: { inputs?: Record<string, unknown> } }
  jobs: Record<string, { needs?: string | string[], if?: string, strategy?: { 'max-parallel'?: unknown }, steps?: WorkflowStep[], with?: Record<string, unknown>, env?: Record<string, unknown> }>
}

async function readWorkflow(name: string) {
  return readWorkflowFixture(name) as Workflow
}

function splitPatterns(value: unknown) {
  expect(typeof value).toBe('string')
  return String(value).trim().split(/\r?\n/).map(pattern => pattern.trim()).filter(Boolean)
}

describe('CI artifact coverage', () => {
  it('caps quality matrix concurrency at the configured macOS runner capacity', async () => {
    const toolchain = JSON.parse(await readFile(new URL('../../.github/ci-toolchain.json', import.meta.url), 'utf8')) as {
      parallel: { default: number, macos: number }
    }
    const workflow = await readWorkflow('validate-ci.yml')
    expect(toolchain.parallel.macos).toBeLessThan(toolchain.parallel.default)
    // eslint-disable-next-line no-template-curly-in-string -- GitHub Actions 表达式必须按字面量核验。
    expect(workflow.jobs.build?.strategy?.['max-parallel']).toBe('${{ fromJSON(inputs.pr_context).ciToolchain.parallel.macos }}')
  })

  it('prepares imported fixture support files after restoring package artifacts and before internal tests', async () => {
    const workflow = await readWorkflow('reusable-miniapp-platform.yml')
    const job = workflow.jobs['ide-dom-acceptance-internal']
    expect(job.with?.consume_build_artifact).toBeTruthy()
    const commands = splitPatterns(job.with?.main_command)
    const testIndex = commands.findIndex(command => command.includes('vitest.e2e.internal.config.ts'))
    expect(testIndex).toBeGreaterThanOrEqual(0)
    for (const fixture of ['github-issues', 'template-wevu-regression']) {
      const prepareIndex = commands.indexOf(`node weapp-vite/packages/weapp-vite/bin/weapp-vite.js prepare weapp-vite/e2e-apps/${fixture} --platform weapp`)
      expect(prepareIndex).toBeGreaterThanOrEqual(0)
      expect(prepareIndex).toBeLessThan(testIndex)
    }
  })

  it('bounds retention for every artifact produced by the pull request graph', async () => {
    const workflows = readWorkflowGraph('ci-pr.yml') as Map<string, Workflow>
    for (const [name, workflow] of workflows) {
      for (const [jobName, job] of Object.entries(workflow.jobs)) {
        // retention-days 只属于 upload-artifact 步骤，写在 job 上会被 Actions 视为未知字段。
        expect(job, `${name}:${jobName}`).not.toHaveProperty('retention-days')
        for (const step of job.steps ?? []) {
          if (!step.uses?.startsWith('actions/upload-artifact@')) {
            continue
          }
          expect(step.with?.['retention-days'], `${name}:${jobName}`).toBe(7)
        }
      }
    }
  })

  it('builds the shared E2E workspace once per OS and restores it in every matching consumer', async () => {
    const workflow = await readWorkflow('validate-ci-e2e.yml')
    const producers = [
      ['e2e-workspace-build-ubuntu', 'e2e-workspace-ubuntu-weapp-build'],
      ['e2e-workspace-build-macos', 'e2e-workspace-macos-weapp-build'],
    ] as const
    for (const [jobName, artifact] of producers) {
      const job = workflow.jobs[jobName]
      if (jobName === 'e2e-workspace-build-macos') {
        expect(job.with?.build_artifact_name, jobName).toContain('inputs.shared_macos_build_artifact')
        expect(job.with?.build_artifact_name, jobName).toContain(artifact)
      }
      else {
        expect(job.with?.build_artifact_name, jobName).toBe(artifact)
      }
      expect(job.with?.main_command, jobName).toBe('node --version')
    }
    const consumers = [
      ['miniapp-platform-build-gate', 'e2e-workspace-build-ubuntu', 'e2e-workspace-ubuntu-weapp-build'],
    ] as const
    for (const [jobName, dependency, artifact] of consumers) {
      const job = workflow.jobs[jobName]
      expect(job.needs, jobName).toBe(dependency)
      expect(job.with?.consume_build_artifact, jobName).toBe(artifact)
      expect(job.with?.build_command, jobName).toBeUndefined()
    }
  })

  it('requires every artifact consumer to wait for a successful producer', async () => {
    const files = (await readdir(new URL('../../.github/workflows', import.meta.url))).filter(file => /\.ya?ml$/u.test(file))
    const violations: string[] = []
    for (const file of files) {
      const jobs = (await readWorkflow(file)).jobs ?? {}
      const producers = new Map<string, string>()
      for (const [id, job] of Object.entries(jobs)) {
        const artifact = job.with?.build_artifact_name
        if (typeof artifact === 'string' && !artifact.includes('${{')) {
          producers.set(artifact, id)
        }
      }
      for (const [id, job] of Object.entries(jobs)) {
        const artifact = job.with?.consume_build_artifact
        if (typeof artifact !== 'string' || artifact.includes('${{')) {
          continue
        }
        const producer = producers.get(artifact)
        // 构建产物按 success() 上传，消费方必须显式等待生产者成功，否则只会在下载时以误导性错误失败。
        if (producer && !String(job.if ?? '').includes(`needs.${producer}.result == 'success'`)) {
          violations.push(`${file}:${id} <- ${producer}`)
        }
      }
    }
    expect(violations).toEqual([])
  })

  it('generates and checks the current source inventory before tests and uploads both reports', async () => {
    const workflow = await readWorkflow('reusable-miniapp-platform.yml')
    const job = workflow.jobs['ide-dom-acceptance-internal']
    const commands = splitPatterns(job.with?.main_command)
    const inventoryIndex = commands.indexOf('node --import tsx e2e/scripts/domAcceptanceReport/inventory.ts --write --check')
    expect(inventoryIndex).toBeGreaterThanOrEqual(0)
    expect(inventoryIndex).toBeLessThan(commands.findIndex(command => command.includes('vitest.e2e.internal.config.ts')))
    expect(job.with?.artifact_name).toContain('fromJSON(inputs.pr_context).checkoutSha')
    expect(splitPatterns(job.with?.artifact_path)).toEqual([
      'e2e/dom-acceptance-inventory.json',
      'e2e/dom-acceptance-inventory.md',
    ])
  })

  it('uploads the build identity manifest while restricting hidden files to build output paths', async () => {
    const workflow = await readWorkflow('reusable-node-command.yml')
    const steps = Object.values(workflow.jobs).flatMap(job => job.steps ?? [])
    const upload = steps.find(step => step.name === 'Upload workspace build artifact')
    expect(upload?.with?.['include-hidden-files']).toBe(true)
    expect(upload?.with?.['if-no-files-found']).toBe('error')
    expect(splitPatterns(upload?.with?.path)).toEqual([
      'weapp-vite/packages/*/dist/**',
      'weapp-vite/packages-runtime/*/dist/**',
      'packages-runtime/*/dist/**',
      'packages-private/*/dist/**',
      'weapp-vite/@weapp-core/*/dist/**',
      'benchmarks/*/dist/**',
      'weapp-vite/mpcore/packages/*/dist/**',
      'weapp-vite/packages/*/bin/**',
      'weapp-vite/packages-runtime/*/bin/**',
      'packages-runtime/*/bin/**',
      'packages-private/*/bin/**',
      'weapp-vite/@weapp-core/*/bin/**',
      'weapp-vite/mpcore/packages/*/bin/**',
      '.cache/e2e-native/windows-kernel-inspector/snapshot.exe',
      '.cache/e2e-native/windows-kernel-inspector/manifest.json',
      '.tmp/build-artifact-manifest.json',
    ])
  })

  it('keeps diagnostic uploads best-effort while quality artifacts remain blocking', async () => {
    const workflow = await readWorkflow('reusable-node-command.yml')
    const steps = Object.values(workflow.jobs).flatMap(job => job.steps ?? [])
    for (const name of ['Upload CI stage timings', 'Upload runner metadata']) {
      expect(steps.find(step => step.name === name)?.['continue-on-error'], name).toBe(true)
    }
    for (const name of ['Upload artifact', 'Upload workspace build artifact', 'Upload frozen consumer verification plans']) {
      expect(steps.find(step => step.name === name)?.['continue-on-error'], name).toBeUndefined()
    }
  })

  it('builds Windows E2E tools explicitly before publishing and only verifies restored tools', async () => {
    const workflow = await readWorkflow('reusable-node-command.yml')
    expect(workflow.on?.workflow_call?.inputs?.e2e_native_tools).toEqual({ required: false, type: 'boolean', default: false })
    const job = workflow.jobs.run
    const steps = job.steps ?? []
    const buildIndex = steps.findIndex(step => step.name === 'Build private Windows E2E native tools')
    const verifyIndex = steps.findIndex(step => step.name === 'Verify private Windows E2E native tools without compilation')
    expect(buildIndex).toBeGreaterThan(steps.findIndex(step => step.uses === './.github/actions/refresh-workspace-deps'))
    expect(buildIndex).toBeLessThan(steps.findIndex(step => step.name === 'Create workspace build artifact manifest'))
    expect(steps[buildIndex]).toMatchObject({ if: 'runner.os == \'Windows\' && inputs.e2e_native_tools && inputs.consume_build_artifact == \'\'', run: 'pnpm e2e:build-tools' })
    expect(verifyIndex).toBeGreaterThan(steps.findIndex(step => step.name === 'Verify restored workspace artifact identity'))
    expect(verifyIndex).toBeLessThan(steps.findIndex(step => step.name === 'Run command'))
    expect(steps[verifyIndex]).toMatchObject({ if: 'runner.os == \'Windows\' && inputs.e2e_native_tools && inputs.consume_build_artifact != \'\'', run: 'pnpm e2e:build-tools -- --check' })
    expect(Object.values(job.env ?? {}).join('\n')).not.toMatch(/\brunner\./u)
    expect(job.env?.BUILD_ARTIFACT_EXPECTED_E2E_NATIVE_TOOLS).toBeUndefined()
    const requirementIndex = steps.findIndex(step => step.name === 'Configure private Windows E2E artifact requirement')
    expect(requirementIndex).toBeGreaterThanOrEqual(0)
    for (const name of ['Download workspace build artifact', 'Install once after restoring immutable workspace artifacts', 'Verify restored workspace artifact identity', 'Create workspace build artifact manifest']) {
      expect(requirementIndex).toBeLessThan(steps.findIndex(step => step.name === name))
    }
    // eslint-disable-next-line no-template-curly-in-string -- GitHub Actions 表达式只能在支持 runner 上下文的步骤环境中求值。
    expect(steps[requirementIndex]?.env?.BUILD_ARTIFACT_EXPECTED_E2E_NATIVE_TOOLS).toBe('${{ inputs.e2e_native_tools && runner.os == \'Windows\' && \'1\' || \'\' }}')
    expect(steps[requirementIndex]).toMatchObject({
      shell: 'bash',
      run: 'echo "BUILD_ARTIFACT_EXPECTED_E2E_NATIVE_TOOLS=$BUILD_ARTIFACT_EXPECTED_E2E_NATIVE_TOOLS" >> "$GITHUB_ENV"',
    })
  })

  it('shares the native tool producer across Miniapp consumers and keeps unrelated browser tests opt out', async () => {
    const workflow = await readWorkflow('reusable-miniapp-platform.yml')
    for (const jobName of ['build', 'ide-dom-headless', 'ide-dom-acceptance-internal', 'miniapp']) {
      expect(workflow.jobs[jobName].with?.e2e_native_tools, jobName).toBe(true)
    }
    expect(workflow.jobs['simulator-browser'].with?.e2e_native_tools).toBeUndefined()
  })

  it('shares native tools with the root coverage infrastructure without making static contracts depend on them', async () => {
    const workflow = await readWorkflow('reusable-quality-platform.yml')
    for (const jobName of ['build', 'coverage']) {
      expect(workflow.jobs[jobName].with?.e2e_native_tools, jobName).toBe(true)
    }
    for (const jobName of ['contracts', 'types', 'lint']) {
      expect(workflow.jobs[jobName].with?.e2e_native_tools, jobName).toBeUndefined()
    }
  })

  it('prepares native tools for direct Windows E2E diagnostics', async () => {
    const workflow = await readWorkflow('validate-ci-e2e.yml')
    for (const jobName of ['windows-dev-cleanup-diagnostic', 'windows-native-runtime-cleanup-diagnostic']) {
      expect(workflow.jobs[jobName].with?.e2e_native_tools, jobName).toBe(true)
    }
    expect(workflow.jobs['windows-process-narrow-diagnostic'].with?.e2e_native_tools).toBeUndefined()
  })

  it('selects hidden reports without uploading unrelated temporary files', async () => {
    const reusable = await readWorkflow('reusable-node-command.yml')
    const steps = Object.values(reusable.jobs).flatMap(job => job.steps ?? [])
    const upload = steps.find(step => step.name === 'Upload artifact')
    const workflows = readWorkflowGraph('ci-e2e.yml') as Map<string, Workflow>
    const reportPatterns = [...workflows.values()].flatMap(workflow => Object.values(workflow.jobs)).filter(job => job.with?.artifact_path).flatMap(job => splitPatterns(job.with?.artifact_path))
    const reports = [
      '.tmp/windows-process-narrow-report.json',
      '.tmp/windows-native-runtime-cleanup/report.json',
      '.tmp/ide-dom-headless-preflight/cleanup.log',
      'docs/reports/dom-acceptance/summary.json',
      'docs/reports/simulator-browser/report.json',
      'e2e/dom-acceptance-inventory.json',
    ]
    const unrelated = [
      '.env',
      '.tmp/.env',
      '.tmp/unrelated/report.json',
      '.tmp/shared-hosts/secrets.json',
      'src/index.ts',
      'node_modules/example/index.js',
    ]
    const fixtureRoot = await mkdtemp(path.join(os.tmpdir(), 'ci-artifact-coverage-'))
    try {
      for (const file of [...reports, ...unrelated]) {
        const target = path.join(fixtureRoot, file)
        await mkdir(path.dirname(target), { recursive: true })
        await writeFile(target, '')
      }
      const selected = await glob(reportPatterns, {
        cwd: fixtureRoot,
        dot: upload?.with?.['include-hidden-files'] === true,
      })
      expect(selected.sort()).toEqual(reports.sort())
    }
    finally {
      await rm(fixtureRoot, { recursive: true, force: true })
    }
  })
})
