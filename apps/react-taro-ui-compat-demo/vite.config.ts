import { taroCompat } from '@weapp-vite/taro-compat/vite'
import { defineConfig } from 'weapp-vite/config'

export default defineConfig({
  build: {
    minify: true,
  },
  define: {
    'process.env.NODE_ENV': JSON.stringify('production'),
  },
  plugins: [
    taroCompat({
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
