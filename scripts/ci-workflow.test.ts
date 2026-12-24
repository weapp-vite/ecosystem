/* eslint-disable no-template-curly-in-string -- GitHub Actions 表达式按字面量核验。 */
import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'

interface WorkflowStep {
  name?: string
  id?: string
  if?: string
  uses?: string
  run?: string
  env?: Record<string, unknown>
  with?: Record<string, unknown>
}

interface WorkflowJob {
  'needs'?: string | string[]
  'uses'?: string
  'with'?: Record<string, unknown>
  'env'?: Record<string, unknown>
  'environment'?: unknown
  'if'?: string
  'runs-on'?: string
  'timeout-minutes'?: number
  'strategy'?: { 'max-parallel'?: unknown, 'matrix'?: Record<string, unknown> }
  'steps'?: WorkflowStep[]
}

interface Workflow {
  env?: Record<string, unknown>
  jobs: Record<string, WorkflowJob>
}

function readWorkflow(name: string) {
  const content = readFileSync(new URL(`../.github/workflows/${name}`, import.meta.url), 'utf8')
  return { content, workflow: parse(content) as Workflow }
}

function stepRun(job: WorkflowJob, fragment: string) {
  return job.steps?.find(step => step.run?.includes(fragment))
}

describe('ecosystem CI workflow contract', () => {
  it('requires manual pr-ci-approval before any PR or dispatched CI work', () => {
    const { workflow } = readWorkflow('ci.yml')
    const approval = workflow.jobs.approval!
    expect(approval).toMatchObject({
      'name': 'Approve PR checks',
      'runs-on': 'ubuntu-latest',
      'environment': 'pr-ci-approval',
      'timeout-minutes': 5,
    })
    expect(approval.if).toBe(`github.event_name == 'pull_request' || github.event_name == 'workflow_dispatch'`)
    expect(approval.steps?.find(step => step.name === 'Approve this revision')?.run).toBe('echo "PR checks approved for this revision"')

    const toolchain = workflow.jobs.toolchain!
    expect(toolchain.needs).toBe('approval')
    expect(toolchain.if).toBe(`\${{ !cancelled() && (needs.approval.result == 'success' || needs.approval.result == 'skipped') }}`)
    for (const name of ['policy', 'quality', 'coverage', 'headless']) {
      expect(workflow.jobs[name]?.needs).toBe('toolchain')
    }
  })

  it('runs policy checks once on the shared CI Node major before quality matrices', () => {
    const { workflow } = readWorkflow('ci.yml')
    const policy = workflow.jobs.policy
    const commands = policy.steps?.map(step => step.run ?? '').join('\n') ?? ''
    expect(policy.needs).toBe('toolchain')
    expect(commands).toContain('node .github/scripts/ci-toolchain.mjs check')
    expect(commands).toContain('pnpm test:release')
    expect(commands).toContain('pnpm test:ci')
    expect(commands).toContain('pnpm check:changeset:frontmatter')
    expect(commands).toContain('pnpm check:publishable-workspace-changeset')
    expect(commands).toContain('pnpm check:publishable-workspace-dependency-protocols')
    expect(commands).toContain('pnpm check:e2e-ide-shared-launch')
    expect(commands).toContain('pnpm check:packages')
    expect(policy.steps?.some(step => step.uses === './.github/actions/setup-node-pnpm' && step.with?.['node-version'] === '${{ fromJSON(needs.toolchain.outputs.policy).node.ci }}')).toBe(true)
    expect(policy.steps?.some(step => step.uses?.startsWith('actions/checkout@') && step.with?.['fetch-depth'] === 0 && step.with?.submodules === 'recursive')).toBe(true)
  })

  it('keeps quality, coverage and headless E2E matrices driven by the shared policy', () => {
    const { workflow } = readWorkflow('ci.yml')
    const toolchain = workflow.jobs.toolchain
    expect(toolchain.uses).toBe('./.github/workflows/reusable-ci-toolchain.yml')
    expect(toolchain.with?.mode).toBe(`\${{ github.event_name == 'pull_request' && 'pr' || 'full' }}`)

    for (const [name, output] of [['quality', 'quality_matrix'], ['coverage', 'coverage_matrix'], ['headless', 'headless_matrix']] as const) {
      expect(workflow.jobs[name]!.needs).toBe('toolchain')
      expect(workflow.jobs[name]!.strategy?.matrix?.include).toBe(`\${{ fromJSON(needs.toolchain.outputs.${output}) }}`)
    }

    const quality = workflow.jobs.quality!
    expect(stepRun(quality, 'pnpm build')?.name).toBe('Build packages')
    expect(stepRun(quality, 'pnpm check:packages:artifacts')).toBeTruthy()
    expect(stepRun(quality, 'pnpm typecheck:e2e')).toBeTruthy()
    expect(stepRun(quality, 'pnpm pack --pack-destination')).toBeTruthy()
    expect(stepRun(quality, 'wv prepare')).toBeTruthy()
    expect(stepRun(quality, 'pnpm test:types')?.if).toBe('matrix.run_types')
    expect(stepRun(quality, 'pnpm lint')?.if).toBe('matrix.run_lint')
    expect(stepRun(quality, 'pnpm e2e:ci')).toBeTruthy()

    const coverage = workflow.jobs.coverage!
    expect(stepRun(coverage, 'pnpm test:coverage')).toBeTruthy()
    expect(coverage.steps?.find(step => step.uses?.startsWith('codecov/codecov-action@'))?.uses).toMatch(/^codecov\/codecov-action@[\da-f]{40}$/)
    expect(coverage.steps?.some(step => step.uses?.startsWith('actions/upload-artifact@') && step.with?.path === 'coverage' && step.with?.['if-no-files-found'] === 'error')).toBe(true)

    const headless = workflow.jobs.headless!
    expect(headless.env?.WEAPP_VITE_E2E_RUNTIME_PROVIDER).toBe('headless')
    expect(stepRun(headless, 'pnpm build')?.name).toBe('Build packages')
    expect(stepRun(headless, 'pnpm e2e:headless')).toBeTruthy()
    expect(headless.steps?.some(step => step.uses?.startsWith('actions/upload-artifact@') && String(step.with?.path).includes('docs/reports/dom-acceptance/**'))).toBe(true)
    expect(headless.steps?.some(step => step.run?.includes('e2e:devtools') || step.run?.includes('e2e:ide'))).toBe(false)
  })

  it('advances the upstream submodule only for scheduled full validation', () => {
    const { workflow } = readWorkflow('ci.yml')
    for (const name of ['policy', 'quality', 'coverage', 'headless']) {
      const advance = workflow.jobs[name]?.steps?.find(step => step.name === 'Advance submodule to upstream main')
      expect(advance?.if).toBe(`github.event_name == 'schedule'`)
      expect(advance?.run).toContain('git -C weapp-vite fetch https://github.com/weapp-vite/weapp-vite.git main')
      expect(advance?.run).toContain('git -C weapp-vite checkout --detach FETCH_HEAD')
    }
  })

  it('pins external workflow actions and delegates toolchain resolution to policy scripts', () => {
    const { workflow: reusable } = readWorkflow('reusable-ci-toolchain.yml')
    const resolve = reusable.jobs.resolve
    expect(resolve.steps?.some(step => step.run === 'node .github/scripts/ci-toolchain.mjs export >> "$GITHUB_OUTPUT"')).toBe(true)
    expect(resolve.steps?.some(step => step.run === 'node .github/scripts/ci-platforms.mjs \${{ inputs.mode }} >> "$GITHUB_OUTPUT"')).toBe(true)
    expect(resolve.steps?.some(step => step.env?.CI_TOOLCHAIN_POLICY === '\${{ steps.policy.outputs.policy }}')).toBe(true)

    for (const file of readdirSync(new URL('../.github/workflows', import.meta.url)).filter(name => name.endsWith('.yml'))) {
      const { workflow: parsed } = readWorkflow(file)
      for (const job of Object.values(parsed.jobs)) {
        for (const step of job.steps ?? []) {
          if (!step.uses || step.uses.startsWith('./')) {
            continue
          }
          expect(step.uses, `${file}:${step.name ?? step.uses}`).toMatch(/^[^@\s]+@[\da-f]{40}$/)
        }
      }
    }
  })

  it('keeps changeset semantics enforced by real Git hooks', () => {
    const lefthook = parse(readFileSync(new URL('../lefthook.yml', import.meta.url), 'utf8')) as {
      'pre-commit'?: { jobs?: Array<{ name?: string, run?: string }> }
      'commit-msg'?: { jobs?: Array<{ name?: string, run?: string }> }
    }
    expect(lefthook['pre-commit']?.jobs?.some(job => job.name === 'staged-semantics' && job.run === 'node scripts/check-changeset-frontmatter.mjs --staged')).toBe(true)
    expect(lefthook['commit-msg']?.jobs?.some(job => job.name === 'final-staged-semantics' && job.run === 'node scripts/check-changeset-frontmatter.mjs --staged')).toBe(true)
  })
})
