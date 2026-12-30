import { weappCompat } from '@weapp-vite/compat/vite'
import { defineConfig } from 'weapp-vite/config'

export default defineConfig({
  css: {
    preprocessorOptions: {
      scss: {
        silenceDeprecations: ['import', 'global-builtin', 'color-functions', 'legacy-js-api', 'if-function'],
      },
    },
  },
  plugins: [
    weappCompat({
      target: 'uni',
    }),
  ],
  weapp: {
    srcRoot: 'src',
    uniApp: {
      include: ['wot-design-uni'],
    },
    autoImportComponents: {
      globs: [],
      resolvers: [
        {
          resolve(componentName) {
            if (/^wd-[a-z0-9-]+$/.test(componentName)) {
              return {
                name: componentName,
                from: `wot-design-uni/components/${componentName}/${componentName}.vue`,
              }
            }
          },
        },
      ],
      vueComponents: true,
      vueComponentsModule: 'wevu',
    },
  },
})
