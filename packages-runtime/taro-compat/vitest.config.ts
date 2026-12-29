import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    name: '@weapp-vite/taro-compat',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    globals: true,
  },
})
