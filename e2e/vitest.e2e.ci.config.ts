import path from 'node:path'
import { configDefaults, defineConfig } from 'vitest/config'
import { excludedE2ETestPatterns } from '../weapp-vite/scripts/e2eProjectScope.ts'
import { localReporters, localTestPolicy } from '../weapp-vite/scripts/verificationBenchmark/localReporterConfig.mjs'
import { DEV_PROCESS_CLEANUP_HOOK_TIMEOUT_MS } from './utils/devProcessCleanup/shutdown.ts'
import { resolveE2EMaxWorkers } from './utils/max-workers.ts'
import { resolveVitestIncludePatterns } from './utils/vitestTargetFile.ts'

const CI_TEST_GLOB = path.resolve(import.meta.dirname, './ci/**/*.test.ts').replaceAll('\\', '/')

export default defineConfig({
  test: {
    setupFiles: [path.resolve(import.meta.dirname, './vitest.e2e.dev-process.setup.ts')],
    hookTimeout: DEV_PROCESS_CLEANUP_HOOK_TIMEOUT_MS,
    reporters: localReporters(),
    ...localTestPolicy(),
    // 构建、headless 和 mock 契约共享机器互斥，不初始化真实 IDE 所有权。
    globalSetup: [path.resolve(import.meta.dirname, 'vitest.e2e.machine-lease.global-setup.ts')],
    exclude: [
      ...configDefaults.exclude,
      ...excludedE2ETestPatterns(),
    ],
    include: resolveVitestIncludePatterns(import.meta.dirname, [CI_TEST_GLOB]),
    testTimeout: 36_000_000,
    globals: true,
    pool: 'threads',
    maxWorkers: resolveE2EMaxWorkers(),
    fileParallelism: false,
  },
})
