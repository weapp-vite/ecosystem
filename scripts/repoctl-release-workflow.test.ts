/* eslint-disable no-template-curly-in-string -- GitHub Actions 表达式按字面量核验。 */
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createJiti } from 'jiti'
import { it } from 'vitest'
import { parse } from 'yaml'

interface WorkflowStep {
  id?: string
  name?: string
  if?: string
  uses?: string
  env?: Record<string, unknown>
  with?: Record<string, unknown>
  run?: string
}

interface Workflow {
  env?: Record<string, unknown>
  concurrency?: Record<string, unknown>
  jobs?: Record<string, {
    'if'?: string
    'needs'?: string | string[]
    'environment'?: unknown
    'permissions'?: Record<string, unknown>
    'runs-on'?: string
    'timeout-minutes'?: number
    'env'?: Record<string, unknown>
    'steps'?: WorkflowStep[]
    'uses'?: string
    'with'?: Record<string, unknown>
    'secrets'?: Record<string, unknown>
  }>
}

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function githubExpression(expression: string) {
  return `\${{ ${expression} }}`
}

async function readWorkflow(name: string) {
  const content = await fs.readFile(path.join(rootDir, '.github/workflows', name), 'utf8')
  return { content, workflow: parse(content) as Workflow }
}

it('keeps the repoctl-managed release workflow aligned with the ecosystem contract', async () => {
  const { content, workflow } = await readWorkflow('release.yml')
  const job = workflow.jobs?.release
  const steps = job?.steps ?? []
  const checkout = steps.find(step => step.uses?.startsWith('actions/checkout@'))
  const setup = steps.find(step => step.uses === './.github/actions/setup-node-pnpm')

  assert.equal(workflow.concurrency?.group, 'release-${{ github.ref }}')
  assert.equal(workflow.concurrency?.['cancel-in-progress'], false)
  assert.equal(workflow.env?.LEFTHOOK, 0)
  assert.equal(workflow.env?.NPM_CONFIG_PROVENANCE, true)
  assert.equal(workflow.env?.npm_config_registry, 'https://registry.npmjs.org')
  assert.equal(job?.if, githubExpression(`github.repository == 'weapp-vite/ecosystem'`))
  assert.equal(job?.['runs-on'], 'ubuntu-latest')
  assert.equal(job?.['timeout-minutes'], 120)
  assert.equal(checkout?.with?.['fetch-depth'], 0)
  assert.equal(checkout?.with?.submodules, 'recursive')
  assert.equal(checkout?.with?.token, githubExpression('github.token'))
  assert.deepEqual(setup?.with, {
    'node-version': '24',
    'install-dependencies': 'false',
    'freeze-toolchain': 'false',
    'registry-url': 'https://registry.npmjs.org',
  })

  const recovery = steps.find(step => step.name === 'Validate release recovery inputs')
  assert.equal(recovery?.run, 'node .github/scripts/release-recovery-inputs.mjs')
  assert.ok(steps.indexOf(recovery!) > steps.indexOf(setup!))
  assert.ok(steps.indexOf(recovery!) < steps.findIndex(step => step.name === 'Install npm with trusted publishing support'))
  assert.ok(steps.indexOf(recovery!) < steps.findIndex(step => step.name === 'Install Dependencies'))

  assert.equal(steps.find(step => step.name === 'Install npm with trusted publishing support')?.run, 'npm install --global npm@11.16.0 --registry=https://registry.npmjs.org')
  assert.equal(steps.find(step => step.name === 'Install Dependencies')?.run, 'pnpm install --frozen-lockfile')
  assert.equal(steps.find(step => step.name === 'Run release')?.run, 'pnpm exec repo release ci')

  const preserve = steps.find(step => step.name === 'Preserve release progress')
  assert.equal(preserve?.if, 'always()')
  assert.match(preserve?.uses ?? '', /^actions\/upload-artifact@[\da-f]{40}$/)
  assert.deepEqual(String(preserve?.with?.path).trim().split(/\r?\n/), [
    'pnpm-publish-summary.json',
    'repoctl-publish-progress.json',
    'repoctl-release-progress.json',
    'repoctl-ci-progress.json',
  ])
  assert.equal(preserve?.with?.['if-no-files-found'], 'ignore')
  assert.equal(preserve?.with?.['retention-days'], 14)
  assert.equal(preserve?.with?.overwrite, true)

  assert.doesNotMatch(content, /REPOCTL_APP_|REPOCTL_RELEASE_TOKEN|CHANGESETS_RELEASE_TOKEN|create-github-app-token/)
  assert.equal(job?.env?.REPO_RELEASE_MODE, githubExpression(`inputs.mode || 'auto'`))
  assert.equal(job?.env?.REPO_RELEASE_PACKAGE, githubExpression('inputs.package'))
  assert.equal(job?.env?.REPO_RELEASE_VERSION, githubExpression('inputs.version'))
  assert.equal(job?.env?.REPO_RELEASE_DRY_RUN, githubExpression('inputs.dry-run'))
  assert.equal(job?.env?.REPO_RELEASE_RECOVERY_SOURCE_SHA, githubExpression('inputs.source-sha'))

  const repoctlConfig = await createJiti(import.meta.url).import<typeof import('../repoctl.config').default>('../repoctl.config.ts', { default: true })
  assert.deepEqual(repoctlConfig.commands.release.qualityScripts, [
    'typecheck',
    'test:release',
    'test:ci',
    'check:changeset:frontmatter',
    'check:publishable-workspace-changeset',
    'check:publishable-workspace-dependency-protocols',
    'check:e2e-ide-shared-launch',
    'lint',
    'lint:style',
    'check:packages',
    'build',
    'check:packages:artifacts',
    'typecheck:e2e',
    'test:types',
    'test',
    'e2e:ci',
  ])
})

