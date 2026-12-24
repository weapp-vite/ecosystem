import { defineConfig } from 'vitest/config'

export default defineConfig({
  // 工具契约只需剥离类型，不依赖各应用的受管 tsconfig 生成状态。
  oxc: { tsconfig: false },
  plugins: [{
    name: 'scripts:published-node-conditions',
    config: {
      order: 'post',
      handler(config) {
        // 工具脚本按原生 Node 的发布入口加载依赖，避免 development 条件解析到未编译源码。
        config.environments ??= {}
        config.environments.ssr ??= {}
        config.environments.ssr.resolve ??= {}
        config.environments.ssr.resolve.conditions = ['node']
      },
    },
  }],
  test: {
    name: 'ecosystem-scripts',
    environment: 'node',
    include: ['scripts/**/*.test.mjs', 'scripts/**/*.test.ts'],
  },
})
