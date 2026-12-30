import type { MonorepoConfig } from 'repoctl'

export default {
  commands: {
    // 文档站点源码与 Cloudflare 配置都位于 weapp-vite 核心仓，并由核心仓的 Documentation 工作流部署。
    // repoctl docs deploy 在冻结 checkout 中不会初始化 submodule，且两仓部署同一 Worker 会产生版本竞争；
    // 本仓保留文档工作流基建，但不配置 docs.sites，避免重复部署与 provider-config-unreadable。
    docs: { sites: {} },
    release: {
      notes: { mode: 'summary' },
      nightly: { provider: 'npm', schedule: '17 22 * * *' },
      qualityScripts: [
        'test:release',
        'check:changeset:frontmatter',
        'check:weapp-core-constants-dependency-range',
        'check:rolldown:single-version',
        'lint',
        'ci:release',
        'test:packages',
        'test:types',
      ],
      hooks: {
        beforeVersion: ['catalog:sync:create-weapp-vite'],
        afterVersion: ['check:weapp-core-constants-release-version'],
        beforePublish: ['check:weapp-core-constants-release-version'],
        afterPublish: [
          { script: 'release:vscode-marketplace' },
        ],
      },
    },
    upgrade: {
      noOverwrite: true,
    },
  },
} satisfies MonorepoConfig
