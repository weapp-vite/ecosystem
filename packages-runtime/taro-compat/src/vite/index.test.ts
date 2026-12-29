import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_TARO_DESIGN_WIDTH, taroCompat } from './index'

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

describe('taroCompat vite plugin', () => {
  it('configures default resolve.alias and compile-time defines', () => {
    const plugin = taroCompat()
    expect(plugin.name).toBe('@weapp-vite/taro-compat')
    expect(plugin.enforce).toBe('pre')

    const configHook = plugin.config as unknown as ConfigHook
    const config = configHook()

    expect(config.resolve?.alias).toEqual([
      {
        find: '@tarojs/components',
        replacement: '@weapp-vite/taro-compat/components',
      },
      {
        find: '@tarojs/taro',
        replacement: '@weapp-vite/taro-compat/taro',
      },
    ])

    expect(config.define).toEqual({
      __WEAPP_TARO_DESIGN_WIDTH__: JSON.stringify(DEFAULT_TARO_DESIGN_WIDTH),
    })
  })

  it('injects custom designWidth, deviceRatio and platform defines', () => {
    const deviceRatio = { 375: 2, 750: 1 }
    const plugin = taroCompat({
      designWidth: 375,
      deviceRatio,
      platform: 'ALIPAY',
    })

    const configHook = plugin.config as unknown as ConfigHook
    const config = configHook()

    expect(config.define).toEqual({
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

  it('returns null for supported or unrelated imports', () => {
    const plugin = taroCompat({ strict: true })
    const resolveId = plugin.resolveId as unknown as ResolveIdHook

    expect(resolveId('@tarojs/components')).toBeNull()
    expect(resolveId('@tarojs/taro')).toBeNull()
    expect(resolveId('react')).toBeNull()
    expect(resolveId('./App.tsx')).toBeNull()
  })
})
