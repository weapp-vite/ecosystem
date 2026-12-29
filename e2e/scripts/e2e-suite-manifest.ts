import type { SuiteTask } from './suiteRunner'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { resolveVerificationTopology, topologyEnvironment } from '../../scripts/verification/topology.ts'
import { E2E_TARGET_FILE_ENV } from '../utils/vitestTargetFile'

const ROOT = path.resolve(import.meta.dirname, '..')
const CI_CONFIG_PATH = path.resolve(ROOT, 'vitest.e2e.ci.config.ts')
const DEVTOOLS_CONFIG_PATH = path.resolve(ROOT, 'vitest.e2e.devtools.config.ts')
const HEADLESS_CONFIG_PATH = path.resolve(ROOT, 'vitest.e2e.headless.config.ts')
const DOM_ACCEPTANCE_ENV = 'WEAPP_VITE_E2E_DOM_ACCEPTANCE'
const RUNTIME_PROVIDER_ENV = 'WEAPP_VITE_E2E_RUNTIME_PROVIDER'

export const SKIP_CI_HMR_GUARD_ENV = 'WEAPP_VITE_E2E_CI_SKIP_HMR_GUARD'

export interface SuiteTaskFactoryOptions {
  skipDiskBackedDevProbe?: boolean
}

type SuiteFactory = (options?: SuiteTaskFactoryOptions) => SuiteTask[] | Promise<SuiteTask[]>

export interface E2ESuiteDefinition {
  description: string
  name: string
  tasks: SuiteFactory
}

export interface E2ETaskShardOptions {
  index: number
  total: number
}

function toPosixPath(filePath: string) {
  return filePath.replaceAll('\\', '/')
}

function toRelativeLabel(filePath: string) {
  return toPosixPath(path.relative(ROOT, filePath))
}

