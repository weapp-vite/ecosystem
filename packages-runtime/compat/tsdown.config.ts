import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: {
    'index': './src/index.ts',
    'vite/index': './src/vite/index.ts',
    'taro/index': './src/taro/index.ts',
    'taro/components/index': './src/taro/components/index.ts',
    'uni/index': './src/uni/index.ts',
  },
  format: ['esm'],
  target: 'es2018',
  dts: true,
  clean: true,
  hash: false,
  sourcemap: true,
})
