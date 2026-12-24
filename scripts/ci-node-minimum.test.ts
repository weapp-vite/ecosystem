/* eslint-disable no-template-curly-in-string -- GitHub Actions 的冻结版本来源按字面量核验。 */
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
// eslint-disable-next-line e18e/ban-dependencies -- setup-node 使用 semver 选择缓存和发行版本，回归须保持相同范围语义。
import { inc, maxSatisfying, minVersion, satisfies } from 'semver'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { resolveNodeSelector } from '../.github/actions/setup-node/selector.mjs'

interface SetupStep {
  name?: string
  id?: string
  if?: string
  run?: string
  env?: Record<string, string>
  uses?: string
  with?: Record<string, unknown>
}

interface Workflow {
  jobs: Record<string, { steps?: SetupStep[] }>
}

function workflow(name: string): Workflow {
  return parse(readFileSync(new URL(`../.github/workflows/${name}`, import.meta.url), 'utf8')) as Workflow
}

function action(name: string) {
  return parse(readFileSync(new URL(`../.github/actions/${name}/action.yml`, import.meta.url), 'utf8')) as {
    inputs: Record<string, { default?: string }>
    outputs: Record<string, { value: string }>
    runs: { steps: SetupStep[] }
  }
}

const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { engines: { node: string } }
const engine = manifest.engines.node
const engineMinimums = engine.split(' || ').map((range) => {
  const minimum = minVersion(range)!
  return { major: String(minimum.major), minimum: minimum.version }
})
const fixedNodeVersion = readFileSync(new URL('../.node-version', import.meta.url), 'utf8').trim()
const preferredSelectors = engineMinimums.map(({ major }) => ({ major, selector: resolveNodeSelector(major).version }))

