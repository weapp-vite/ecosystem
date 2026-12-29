import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    name: '@wevu/bloub',
    include: ['test/**/*.test.ts'],
    globals: true,
  },
})