/** 收集生态仓自有 e2e 测试；核心仓测试仍由子模块内的原仓套件负责。 */
function discoverSuiteTests(directory: string) {
  const absolute = path.resolve(ROOT, directory)
  if (!fs.existsSync(absolute)) {
    return []
  }
  return fs.readdirSync(absolute, { withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.endsWith('.test.ts'))
    .map(entry => path.resolve(absolute, entry.name))
    .sort()
}

function resolveTaskWeight(label: string) {
  const configured = process.env.WEAPP_VITE_E2E_TASK_DURATIONS
  if (configured) {
    try {
      const durations = JSON.parse(configured) as Record<string, unknown>
      const duration = durations[label]
      if (typeof duration === 'number' && Number.isFinite(duration) && duration > 0) {
        return duration
      }
    }
    catch {
      // 使用稳定的类别权重作为无效历史数据的回退。
    }
  }

  if (label.includes('.e2e.') || label.includes('.integration.')) {
    return 5
  }
  if (label.includes('platform') || label.includes('template')) {
    return 4
  }
  return 2
}

/** 按历史耗时优先的确定性 LPT 算法划分任务，保证 shard 间不重叠。 */
export function partitionE2ETasks<T extends { label: string }>(tasks: T[], options: E2ETaskShardOptions) {
  const { index, total } = options
  if (!Number.isInteger(index) || !Number.isInteger(total) || total < 1 || index < 0 || index >= total) {
    throw new Error(`Invalid e2e shard: index=${index}, total=${total}`)
  }
  const buckets = Array.from({ length: total }, () => ({ load: 0, tasks: [] as T[] }))
  const weightedTasks = tasks
    .map((task, taskIndex) => ({ task, taskIndex, weight: resolveTaskWeight(task.label) }))
    .sort((left, right) => right.weight - left.weight || left.taskIndex - right.taskIndex)

  for (const entry of weightedTasks) {
    let targetIndex = 0
    for (let bucketIndex = 1; bucketIndex < buckets.length; bucketIndex += 1) {
      if (buckets[bucketIndex].load < buckets[targetIndex].load) {
        targetIndex = bucketIndex
      }
    }
    buckets[targetIndex].tasks.push(entry.task)
    buckets[targetIndex].load += entry.weight
  }

  return buckets[index].tasks.sort((left, right) => tasks.indexOf(left) - tasks.indexOf(right))
}

function createVitestTask(configPath: string, filePath: string, label = toRelativeLabel(filePath)): SuiteTask {
  const targetFile = toRelativeLabel(filePath)
  return {
    label,
    ...(label === targetFile ? {} : { acceptanceSource: targetFile }),
    command: 'pnpm',
    args: ['vitest', 'run', '-c', configPath],
    env: {
      [E2E_TARGET_FILE_ENV]: targetFile,
    },
  }
}

function createHeadlessVitestTask(configPath: string, filePath: string, label = toRelativeLabel(filePath)): SuiteTask {
  const targetFile = toRelativeLabel(filePath)
  return {
    label,
    command: 'pnpm',
    args: ['vitest', 'run', '-c', configPath],
    env: {
      [E2E_TARGET_FILE_ENV]: targetFile,
      [RUNTIME_PROVIDER_ENV]: 'headless',
    },
  }
}

function ciTestTasks() {
  return discoverSuiteTests('ci').map(filePath => createVitestTask(CI_CONFIG_PATH, filePath))
}

function ideTestTasks() {
  return discoverSuiteTests('ide').map(filePath => createVitestTask(DEVTOOLS_CONFIG_PATH, filePath))
}

function ideHeadlessTestTasks() {
  return discoverSuiteTests('ide').map(filePath => createHeadlessVitestTask(HEADLESS_CONFIG_PATH, filePath))
}

function ideDomHeadlessTestTasks() {
  return ideHeadlessTestTasks().map(task => ({
    ...task,
    env: { ...task.env, [DOM_ACCEPTANCE_ENV]: '1' },
  }))
}

export function getDiminaTasks(): SuiteTask[] {
  return []
}

export function getWebTasks(): SuiteTask[] {
  return []
}

export function getBunTasks(): SuiteTask[] {
  return []
}

export async function getCiTasks(_options: SuiteTaskFactoryOptions = {}) {
  return ciTestTasks()
}

export async function getCiPrTasks(options: SuiteTaskFactoryOptions = {}) {
  return await getCiTasks(options)
}

export async function getCiFullTasks(options: SuiteTaskFactoryOptions = {}) {
  return await getCiTasks(options)
}

export function getIdeExhaustiveTasks(_options: SuiteTaskFactoryOptions = {}) {
  return ideTestTasks()
}

export function getIdeTasks() {
  return ideTestTasks()
}

export function getIdeGateTasks() {
  return ideTestTasks()
}

export function getIdeSmokeTasks() {
  return ideTestTasks()
}

export function getIdeHeadlessSmokeTasks() {
  return ideHeadlessTestTasks()
}

export function getIdeHeadlessGateTasks() {
  return ideHeadlessTestTasks()
}

export function getIdeHeadlessTasks() {
  return ideHeadlessTestTasks()
}

export function getIdeGithubIssuesTasks(): SuiteTask[] {
  return []
}

export function getIdeWevuFeaturesTasks(): SuiteTask[] {
  return []
}

export function getIdeTemplatesTasks(): SuiteTask[] {
  return []
}

export function getIdeWevuJsxTasks(): SuiteTask[] {
  return []
}

export function getIdeChunkModesTasks(): SuiteTask[] {
  return []
}

export function getIdeComponentLibraryTasks(_options: SuiteTaskFactoryOptions = {}): SuiteTask[] {
  return []
}

export function getIdeComponentLibraryVisualTasks(_options: SuiteTaskFactoryOptions = {}): SuiteTask[] {
  return []
}

export function getIdeComponentLibraryVisualFullTasks(_options: SuiteTaskFactoryOptions = {}): SuiteTask[] {
  return []
}

export function getHmrBuildTasks(): SuiteTask[] {
  return []
}

export function getHmrIdeTasks(): SuiteTask[] {
  return []
}

export function getHmrHeadlessTasks(): SuiteTask[] {
  return []
}

export function getHmrClassicBuildTasks(): SuiteTask[] {
  return []
}

export function getHmrClassicIdeTasks(): SuiteTask[] {
  return []
}

export function getHmrClassicHeadlessTasks(): SuiteTask[] {
  return []
}

export function getIdeClassicExhaustiveTasks(options: SuiteTaskFactoryOptions = {}) {
  return getIdeExhaustiveTasks(options)
}

export async function getCiClassicTasks(options: SuiteTaskFactoryOptions = {}) {
  return await getCiFullTasks(options)
}

export async function getCiNonHmrClassicTasks(options: SuiteTaskFactoryOptions = {}) {
  return await getCiFullTasks(options)
}

export async function getCiPrClassicTasks(options: SuiteTaskFactoryOptions = {}) {
  return await getCiPrTasks(options)
}

export function getHmrRegressionTasks(): SuiteTask[] {
  return []
}

function getIdeDomHeadlessTasks() {
  return ideDomHeadlessTestTasks()
}

export function getFullTasks() {
  return [
    {
      label: 'e2e:ci',
      command: 'node',
      args: ['--import', 'tsx', path.resolve(ROOT, 'scripts', 'run-e2e-suite.ts'), 'ci'],
    },
    {
      label: 'e2e:ide',
      command: 'node',
      args: ['--import', 'tsx', path.resolve(ROOT, 'scripts', 'run-e2e-suite.ts'), 'ide-smoke'],
    },
  ] satisfies SuiteTask[]
}

export function getFullRegressionTasks() {
  return [
    {
      label: 'e2e:ci',
      command: 'node',
      args: ['--import', 'tsx', path.resolve(ROOT, 'scripts', 'run-e2e-suite.ts'), 'ci'],
    },
    {
      label: 'e2e:ide:full',
      command: 'node',
      args: ['--import', 'tsx', path.resolve(ROOT, 'scripts', 'run-sleep-inhibited-e2e-suite.ts'), 'ide-full'],
    },
  ] satisfies SuiteTask[]
}

export const E2E_SUITES: Record<string, E2ESuiteDefinition> = {
  'ci': {
    name: 'ci',
    description: '生态仓 miniapp 集成测试基线',
    tasks: getCiTasks,
  },
  'ci:classic': {
    name: 'ci:classic',
    description: '生态仓 miniapp 集成测试基线（classic 别名）',
    tasks: getCiClassicTasks,
  },
  'ci-full:classic': {
    name: 'ci-full:classic',
    description: '生态仓完整 CI 基线（classic 别名）',
    tasks: getCiNonHmrClassicTasks,
  },
  'ci-non-hmr:classic': {
    name: 'ci-non-hmr:classic',
    description: '生态仓非 HMR CI 基线',
    tasks: getCiNonHmrClassicTasks,
  },
  'ci-pr:classic': {
    name: 'ci-pr:classic',
    description: '生态仓 PR CI 基线（classic 别名）',
    tasks: getCiPrClassicTasks,
  },
  'ci-pr': {
    name: 'ci-pr',
    description: '生态仓 PR 集成测试基线',
    tasks: getCiPrTasks,
  },
  'ci-full': {
    name: 'ci-full',
    description: '生态仓完整集成测试套件',
    tasks: getCiFullTasks,
  },
  'ide': {
    name: 'ide',
    description: 'ide-smoke 别名，默认更快的 IDE 循环',
    tasks: getIdeSmokeTasks,
  },
  'ide-smoke': {
    name: 'ide-smoke',
    description: '生态仓示例应用的 IDE 冒烟套件',
    tasks: getIdeSmokeTasks,
  },
  'ide-gate': {
    name: 'ide-gate',
    description: '生态仓示例应用的 IDE 门禁套件',
    tasks: getIdeGateTasks,
  },
  'ide-full': {
    name: 'ide-full',
    description: '生态仓示例应用的完整 IDE 套件',
    tasks: getIdeTasks,
  },
  'ide-full:classic': {
    name: 'ide-full:classic',
    description: '生态仓示例应用的完整 IDE 套件（classic 别名）',
    tasks: getIdeTasks,
  },
  'ide-full:exhaustive': {
    name: 'ide-full:exhaustive',
    description: '生态仓示例应用的穷举 IDE 套件',
    tasks: getIdeExhaustiveTasks,
  },
  'ide-full:exhaustive:classic': {
    name: 'ide-full:exhaustive:classic',
    description: '生态仓示例应用的穷举 IDE 套件（classic 别名）',
    tasks: getIdeClassicExhaustiveTasks,
  },
  'ide-headless-smoke': {
    name: 'ide-headless-smoke',
    description: '生态仓示例应用的 headless 冒烟套件',
    tasks: getIdeHeadlessSmokeTasks,
  },
  'ide-headless-gate': {
    name: 'ide-headless-gate',
    description: '生态仓示例应用的 headless 门禁套件',
    tasks: getIdeHeadlessGateTasks,
  },
  'ide-headless-full': {
    name: 'ide-headless-full',
    description: '生态仓示例应用的 headless 完整套件',
    tasks: getIdeHeadlessTasks,
  },
  'ide-headless-full:classic': {
    name: 'ide-headless-full:classic',
    description: '生态仓示例应用的 headless 完整套件（classic 别名）',
    tasks: getIdeHeadlessTasks,
  },
  'ide-dom-headless': {
    name: 'ide-dom-headless',
    description: '生态仓示例应用的严格 DOM 验收套件',
    tasks: getIdeDomHeadlessTasks,
  },
  'ide-dom-headless:classic': {
    name: 'ide-dom-headless:classic',
    description: '生态仓示例应用的严格 DOM 验收套件（classic 别名）',
    tasks: getIdeDomHeadlessTasks,
  },
  'bun': {
    name: 'bun',
    description: '核心仓 Bun CLI 套件占位（生态仓无 Bun 用例）',
    tasks: getBunTasks,
  },
  'web': {
    name: 'web',
    description: '核心仓 Web 运行时套件占位（生态仓无 Web 用例）',
    tasks: getWebTasks,
  },
  'full': {
    name: 'full',
    description: '默认回归入口：ci + ide smoke',
    tasks: getFullTasks,
  },
  'full-regression': {
    name: 'full-regression',
    description: '完整回归入口：ci + ide full',
    tasks: getFullRegressionTasks,
  },
}

export async function listE2ESuites() {
  return await Promise.all(Object.values(E2E_SUITES).map(async (suite) => {
    const tasks = await suite.tasks({ skipDiskBackedDevProbe: true })
    return {
      name: suite.name,
      description: suite.description,
      taskCount: tasks.length,
      labels: tasks.map(task => task.label),
    }
  }))
}

export async function getSuiteTasks(mode: string, options: SuiteTaskFactoryOptions = {}) {
  const topology = resolveVerificationTopology()
  const tasks = await E2E_SUITES[mode]?.tasks(options) ?? []
  return tasks.map(task => ({ ...task, env: { ...task.env, ...topologyEnvironment(topology) } }))
}
