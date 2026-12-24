import path from 'node:path'
import process from 'node:process'
import { configDefaults, defineConfig } from 'vitest/config'
import { excludedE2ETestPatterns } from '../weapp-vite/scripts/e2eProjectScope.ts'
import { localReporters, localTestPolicy } from '../weapp-vite/scripts/verificationBenchmark/localReporterConfig.mjs'
import { DEV_PROCESS_CLEANUP_HOOK_TIMEOUT_MS } from './utils/devProcessCleanup/shutdown.ts'
import { ensureIdeWarningReportEnv } from './utils/ideWarningReport.ts'
import { resolveE2EMaxWorkers } from './utils/max-workers.ts'
import { resolveVitestIncludePatterns } from './utils/vitestTargetFile.ts'

if (!process.env.WEAPP_VITE_E2E_RUNTIME_PROVIDER?.trim()) {
  process.env.WEAPP_VITE_E2E_RUNTIME_PROVIDER = 'headless'
}

ensureIdeWarningReportEnv()

const DOM_SETUP_FILE = path.resolve(import.meta.dirname, './vitest.e2e.dom.setup.ts')
const DOM_REPORTER = path.resolve(import.meta.dirname, './scripts/domAcceptanceReport/reporter.ts')

export default defineConfig({
  test: {
    exclude: [...configDefaults.exclude, ...excludedE2ETestPatterns()],
    // 与真实 IDE 使用相同的完整 case 名称，避免验收清单身份漂移。
    taskTitleValueFormatTruncate: Number.POSITIVE_INFINITY,
    include: resolveVitestIncludePatterns(import.meta.dirname, [
      path.resolve(import.meta.dirname, './ide/**/*.test.ts'),
    ]),
    testTimeout: 36_000_000,
    hookTimeout: DEV_PROCESS_CLEANUP_HOOK_TIMEOUT_MS,
    globals: true,
    pool: 'threads',
    maxWorkers: resolveE2EMaxWorkers(),
    fileParallelism: false,
    globalSetup: [path.resolve(import.meta.dirname, 'vitest.e2e.machine.global-setup.ts')],
    setupFiles: [path.resolve(import.meta.dirname, './vitest.e2e.dev-process.setup.ts'), DOM_SETUP_FILE],
    reporters: localReporters(['default', DOM_REPORTER]),
    ...localTestPolicy(),
  },
})
