import type { MonorepoConfig } from 'repoctl'

export default {
  commands: {
    release: {
      notes: { mode: 'summary' },
      qualityScripts: [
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
      ],
    },
  },
} satisfies MonorepoConfig
