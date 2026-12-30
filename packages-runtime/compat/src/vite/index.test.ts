import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_TARO_DESIGN_WIDTH, taroCompat, transformNutuiImports, weappCompat } from './index'

type ResolveIdHook = (
  this: { warn?: (message: string) => void } | void,
  source: string,
  importer?: string,
) => unknown

type ConfigHook = () => {
  resolve?: {
    alias?: Array<{ find: string | RegExp, replacement: string }>
  }
  define?: Record<string, string>
}

describe('weappCompat & taroCompat vite plugin', () => {
  it('configures default Taro resolve.alias and compile-time defines via weappCompat and taroCompat', () => {
    const plugin = taroCompat()
    expect(plugin.name).toBe('@weapp-vite/compat:taro')
    expect(plugin.enforce).toBe('pre')

    const configHook = plugin.config as unknown as ConfigHook
    const config = configHook()

    expect(config.resolve?.alias).toEqual([
      {
        find: '@tarojs/components',
        replacement: '@weapp-vite/compat/taro/components',
      },
      {
        find: '@tarojs/taro',
        replacement: '@weapp-vite/compat/taro',
      },
    ])

    expect(config.define).toEqual({
      __WEAPP_COMPAT_TARGET__: '"taro"',
      __WEAPP_TARO_DESIGN_WIDTH__: JSON.stringify(DEFAULT_TARO_DESIGN_WIDTH),
    })

    const unified = weappCompat({ target: 'taro' })
    expect(unified.name).toBe('@weapp-vite/compat:taro')
  })

  it('injects custom designWidth, deviceRatio and platform defines for taro target', () => {
    const deviceRatio = { 375: 2, 750: 1 }
    const plugin = weappCompat({
      target: 'taro',
      designWidth: 375,
      deviceRatio,
      platform: 'ALIPAY',
    })

    const configHook = plugin.config as unknown as ConfigHook
    const config = configHook()

    expect(config.define).toEqual({
      __WEAPP_COMPAT_TARGET__: '"taro"',
      __WEAPP_TARO_DESIGN_WIDTH__: '375',
      __WEAPP_TARO_DEVICE_RATIO__: JSON.stringify(deviceRatio),
      __WEAPP_TARO_PLATFORM__: '"ALIPAY"',
    })
  })

  it('always throws clear Chinese migration errors for @tarojs/runtime and @tarojs/react', () => {
    const plugin = taroCompat({ strict: false })
    const resolveId = plugin.resolveId as unknown as ResolveIdHook

    expect(() => resolveId('@tarojs/runtime', '/src/app.tsx'))
      .toThrow(/不支持导入 "@tarojs\/runtime"（来源：\/src\/app\.tsx）/)
    expect(() => resolveId('@tarojs/runtime/dist/runtime.esm.js'))
      .toThrow(/不支持导入 "@tarojs\/runtime\/dist\/runtime\.esm\.js"/)
    expect(() => resolveId('@tarojs/react', '/src/main.tsx'))
      .toThrow(/不支持导入 "@tarojs\/react"（来源：\/src\/main\.tsx）/)
    expect(() => resolveId('@tarojs/react/dist/index.js'))
      .toThrow(/不要引入 @tarojs\/react 适配层/)
  })

  it('warns in non-strict mode and throws in strict mode for @tarojs/plugin-* and react-dom', () => {
    const warn = vi.fn()
    const loosePlugin = taroCompat({ strict: false })
    const looseResolveId = loosePlugin.resolveId as unknown as ResolveIdHook

    expect(looseResolveId.call({ warn }, '@tarojs/plugin-html', '/config/index.ts')).toBeNull()
    expect(looseResolveId.call({ warn }, 'react-dom/client', '/node_modules/@nutui/nutui-react-taro/dist/popup.js')).toBeNull()
    expect(warn).toHaveBeenCalledTimes(2)
    expect(warn.mock.calls[0]?.[0]).toMatch(/检测到 Taro 插件导入 "@tarojs\/plugin-html"/)
    expect(warn.mock.calls[1]?.[0]).toMatch(/NutUI Tier 3/)

    const strictPlugin = taroCompat({ strict: true })
    const strictResolveId = strictPlugin.resolveId as unknown as ResolveIdHook

    expect(() => strictResolveId.call({ warn }, '@tarojs/plugin-framework-react'))
      .toThrow(/检测到 Taro 插件导入 "@tarojs\/plugin-framework-react"/)
    expect(() => strictResolveId.call({ warn }, 'react-dom', '/src/Popup.tsx'))
      .toThrow(/小程序环境不包含 react-dom/)
  })

  it('returns null for supported or unrelated taro imports', () => {
    const plugin = taroCompat({ strict: true })
    const resolveId = plugin.resolveId as unknown as ResolveIdHook

    expect(resolveId('@tarojs/components')).toBeNull()
    expect(resolveId('@tarojs/taro')).toBeNull()
    expect(resolveId('react')).toBeNull()
    expect(resolveId('./App.tsx')).toBeNull()
  })

  it('rewrites @nutui/nutui-react-taro named component imports to on-demand paths and styles', () => {
    const source = `
import {
  Cell,
  ConfigProvider,
  Button as NutButton,
  type ButtonProps,
  useConfig,
} from '@nutui/nutui-react-taro'
`
    const cssResult = transformNutuiImports(source, { style: 'css' })
    expect(cssResult).toContain(`import Cell from '@nutui/nutui-react-taro/dist/es/packages/cell'`)
    expect(cssResult).toContain(`import '@nutui/nutui-react-taro/dist/es/packages/cell/style/css'`)
    expect(cssResult).toContain(`import ConfigProvider from '@nutui/nutui-react-taro/dist/es/packages/configprovider'`)
    expect(cssResult).toContain(`import NutButton from '@nutui/nutui-react-taro/dist/es/packages/button'`)
    expect(cssResult).toContain(`import { type ButtonProps, useConfig } from '@nutui/nutui-react-taro'`)

    const scssResult = transformNutuiImports(`import { Tag } from '@nutui/nutui-react-taro'`, { style: 'scss' })
    expect(scssResult).toContain(`import '@nutui/nutui-react-taro/dist/es/packages/tag/style/index'`)

    const noStyleResult = transformNutuiImports(`import { Tag } from '@nutui/nutui-react-taro'`, { style: false })
    expect(noStyleResult).toBe(`import Tag from '@nutui/nutui-react-taro/dist/es/packages/tag'`)

    expect(transformNutuiImports(`import type { ButtonProps } from '@nutui/nutui-react-taro'`)).toBeNull()
  })

  it('applies nutui transform hook only when enabled and outside node_modules', () => {
    type TransformHook = (code: string, id: string) => { code: string, map: null } | null
    const disabledPlugin = taroCompat()
    const disabledTransform = disabledPlugin.transform as unknown as TransformHook
    expect(disabledTransform(`import { Button } from '@nutui/nutui-react-taro'`, '/src/pages/index/view.tsx')).toBeNull()

    const enabledPlugin = weappCompat({ target: 'taro', nutui: true })
    const enabledTransform = enabledPlugin.transform as unknown as TransformHook
    expect(enabledTransform(`import { Button } from '@nutui/nutui-react-taro'`, '/node_modules/foo/index.js')).toBeNull()
    expect(enabledTransform(`import { Button } from '@nutui/nutui-react-taro'`, '/src/styles.css')).toBeNull()

    const transformed = enabledTransform(`import { Button } from '@nutui/nutui-react-taro'`, '/src/pages/index/view.tsx')
    expect(transformed?.code).toContain(`import Button from '@nutui/nutui-react-taro/dist/es/packages/button'`)
    expect(transformed?.code).toContain(`import '@nutui/nutui-react-taro/dist/es/packages/button/style/css'`)
  })

  it('configures uni target alias, defines, and diagnoses unsupported @dcloudio/uni-* internals', () => {
    const warn = vi.fn()
    const loosePlugin = weappCompat({ target: 'uni', platform: 'WEAPP' })
    expect(loosePlugin.name).toBe('@weapp-vite/compat:uni')
    expect(loosePlugin.enforce).toBe('pre')

    const config = (loosePlugin.config as unknown as ConfigHook)()
    expect(config.resolve?.alias).toEqual([
      {
        find: '@dcloudio/uni-app',
        replacement: '@weapp-vite/compat/uni',
      },
    ])
    expect(config.define).toEqual({
      __WEAPP_COMPAT_TARGET__: '"uni"',
      __WEAPP_UNI_PLATFORM__: '"WEAPP"',
    })

    const looseResolveId = loosePlugin.resolveId as unknown as ResolveIdHook
    expect(looseResolveId.call({ warn }, '@dcloudio/uni-app')).toBeNull()
    expect(looseResolveId.call({ warn }, '@dcloudio/uni-mp-weixin', '/src/main.ts')).toBeNull()
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0]?.[0]).toMatch(/检测到暂不支持的 uni-app 内部运行时依赖 "@dcloudio\/uni-mp-weixin"/)

    const strictPlugin = weappCompat({ target: 'uni', strict: true })
    const strictResolveId = strictPlugin.resolveId as unknown as ResolveIdHook
    expect(() => strictResolveId('@dcloudio/uni-h5/dist/index.js', '/src/page.vue'))
      .toThrow(/检测到暂不支持的 uni-app 内部运行时依赖 "@dcloudio\/uni-h5\/dist\/index\.js"/)
  })
})
