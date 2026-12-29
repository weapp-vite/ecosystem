import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: {
    'index': './src/index.ts',
    'components/index': './src/components/index.ts',
    'taro/index': './src/taro/index.ts',
    'vite/index': './src/vite/index.ts',
  },
  format: ['esm'],
  target: 'es2018',
  dts: true,
  clean: true,
  hash: false,
  sourcemap: true,
})
