import type { Alias, Plugin, UserConfig } from 'vite'
import type {
  TaroCompatNutuiOptions,
  TaroCompatPluginOptions,
  UnsupportedImportKind,
  WeappCompatOptions,
  WeappCompatTaroOptions,
  WeappCompatUniOptions,
} from './types'

export type {
  TaroCompatNutuiOptions,
  TaroCompatPluginOptions,
  UnsupportedImportKind,
  WeappCompatOptions,
  WeappCompatTarget,
  WeappCompatTaroOptions,
  WeappCompatUniOptions,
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
const UNI_INTERNAL_IMPORT_RE = /^@dcloudio\/uni-(?!app(?:$|\/))[^/]+(?:\/.*)?$/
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

function diagnoseTaroImport(
  source: string,
  importer?: string,
): UnsupportedImportDiagnostic | null {
  const suffix = formatImporterSuffix(importer)

  if (source === '@tarojs/runtime' || source.startsWith('@tarojs/runtime/')) {
    return {
      kind: 'taro-runtime',
      alwaysError: true,
      message: `[@weapp-vite/compat] 不支持导入 "${source}"${suffix}。weapp-vite 直接基于 @weapp-vite/react 运行小程序，无需 @tarojs/runtime 虚拟 DOM 运行时，请移除该导入或改用 @weapp-vite/compat/taro 提供的兼容 API。`,
    }
  }

  if (source === '@tarojs/react' || source.startsWith('@tarojs/react/')) {
    return {
      kind: 'taro-react',
      alwaysError: true,
      message: `[@weapp-vite/compat] 不支持导入 "${source}"${suffix}。请直接使用标准 react 与 @weapp-vite/react，不要引入 @tarojs/react 适配层。`,
    }
  }

  if (TARO_PLUGIN_IMPORT_RE.test(source)) {
    return {
      kind: 'taro-plugin',
      alwaysError: false,
      message: `[@weapp-vite/compat] 检测到 Taro 插件导入 "${source}"${suffix}。Taro CLI / Webpack 插件无法在 weapp-vite 中直接运行，请迁移为对应的 Vite 插件或 weapp-vite 配置。`,
    }
  }

  if (source === 'react-dom' || source.startsWith('react-dom/')) {
    return {
      kind: 'react-dom',
      alwaysError: false,
      message: `[@weapp-vite/compat] 检测到浏览器依赖 "${source}"${suffix}。小程序环境不包含 react-dom（常见于 NutUI Tier 3 等依赖 createPortal 的组件），请改用小程序原生组件或兼容层支持的替代实现。`,
    }
  }

  return null
}

function diagnoseUniImport(
  source: string,
  importer?: string,
): UnsupportedImportDiagnostic | null {
  if (!UNI_INTERNAL_IMPORT_RE.test(source)) {
    return null
  }

  const suffix = formatImporterSuffix(importer)
  return {
    kind: 'uni-internal',
    alwaysError: false,
    message: `[@weapp-vite/compat] 检测到暂不支持的 uni-app 内部运行时依赖 "${source}"${suffix}。当前 uni-app 兼容层仅映射 @dcloudio/uni-app 与基础 API，请改用 @weapp-vite/compat/uni 或 wevu 原生能力。`,
  }
}

function createTaroCompatPlugin(options: WeappCompatTaroOptions): Plugin {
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
      replacement: '@weapp-vite/compat/taro/components',
    },
    {
      find: '@tarojs/taro',
      replacement: '@weapp-vite/compat/taro',
    },
  ]

  const define: Record<string, string> = {
    __WEAPP_COMPAT_TARGET__: JSON.stringify('taro'),
    __WEAPP_TARO_DESIGN_WIDTH__: JSON.stringify(designWidth),
  }

  if (options.deviceRatio) {
    define.__WEAPP_TARO_DEVICE_RATIO__ = JSON.stringify(options.deviceRatio)
  }

  if (options.platform !== undefined) {
    define.__WEAPP_TARO_PLATFORM__ = JSON.stringify(options.platform)
  }

  return {
    name: '@weapp-vite/compat:taro',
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
      const diagnostic = diagnoseTaroImport(source, importer)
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

function createUniCompatPlugin(options: WeappCompatUniOptions): Plugin {
  const strict = options.strict ?? false

  const aliases: Alias[] = [
    {
      find: '@dcloudio/uni-app',
      replacement: '@weapp-vite/compat/uni',
    },
  ]

  const define: Record<string, string> = {
    __WEAPP_COMPAT_TARGET__: JSON.stringify('uni'),
  }

  if (options.platform !== undefined) {
    define.__WEAPP_UNI_PLATFORM__ = JSON.stringify(options.platform)
  }

  return {
    name: '@weapp-vite/compat:uni',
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
      const diagnostic = diagnoseUniImport(source, importer)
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

/**
 * 创建 `@weapp-vite/compat` 统一 Vite 兼容插件，通过 `target` 区分生态：
 * - `target: 'taro'`：映射 `@tarojs/taro` -> `@weapp-vite/compat/taro`、`@tarojs/components` -> `@weapp-vite/compat/taro/components`，
 *   支持 NutUI 按需改写与不兼容依赖中文诊断；
 * - `target: 'uni'`：映射 `@dcloudio/uni-app` -> `@weapp-vite/compat/uni`，注入 `__WEAPP_COMPAT_TARGET__ = 'uni'`，
 *   并对未支持的 `@dcloudio/uni-*` 内部运行时包输出中文诊断。
 */
export function weappCompat(options: WeappCompatOptions): Plugin {
  if (options.target === 'uni') {
    return createUniCompatPlugin(options)
  }
  return createTaroCompatPlugin(options)
}

/**
 * Taro 生态兼容插件的便捷封装，等价于 `weappCompat({ target: 'taro', ...options })`。
 */
export function taroCompat(options: TaroCompatPluginOptions = {}): Plugin {
  return weappCompat({
    target: 'taro',
    ...options,
  })
}
