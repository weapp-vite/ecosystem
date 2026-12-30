import { weappCompat } from '@weapp-vite/compat/vite'
import { defineConfig } from 'weapp-vite/config'

export default defineConfig({
  build: {
    minify: true,
  },
  define: {
    'process.env.NODE_ENV': JSON.stringify('production'),
  },
  plugins: [
    weappCompat({
      target: 'taro',
      designWidth: 750,
    }),
  ],
  weapp: {
    react: {
      compiler: false,
      renderMode: 'dynamic',
    },
    srcRoot: 'src',
  },
})
