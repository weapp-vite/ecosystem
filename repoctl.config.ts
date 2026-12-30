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
      // 生态仓只发布 packages-runtime 下的 @wevu/* 包；核心仓专属 hook（create-weapp-vite catalog 同步、
      // @weapp-core/constants 版本校验、VS Code Marketplace 发布）由核心仓发布流程负责，不在此重复执行。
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
    },
    upgrade: {
      noOverwrite: true,
    },
  },
} satisfies MonorepoConfig
