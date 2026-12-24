import { createJiti } from 'jiti'
import { defineEslintConfig } from 'repoctl/tooling'

const jiti = createJiti(import.meta.url)
const {
  createMiniProgramRuntimeConfig,
  miniProgramRuntimePlugin,
} = await jiti.import('./weapp-vite/packages/eslint/src/miniProgramRuntime.ts')

const miniProgramSourceFiles = [
  'packages-runtime/wevu-pixijs/src/**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx,vue}',
  'packages-runtime/json-render/src/{catalog,compat,core,path,projection,renderer,stream,types,useRenderer,validation}.ts',
  'apps/wevu-graphics-games/src/**/*.ts',
]

export default await defineEslintConfig({
  options: {
    miniProgram: true,
    vue: true,
    // 禁用外部格式化器，遵循仓库仅使用 ESLint/Stylelint 的约定。
    formatters: false,
    ignores: [
      '**/fixtures/**',
      // 独立样式由 Stylelint 校验，生成的路由声明由构建器维护。
      '**/*.{css,scss,less,wxss,acss,ttss,qss,jxss}',
      '**/typed-router.d.ts',
      '**/*.auto.{js,ts}',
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
      '**/.smartapp-automator/**',
      '**/__temp__/**',
      '**/.tmp/**',
      '**/.weapp-vite/**',
      '**/.wevu-config/**',
      'apps/**/project.config.json',
      'apps/**/project.private.config.json',
      'e2e-apps/**/project.config.json',
      'e2e-apps/**/project.private.config.json',
      'e2e-apps/**/dist/**',
      'e2e-apps/**/dist-*/**',
      'e2e-apps/**/miniprogram_dist/**',
      '.qoder/**',
      'weapp-vite/**',
    ],
    configs: [{
      rules: {
        'vue/no-useless-template-attributes': 'off',
      },
    }, {
      files: ['**/*.md', '**/*.md/**'],
      rules: {
        'wevu/no-risky-api': 'off',
        'wevu/no-unsupported-api': 'off',
        'wevu/no-unsupported-template-feature': 'off',
      },
    }, {
      files: ['**/*.vue'],
      rules: {
        'vue/valid-v-on': ['error', { modifiers: ['catch', 'mut', 'capture'] }],
      },
    }, {
      ...createMiniProgramRuntimeConfig({
        files: [
          ...miniProgramSourceFiles,
          'e2e-apps/*/src/**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx,vue}',
          'templates/*/src/**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx,vue}',
        ],
      }),
    }, {
      files: miniProgramSourceFiles,
      ignores: [
        '**/*.test.*',
        '**/*.spec.*',
        '**/src/node.{js,mjs,cjs,jsx,ts,mts,cts,tsx}',
      ],
      plugins: {
        'mini-program': miniProgramRuntimePlugin,
      },
      rules: {
        'mini-program/no-unsupported-runtime-api': 'error',
        'mini-program/no-implicit-runtime-polyfill': 'error',
      },
    }, {
      files: [
        'packages-runtime/**/src/**/*.{js,ts,mjs,cjs,vue}',
        'apps/**/src/**/*.{js,ts,mjs,cjs,vue}',
        'e2e-apps/**/src/**/*.{js,ts,mjs,cjs,vue}',
        'templates/**/src/**/*.{js,ts,mjs,cjs,vue}',
      ],
      rules: {
        'e18e/prefer-object-has-own': 'off',
        'prefer-object-has-own': 'off',
      },
    }, {
      files: ['package.json'],
      rules: {
        // e2e 依赖跨平台进程启动、完整 glob 与 Windows 命令解析语义。
        'e18e/ban-dependencies': 'off',
      },
    }, {
      files: ['apps/wevu-vue-demo/src/**/*.vue'],
      rules: {
        'no-console': 'off',
        'ts/no-unused-vars': 'off',
      },
    }, {
      // 打包副本沿用源码元数据规则，保证先构建再 lint 与直接 lint 的结果一致。
      files: ['**/skills/*/agents/openai.yaml'],
      rules: {
        'yaml/plain-scalar': 'off',
      },
    }, {
      files: ['**/*.json'],
      rules: {
        'style/eol-last': 'off',
      },
    }, {
      files: ['**/*.test.{ts,js,mjs,cjs}', '**/*.spec.{ts,js,mjs,cjs}'],
      rules: {
        'e18e/prefer-static-regex': 'off',
      },
    }],
  },
})