describe('ordinary CI Node setup before candidate installation', () => {
  it.each(preferredSelectors)('excludes an obsolete cached Node $major and retains latest-major lookup', ({ major, selector }) => {
    const preferredFloor = minVersion(selector)!
    expect(selector).toBe(`^${preferredFloor.version}`)
    expect(preferredFloor.major).toBe(Number(major))
    expect(satisfies(preferredFloor, engine)).toBe(true)
    if (major === fixedNodeVersion.split('.')[0]) {
      expect(preferredFloor.version).toBe(fixedNodeVersion)
    }
    let old = `${Number(major) - 1}.0.0`
    if (preferredFloor.patch > 0) {
      old = `${major}.${preferredFloor.minor}.${preferredFloor.patch - 1}`
    }
    else if (preferredFloor.minor > 0) {
      old = `${major}.${preferredFloor.minor - 1}.0`
    }
    const latest = inc(preferredFloor.version, 'patch')!
    expect(maxSatisfying([old], selector)).toBeNull()
    expect(maxSatisfying([old, preferredFloor.version, latest], selector)).toBe(latest)
    expect(satisfies(preferredFloor, selector)).toBe(true)
    expect(satisfies(`${Number(major) + 1}.0.0`, selector)).toBe(false)
    expect(resolveNodeSelector(major).checkLatest).toBe(true)
    expect(satisfies(latest, engine)).toBe(true)
  })

  it.each(engineMinimums)('preserves the independent exact $minimum lane', ({ minimum }) => {
    expect(resolveNodeSelector(minimum)).toEqual({ version: minimum, checkLatest: false })
  })

  it('keeps the default exact and independent from floating major resolution', () => {
    for (const requested of ['', 'default']) {
      expect(resolveNodeSelector(requested)).toEqual({ version: fixedNodeVersion, checkLatest: false })
    }
    expect(resolveNodeSelector(fixedNodeVersion)).toEqual({ version: fixedNodeVersion, checkLatest: false })
    expect(() => resolveNodeSelector('24\ncheck-latest=true')).toThrow('one line')
  })

  it('keeps floating majors independent when the default moves to another major', () => {
    for (const major of ['22', '24', '26']) {
      expect(minVersion(resolveNodeSelector(major, '28.0.0').version)!.major).toBe(Number(major))
    }
    expect(resolveNodeSelector('default', '28.0.0')).toEqual({ version: '28.0.0', checkLatest: false })
  })

  it('reads the fixed version from the action checkout rather than the measured working directory', () => {
    const root = mkdtempSync(join(tmpdir(), 'ci-node-selector-'))
    try {
      const actionDirectory = join(root, 'driver/.github/actions/setup-node')
      const measuredDirectory = join(root, 'head')
      mkdirSync(actionDirectory, { recursive: true })
      mkdirSync(measuredDirectory)
      cpSync(new URL('../.github/actions/setup-node/selector.mjs', import.meta.url), join(actionDirectory, 'selector.mjs'))
      cpSync(new URL('../.github/ci-toolchain.json', import.meta.url), join(root, 'driver/.github/ci-toolchain.json'))
      writeFileSync(join(root, 'driver/.node-version'), '24.99.0\n')
      writeFileSync(join(measuredDirectory, '.node-version'), '24.1.0\n')
      const output = join(root, 'output')
      execFileSync(process.execPath, [join(actionDirectory, 'selector.mjs')], {
        cwd: measuredDirectory,
        env: { ...process.env, CI_NODE_VERSION: 'default', GITHUB_OUTPUT: output },
      })
      expect(readFileSync(output, 'utf8')).toBe('node-version=24.99.0\ncheck-latest=false\n')
    }
    finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('shares the selector across both composites without workspace-relative nested action lookup', () => {
    const node = action('setup-node')
    const pnpm = action('setup-node-pnpm')
    const setup = (steps: SetupStep[]) => steps.find(step => step.uses?.startsWith('actions/setup-node@'))!
    expect(setup(node.runs.steps).uses).toBe(setup(pnpm.runs.steps).uses)
    for (const [definition, script] of [[node, 'selector.mjs'], [pnpm, '../setup-node/selector.mjs']] as const) {
      expect(definition.inputs['node-version']!.default).toBe('default')
      expect(definition.runs.steps.find(step => step.id === 'selector')).toMatchObject({
        env: { CI_NODE_VERSION: '${{ inputs.node-version }}' },
        run: `node "$GITHUB_ACTION_PATH/${script}"`,
      })
      expect(setup(definition.runs.steps).with).toMatchObject({
        'node-version': '${{ steps.selector.outputs.node-version }}',
        'check-latest': '${{ steps.selector.outputs.check-latest == \'true\' }}',
      })
      expect(definition.runs.steps.some(step => step.uses?.startsWith('./'))).toBe(false)
    }
    expect(node.runs.steps.some(step => /pnpm|GITHUB_ENV|install|Freeze/u.test(`${step.uses ?? ''} ${step.run ?? ''} ${step.name ?? ''}`))).toBe(false)
    expect(pnpm.inputs['freeze-toolchain']!.default).toBe('true')
    expect(node.outputs['node-version']!.value).toBe('${{ steps.setup.outputs.node-version }}')
    expect(pnpm.outputs['node-version']!.value).toBe('${{ steps.toolchain.outputs.node-version }}')
    expect(pnpm.runs.steps.find(step => step.name === 'Freeze actual toolchain identity')!.if).toBe('inputs.freeze-toolchain == \'true\'')
    expect(pnpm.runs.steps.find(step => step.uses?.startsWith('pnpm/action-setup@'))!.with).toEqual({ package_json_file: '${{ inputs.package-json-file }}' })
  })

  it('allows external setup only at explicit checkout-free boundaries', () => {
    const external = new Set(['release-intent-auto.yml'])
    let pnpmReferences = 0
    for (const name of readdirSync(new URL('../.github/workflows', import.meta.url)).filter(file => file.endsWith('.yml'))) {
      for (const [jobName, job] of Object.entries(workflow(name).jobs)) {
        for (const step of job.steps ?? []) {
          if (step.uses?.startsWith('pnpm/action-setup@')) {
            pnpmReferences++
          }
          if (!step.uses?.startsWith('actions/setup-node@') || external.has(name)) {
            continue
          }
          expect(`${name}/${jobName}`).toBe('release.yml/release')
          const minimum = minVersion(String(step.with?.['node-version']))!
          expect(satisfies(minimum, engine)).toBe(true)
        }
      }
    }
    expect(pnpmReferences).toBe(0)
  })
})
