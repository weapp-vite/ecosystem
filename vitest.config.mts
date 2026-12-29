import type { OxcOptions, Plugin } from 'vite'
import type { TestProjectInlineConfiguration } from 'vitest/config'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import YAML from 'yaml'
import { DEV_PROCESS_CLEANUP_HOOK_TIMEOUT_MS } from './e2e/utils/devProcessCleanup/shutdown.ts'
import { localReporters, localTestPolicy } from './scripts/verification/localReporterConfig.mjs'
import { REPOSITORY_SUBPROCESS_TEST_FILES, ROOT_REPOSITORY_TEST_GLOBS } from './scripts/verification/toolTests.ts'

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

  return projects
}

// Vite 的类型省略 tsconfig，但非 bundled 转换仍将它传给 Rolldown，需保留原有禁用行为。
const repositoryScriptTransform: OxcOptions & { tsconfig: false } = { tsconfig: false }

const repositoryScriptProject = {
  extends: false,
  // 脚本项目只剥离类型，不加载 workspace 的应用 solution references。
  oxc: repositoryScriptTransform,
  plugins: [{
    name: 'repo-scripts:published-node-conditions',
    config: {
      order: 'post',
      handler(config) {
        // 工具脚本沿用原生 Node 的发布入口，避免 development 条件选择依赖包中的未编译源码。
        config.environments ??= {}
        config.environments.ssr ??= {}
        config.environments.ssr.resolve ??= {}
        config.environments.ssr.resolve.conditions = ['node']
      },
    },
  } satisfies Plugin],
  // 只限制测试发现范围；保留 Vite 默认转换，让跨目录导入的 TypeScript 依赖同样完成类型剥离。
  test: {
    name: 'repo-scripts',
    setupFiles: [path.resolve(ROOT_DIR, 'e2e/vitest.e2e.dev-process.setup.ts')],
    hookTimeout: DEV_PROCESS_CLEANUP_HOOK_TIMEOUT_MS,
    include: ROOT_REPOSITORY_TEST_GLOBS,
    testTimeout: 30_000,
    exclude: ['**/node_modules/**', '**/.git/**', ...REPOSITORY_SUBPROCESS_TEST_FILES],
  },
} satisfies TestProjectInlineConfiguration

const projects = [
  repositoryScriptProject,
  {
    ...repositoryScriptProject,
    test: {
      ...repositoryScriptProject.test,
      name: 'repo-scripts-subprocess',
      include: REPOSITORY_SUBPROCESS_TEST_FILES.filter(file => fs.existsSync(path.resolve(ROOT_DIR, file))),
      exclude: ['**/node_modules/**', '**/.git/**'],
      sequence: { groupOrder: 200 },
      maxWorkers: 1,
      fileParallelism: false,
    },
  },
  {
    extends: false,
    test: {
      name: 'e2e-hmr-infra',
      sequence: { groupOrder: 300 },
      maxWorkers: 1,
      fileParallelism: false,
      globalSetup: [path.resolve(ROOT_DIR, 'e2e/vitest.e2e.machine-lease.global-setup.ts')],
      setupFiles: [path.resolve(ROOT_DIR, 'e2e/vitest.e2e.dev-process.setup.ts')],
      testTimeout: 60_000,
      hookTimeout: DEV_PROCESS_CLEANUP_HOOK_TIMEOUT_MS,
      include: [
        'e2e/scripts/domAcceptanceReport/**/*.test.ts',
        'e2e/scripts/suiteRunner/**/*.test.ts',
        'e2e/utils/devtoolsTaskResources/index.test.ts',
        'e2e/utils/devtoolsTaskResources/budget.test.ts',
        'e2e/utils/devtoolsTaskResources/nativeInventory/**/*.test.ts',
        'e2e/utils/templateAcceptance/**/*.test.ts',
      ].filter(pattern => fs.globSync(pattern, { cwd: ROOT_DIR }).length > 0),
      exclude: ['**/node_modules/**', '**/.git/**'],
    },
  },
  ...resolveProjects(),
]

export default defineConfig(() => {
  return {
    test: {
      maxWorkers: workspaceMaxWorkers,
      reporters: localReporters(),
      ...localTestPolicy(),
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
