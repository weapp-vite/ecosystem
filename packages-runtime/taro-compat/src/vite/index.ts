import type { Alias, Plugin, UserConfig } from 'vite'
import type {
  TaroCompatNutuiOptions,
  TaroCompatPluginOptions,
  UnsupportedImportKind,
} from './types'

export type {
  TaroCompatNutuiOptions,
  TaroCompatPluginOptions,
  UnsupportedImportKind,
} from './types'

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
const NUTUI_PACKAGE_NAME = '@nutui/nutui-react-taro'
const NUTUI_NAMED_IMPORT_RE = /import\s+\{([^}]+)\}\s+from\s+(['"])@nutui\/nutui-react-taro\2\s*;?/g
const TRANSFORMABLE_SCRIPT_RE = /\.[cm]?[jt]sx?(?:\?.*)?$/
const PASCAL_CASE_RE = /^[A-Z][A-Za-z0-9]*$/

/**
 * 将 `@nutui/nutui-react-taro` 根入口具名组件导入改写为按需单组件路径与对应样式导入。
 *
 * - 仅改写大驼峰组件名（如 `Button`、`ConfigProvider`），保留 `type` 导入与小写工具函数导入；
 * - 可避免构建器遍历 NutUI 根桶文件而误触未使用的 Tier 3 `react-dom` 与 `lottie` 依赖。
 */
export function transformNutuiImports(
  code: string,
  options: TaroCompatNutuiOptions = {},
): string | null {
  if (!code.includes(NUTUI_PACKAGE_NAME)) {
    return null
  }

  const styleMode = options.style ?? 'css'
  let changed = false

  const transformed = code.replace(NUTUI_NAMED_IMPORT_RE, (fullMatch, rawSpecifiers: string) => {
    const specifiers = rawSpecifiers
      .split(',')
      .map(item => item.trim())
      .filter(Boolean)

    if (!specifiers.length) {
      return fullMatch
    }

    const rewrittenLines: string[] = []
    const remainingSpecifiers: string[] = []

    for (const spec of specifiers) {
      if (spec.startsWith('type ')) {
        remainingSpecifiers.push(spec)
        continue
      }

      const [importedRaw, localRaw] = spec.split(/\s+as\s+/).map(part => part.trim())
      const imported = importedRaw
      const local = localRaw || importedRaw

      if (!imported || !PASCAL_CASE_RE.test(imported)) {
        remainingSpecifiers.push(spec)
        continue
      }

      const dirName = imported.toLowerCase()
      const componentPath = `${NUTUI_PACKAGE_NAME}/dist/es/packages/${dirName}`
      rewrittenLines.push(`import ${local} from '${componentPath}'`)

      if (styleMode === 'css') {
        rewrittenLines.push(`import '${componentPath}/style/css'`)
      }
      else if (styleMode === 'scss') {
        rewrittenLines.push(`import '${componentPath}/style/index'`)
      }
    }

    if (!rewrittenLines.length) {
      return fullMatch
    }

    changed = true

    if (remainingSpecifiers.length) {
      rewrittenLines.push(`import { ${remainingSpecifiers.join(', ')} } from '${NUTUI_PACKAGE_NAME}'`)
    }

    return rewrittenLines.join('\n')
  })

  return changed ? transformed : null
}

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
  const nutuiOptions: TaroCompatNutuiOptions | null = options.nutui === true
    ? { style: 'css' }
    : options.nutui && typeof options.nutui === 'object'
      ? options.nutui
      : null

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
    transform(code, id) {
      if (!nutuiOptions) {
        return null
      }
      if (id.includes('/node_modules/') || id.includes('\\node_modules\\')) {
        return null
      }
      if (!TRANSFORMABLE_SCRIPT_RE.test(id)) {
        return null
      }
      const nextCode = transformNutuiImports(code, nutuiOptions)
      return nextCode ? { code: nextCode, map: null } : null
    },
  }
}
