import type { Alias, Plugin, UserConfig } from 'vite'
import type { TaroCompatPluginOptions, UnsupportedImportKind } from './types'

export type { TaroCompatPluginOptions, UnsupportedImportKind } from './types'

/**
 * 默认设计稿宽度（px）。
 */
export const DEFAULT_TARO_DESIGN_WIDTH = 750

/**
 * 默认设计稿宽度与 rpx 换算比例映射。
 */
export const DEFAULT_TARO_DEVICE_RATIO: Readonly<Record<number, number>> = {
  640: 2.34 / 2,
  750: 1,
  375: 2,
  828: 1.81 / 2,
}

const TARO_PLUGIN_IMPORT_RE = /^@tarojs\/plugin-[^/]+(?:\/.*)?$/

interface UnsupportedImportDiagnostic {
  kind: UnsupportedImportKind
  alwaysError: boolean
  message: string
}

function formatImporterSuffix(importer?: string): string {
  return importer ? `（来源：${importer}）` : ''
}

function diagnoseUnsupportedImport(
  source: string,
  importer?: string,
): UnsupportedImportDiagnostic | null {
  const suffix = formatImporterSuffix(importer)

  if (source === '@tarojs/runtime' || source.startsWith('@tarojs/runtime/')) {
    return {
      kind: 'taro-runtime',
      alwaysError: true,
      message: `[@weapp-vite/taro-compat] 不支持导入 "${source}"${suffix}。weapp-vite 直接基于 @weapp-vite/react 运行小程序，无需 @tarojs/runtime 虚拟 DOM 运行时，请移除该导入或改用 @weapp-vite/taro-compat/taro 提供的兼容 API。`,
    }
  }

  if (source === '@tarojs/react' || source.startsWith('@tarojs/react/')) {
    return {
      kind: 'taro-react',
      alwaysError: true,
      message: `[@weapp-vite/taro-compat] 不支持导入 "${source}"${suffix}。请直接使用标准 react 与 @weapp-vite/react，不要引入 @tarojs/react 适配层。`,
    }
  }

  if (TARO_PLUGIN_IMPORT_RE.test(source)) {
    return {
      kind: 'taro-plugin',
      alwaysError: false,
      message: `[@weapp-vite/taro-compat] 检测到 Taro 插件导入 "${source}"${suffix}。Taro CLI / Webpack 插件无法在 weapp-vite 中直接运行，请迁移为对应的 Vite 插件或 weapp-vite 配置。`,
    }
  }

  if (source === 'react-dom' || source.startsWith('react-dom/')) {
    return {
      kind: 'react-dom',
      alwaysError: false,
      message: `[@weapp-vite/taro-compat] 检测到浏览器依赖 "${source}"${suffix}。小程序环境不包含 react-dom（常见于 NutUI Tier 3 等依赖 createPortal 的组件），请改用小程序原生组件或兼容层支持的替代实现。`,
    }
  }

  return null
}

/**
 * 创建 `@weapp-vite/taro-compat` 的 Vite 兼容插件。
 *
 * 主要能力：
 * 1. 自动配置 `resolve.alias`，将 `@tarojs/components` 与 `@tarojs/taro` 映射到 `@weapp-vite/taro-compat` 对应子路径；
 * 2. 注入编译期常量 `__WEAPP_TARO_DESIGN_WIDTH__`（及可选的 `__WEAPP_TARO_DEVICE_RATIO__`、`__WEAPP_TARO_PLATFORM__`），供 `pxTransform` 与 `getEnv` 使用；
 * 3. 在 `resolveId` 阶段诊断不兼容的 Taro 运行时、Taro 插件及 `react-dom` 泄漏导入，输出中文迁移指引。
 */
export function taroCompat(options: TaroCompatPluginOptions = {}): Plugin {
  const designWidth = options.designWidth ?? DEFAULT_TARO_DESIGN_WIDTH
  const strict = options.strict ?? false

  const aliases: Alias[] = [
    {
      find: '@tarojs/components',
      replacement: '@weapp-vite/taro-compat/components',
    },
    {
      find: '@tarojs/taro',
      replacement: '@weapp-vite/taro-compat/taro',
    },
  ]

  const define: Record<string, string> = {
    __WEAPP_TARO_DESIGN_WIDTH__: JSON.stringify(designWidth),
  }

  if (options.deviceRatio) {
    define.__WEAPP_TARO_DEVICE_RATIO__ = JSON.stringify(options.deviceRatio)
  }

  if (options.platform !== undefined) {
    define.__WEAPP_TARO_PLATFORM__ = JSON.stringify(options.platform)
  }

  return {
    name: '@weapp-vite/taro-compat',
    enforce: 'pre',
    config(): UserConfig {
      return {
        resolve: {
          alias: aliases,
        },
        define,
      }
    },
    resolveId(source, importer) {
      const diagnostic = diagnoseUnsupportedImport(source, importer)
      if (!diagnostic) {
        return null
      }

      if (diagnostic.alwaysError || strict) {
        throw new Error(diagnostic.message)
      }

      if (typeof this?.warn === 'function') {
        this.warn(diagnostic.message)
      }

      return null
    },
  }
}
