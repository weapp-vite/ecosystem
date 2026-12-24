import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import YAML from 'yaml'
import { DEV_PROCESS_CLEANUP_HOOK_TIMEOUT_MS } from './e2e/utils/devProcessCleanup/shutdown.ts'

const ROOT_DIR = path.dirname(fileURLToPath(new URL(import.meta.url)))
const WORKSPACE_FILE = path.resolve(ROOT_DIR, 'pnpm-workspace.yaml')
const CONFIG_FILENAMES = [
  'vitest.config.ts',
  'vitest.config.mts',
  'vitest.config.cts',
  'vitest.config.js',
  'vitest.config.cjs',
  'vitest.config.mjs',
] as const
const WINDOWS_PATH_SEPARATOR_RE = /\\/g
const LEADING_DOT_SLASH_RE = /^\.\//
const GLOB_META_RE = /[*?[{]/
const TRAILING_SLASH_RE = /\/+$/

function extractBaseDirFromGlob(pattern: string): string | null {
  if (!pattern) {
    return null
  }

  const normalized = pattern
    .replace(WINDOWS_PATH_SEPARATOR_RE, '/')
    .replace(LEADING_DOT_SLASH_RE, '')
  const globIndex = normalized.search(GLOB_META_RE)
  const base = globIndex === -1
    ? normalized
    : normalized.slice(0, globIndex)

  const cleaned = base.replace(TRAILING_SLASH_RE, '')
  return cleaned || null
}

function loadProjectRootsFromWorkspace(): string[] {
  if (!fs.existsSync(WORKSPACE_FILE)) {
    return []
  }

  try {
    const workspaceContent = fs.readFileSync(WORKSPACE_FILE, 'utf8')
    const workspace = YAML.parse(workspaceContent) ?? {}
    const packages: unknown[] = Array.isArray(workspace.packages) ? workspace.packages : []
    const roots = packages
      .map(entry => typeof entry === 'string' ? entry.trim() : '')
      .filter(entry => entry && !entry.startsWith('!'))
      .map(extractBaseDirFromGlob)
      .filter((entry): entry is string => Boolean(entry))

    return roots.length ? Array.from(new Set(roots)) : []
  }
  catch (error) {
    console.warn('[vitest] Failed to parse pnpm-workspace.yaml, no project roots will be used.', error)
    return []
  }
}

const PROJECT_ROOTS = loadProjectRootsFromWorkspace()
const COVERAGE_TEMP_DIR = path.resolve(ROOT_DIR, 'coverage/.tmp')
const DEFAULT_WORKSPACE_MAX_WORKERS = '50%'
const workspaceMaxWorkers = process.env.WEAPP_VITE_TEST_MAX_WORKERS?.trim() || DEFAULT_WORKSPACE_MAX_WORKERS

if (!PROJECT_ROOTS.length) {
  console.warn('[vitest] No project roots detected. Check pnpm-workspace.yaml to define workspace packages.')
}

fs.mkdirSync(COVERAGE_TEMP_DIR, { recursive: true })

function findConfig(basePath: string): string | null {
  for (const filename of CONFIG_FILENAMES) {
    const candidate = path.join(basePath, filename)
    if (fs.existsSync(candidate)) {
      return candidate
    }
  }
  return null
}

function resolveProjects(): string[] {
  const projects: string[] = []

  for (const folder of PROJECT_ROOTS) {
    // 子模块内包的测试由原仓 CI 负责，生态仓根部只运行自有项目。
    if (folder === 'weapp-vite' || folder.startsWith('weapp-vite/')) {
      continue
    }

    const rootPath = path.resolve(ROOT_DIR, folder)
    if (!fs.existsSync(rootPath)) {
      continue
    }

    const rootConfig = findConfig(rootPath)
    if (rootConfig) {
      projects.push(rootConfig)
    }

    const entries = fs.readdirSync(rootPath, { withFileTypes: true })
    for (const entry of entries) {
      if (!entry.isDirectory()) {
        continue
      }

      const projectDir = path.join(rootPath, entry.name)
      const configPath = findConfig(projectDir)
      if (configPath) {
        projects.push(configPath)
      }
    }
  }

  const scriptsConfig = path.resolve(ROOT_DIR, 'scripts/vitest.config.mjs')
  if (fs.existsSync(scriptsConfig)) {
    projects.push(scriptsConfig)
  }

  return projects
}

const projects = [
  {
    extends: false,
    test: {
      name: 'e2e-hmr-infra',
      // 冷启动外部工具在普通项目和串行构建结束后独占执行，不与其他项目争用预算。
      sequence: { groupOrder: 300 },
      maxWorkers: 1,
      fileParallelism: false,
      // 此项目仅验证模拟会话与 runner 基础设施；不能向其他单测项目传播真实 IDE 日志。
      globalSetup: [path.resolve(ROOT_DIR, 'e2e/vitest.e2e.machine-lease.global-setup.ts')],
      setupFiles: [path.resolve(ROOT_DIR, 'e2e/vitest.e2e.dev-process.setup.ts')],
      // 真实子进程和冷身份检查分多阶段执行；保留各查询自己的预算，避免外层默认超时截断收尾。
      testTimeout: 60_000,
      hookTimeout: DEV_PROCESS_CLEANUP_HOOK_TIMEOUT_MS,
      include: [
        'e2e/scripts/domAcceptanceReport/**/*.test.ts',
        'e2e/scripts/hmrAcceptance/**/*.test.ts',
        'e2e/scripts/suiteRunner/**/*.test.ts',
        'e2e/utils/devtoolsTaskResources/nativeInventory/**/*.test.ts',
        'e2e/utils/templateAcceptance/**/*.test.ts',
      ],
      exclude: ['**/node_modules/**', '**/.git/**'],
    },
  },
  ...resolveProjects(),
]

export default defineConfig(() => {
  return {
    test: {
      maxWorkers: workspaceMaxWorkers,
      projects,
      sharedViteServer: false,
      coverage: {
        enabled: false,
      },
      forceRerunTriggers: [
        '**/{vitest,vite}.config.*/**',
      ],
    },
  }
})
