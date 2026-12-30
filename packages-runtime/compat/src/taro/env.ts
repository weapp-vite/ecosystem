/**
 * @description Taro 运行时环境枚举，兼容多端小程序与 Web 边界预留。
 */
export const ENV_TYPE = {
  WEAPP: 'WEAPP',
  SWAN: 'SWAN',
  ALIPAY: 'ALIPAY',
  TT: 'TT',
  QQ: 'QQ',
  JD: 'JD',
  XHS: 'XHS',
  WEB: 'WEB',
  RN: 'RN',
  HARMONY: 'HARMONY',
} as const

/**
 * @description Taro 运行时环境联合类型。
 */
export type EnvType = (typeof ENV_TYPE)[keyof typeof ENV_TYPE]

declare const __WEAPP_TARO_PLATFORM__: string | undefined

const PLATFORM_ENV_MAP: Readonly<Record<string, EnvType>> = {
  'weapp': ENV_TYPE.WEAPP,
  'wechat': ENV_TYPE.WEAPP,
  'weixin': ENV_TYPE.WEAPP,
  'wx': ENV_TYPE.WEAPP,
  'swan': ENV_TYPE.SWAN,
  'baidu': ENV_TYPE.SWAN,
  'bd': ENV_TYPE.SWAN,
  'alipay': ENV_TYPE.ALIPAY,
  'ali': ENV_TYPE.ALIPAY,
  'my': ENV_TYPE.ALIPAY,
  'taobao': ENV_TYPE.ALIPAY,
  'tt': ENV_TYPE.TT,
  'toutiao': ENV_TYPE.TT,
  'bytedance': ENV_TYPE.TT,
  'douyin': ENV_TYPE.TT,
  'qq': ENV_TYPE.QQ,
  'jd': ENV_TYPE.JD,
  'jingdong': ENV_TYPE.JD,
  'xhs': ENV_TYPE.XHS,
  'xiaohongshu': ENV_TYPE.XHS,
  'red': ENV_TYPE.XHS,
  'web': ENV_TYPE.WEB,
  'h5': ENV_TYPE.WEB,
  'browser': ENV_TYPE.WEB,
  'rn': ENV_TYPE.RN,
  'react-native': ENV_TYPE.RN,
  'harmony': ENV_TYPE.HARMONY,
  'harmonyos': ENV_TYPE.HARMONY,
  'ohos': ENV_TYPE.HARMONY,
}

const RUNTIME_GLOBAL_ENV_CHECKS: readonly (readonly [string, EnvType])[] = [
  ['wx', ENV_TYPE.WEAPP],
  ['swan', ENV_TYPE.SWAN],
  ['my', ENV_TYPE.ALIPAY],
  ['tt', ENV_TYPE.TT],
  ['qq', ENV_TYPE.QQ],
  ['jd', ENV_TYPE.JD],
  ['xhs', ENV_TYPE.XHS],
]

function isObjectLike(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function resolvePlatformOverride(): EnvType | undefined {
  const globalRecord = globalThis as Record<string, unknown>
  const rawOverride = typeof globalRecord.__WEAPP_TARO_PLATFORM__ === 'string'
    ? globalRecord.__WEAPP_TARO_PLATFORM__
    : typeof __WEAPP_TARO_PLATFORM__ === 'string'
      ? __WEAPP_TARO_PLATFORM__
      : undefined

  if (!rawOverride) {
    return undefined
  }

  const normalized = rawOverride.trim().toLowerCase()
  return PLATFORM_ENV_MAP[normalized]
}

/**
 * @description 自动探测当前运行时平台类型。
 * 优先级：`__WEAPP_TARO_PLATFORM__` 覆写 > 小程序宿主全局对象（`wx`/`swan`/`my`/`tt`/`qq`/`jd`/`xhs`）> `window`/`document`（`WEB`）> 默认 `WEAPP`。
 */
export function getEnv(): EnvType {
  const override = resolvePlatformOverride()
  if (override) {
    return override
  }

  const globalRecord = globalThis as Record<string, unknown>
  for (const [globalKey, envType] of RUNTIME_GLOBAL_ENV_CHECKS) {
    if (isObjectLike(globalRecord[globalKey])) {
      return envType
    }
  }

  if (typeof globalRecord.window !== 'undefined' && typeof globalRecord.document !== 'undefined') {
    return ENV_TYPE.WEB
  }

  return ENV_TYPE.WEAPP
}