it('keeps automatic changeset planning behind the protected approval environment', async () => {
  const { content, workflow } = await readWorkflow('release-intent-auto.yml')
  assert.equal(workflow.env?.REPOCTL_POLICY_PATH, '.github/repoctl-auto-changeset.json')
  assert.equal(workflow.env?.REPOCTL_WORKFLOW_PATH, '.github/workflows/release-intent-auto.yml')
  assert.equal(workflow.env?.REPOCTL_ENVIRONMENT, 'pr-ci-approval')
  assert.equal(workflow.concurrency?.group, 'repoctl-auto-changeset-${{ inputs.pullRequest }}')

  const plan = workflow.jobs?.plan
  const apply = workflow.jobs?.apply
  assert.equal(workflow.jobs?.toolchain?.uses, './.github/workflows/reusable-repoctl-toolchain.yml')
  assert.equal(plan?.environment, 'pr-ci-approval')
  assert.equal(apply?.environment, 'pr-ci-approval')
  assert.equal(apply?.permissions?.contents, 'write')
  assert.equal(plan?.permissions?.contents, 'read')
  assert.ok(plan?.steps?.some(step => step.uses?.startsWith('actions/setup-node@')))
  assert.ok(plan?.steps?.some(step => step.run?.includes('npm install --prefix "$RUNNER_TEMP/repoctl-tools"')))
  assert.ok(plan?.steps?.some(step => step.run?.includes('release auto-changeset') && step.run.includes('--out "$RUNNER_TEMP/auto-changeset-plan.json"')))
  assert.ok(plan?.steps?.some(step => step.uses?.startsWith('actions/upload-artifact@')))
  assert.ok(apply?.steps?.some(step => step.uses?.startsWith('actions/download-artifact@')))
  assert.ok(apply?.steps?.some(step => step.run?.includes('--apply --expected') && step.run.includes('--environment "$REPOCTL_ENVIRONMENT"')))
  assert.doesNotMatch(content, /pull_request_target|github\.event\.pull_request/)
})

it('keeps repoctl toolchain resolution pinned to the root manifest versions', async () => {
  const { workflow } = await readWorkflow('reusable-repoctl-toolchain.yml')
  const steps = workflow.jobs?.resolve?.steps ?? []
  const checkout = steps.find(step => step.uses?.startsWith('actions/checkout@'))
  assert.equal(checkout?.with?.['sparse-checkout'], 'package.json')
  assert.equal(checkout?.with?.['sparse-checkout-cone-mode'], false)
  assert.equal(checkout?.with?.['persist-credentials'], false)
  const script = steps.find(step => step.id === 'versions')?.run ?? ''
  assert.match(script, /packageManager/)
  assert.match(script, /devDependencies\?\.repoctl/)
  assert.match(script, /repoctl_version=.*pnpm_version=/)
})

it('keeps Renovate grouped, automerged and semantic, with automatic changeset coverage', async () => {
  const renovate = JSON.parse(await fs.readFile(path.join(rootDir, 'renovate.json'), 'utf8')) as Record<string, unknown>
  assert.deepEqual(renovate.extends, [
    'config:recommended',
    'group:allNonMajor',
    ':semanticCommitTypeAll(chore)',
  ])
  assert.equal(renovate.automerge, true)
  assert.equal(renovate.automergeType, 'pr')
  assert.equal(renovate.rangeStrategy, 'bump')
  assert.deepEqual(renovate.ignoreDeps, ['node'])
})
