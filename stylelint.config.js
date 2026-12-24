import { defineStylelintConfig } from 'repoctl/tooling'

const appLikeStyleFiles = [
  'apps/**/*.{css,scss,less,wxss,vue}',
]

export default await defineStylelintConfig({
  options: {
    miniProgram: true,
    ignoreFiles: [
      '**/node_modules/**',
      '**/dist/**',
      '**/dist-*/**',
      '**/dist-plugin/**',
      '**/dist-web/**',
      '**/build/**',
      '**/coverage/**',
      '**/miniprogram_npm/**',
      '**/.vite/**',
      '**/.vite-inspect/**',
      '**/.turbo/**',
      '**/.cache/**',
      '**/__temp__/**',
      '**/.tmp/**',
      '**/.weapp-vite/**',
      '**/.wevu-config/**',
    ],
    rules: {
      'tailwindcss/no-atomic-class': null,
      'unocss/no-atomic-class': null,
    },
    overrides: [
      {
        files: ['**/*.scss'],
        customSyntax: 'postcss-scss',
        rules: {
          'at-rule-no-unknown': null,
          'scss/at-rule-no-unknown': [true, {
            ignoreAtRules: ['config', 'tailwind', 'wv-keep-import'],
          }],
        },
      },
      {
        files: ['**/*.wxss'],
        rules: {
          'selector-type-no-unknown': null,
        },
      },
      {
        files: appLikeStyleFiles,
        rules: {
          'no-empty-source': null,
        },
      },
    ],
  },
})
