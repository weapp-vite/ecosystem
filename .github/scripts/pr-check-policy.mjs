/**
 * 解析并展开 `.github/pr-checks.json` 的路径组。
 * 本地准入与 CI 计划必须共用同一份展开结果，避免两处解析规则漂移。
 */
export function resolvePrCheckPolicy(document) {
  const groups = document?.pathGroups ?? {}
  if (!groups || typeof groups !== 'object' || Array.isArray(groups)) {
    throw new TypeError('无效的 .github/pr-checks.json 路径组')
  }
  for (const [name, paths] of Object.entries(groups)) {
    // 组内只允许字面路径：嵌套引用会引入循环与展开顺序的不确定性。
    if (!/^[a-z][\w-]*$/u.test(name) || !Array.isArray(paths) || paths.length === 0
      || paths.some(value => typeof value !== 'string' || !value || value.startsWith('$'))) {
      throw new TypeError(`无效的 .github/pr-checks.json 路径组：${name}`)
    }
  }
  const referenced = new Set()
  const expand = (paths, label) => {
    if (!Array.isArray(paths)) {
      throw new TypeError(`无效的 .github/pr-checks.json 路径：${label}`)
    }
    return paths.flatMap((value) => {
      if (typeof value !== 'string' || !value) {
        throw new TypeError(`无效的 .github/pr-checks.json 路径：${label}`)
      }
      if (!value.startsWith('$')) {
        return [value]
      }
      const name = value.slice(1)
      if (!Object.hasOwn(groups, name)) {
        throw new TypeError(`未知的 .github/pr-checks.json 路径组：${name}`)
      }
      referenced.add(name)
      return groups[name]
    })
  }
  const alwaysPaths = expand(document.alwaysPaths, 'alwaysPaths')
  const macosPaths = expand(document.macosPaths ?? [], 'macosPaths')
  const profiles = Object.fromEntries(Object.entries(document.profiles ?? {}).map(([name, profile]) => [
    name,
    profile && typeof profile === 'object' && !Array.isArray(profile)
      ? { ...profile, ...(profile.paths === undefined ? {} : { paths: expand(profile.paths, name) }) }
      : profile,
  ]))
  if (document.requireMacos !== undefined && typeof document.requireMacos !== 'boolean') {
    throw new TypeError('无效的 .github/pr-checks.json requireMacos 开关（必须为布尔值）')
  }
  if (document.requireMacosNote !== undefined && typeof document.requireMacosNote !== 'string') {
    throw new TypeError('无效的 .github/pr-checks.json requireMacosNote 说明（必须为字符串）')
  }
  if (document.requireMacos === false && !document.requireMacosNote?.trim()) {
    throw new TypeError('requireMacos: false 必须附带 requireMacosNote 说明临时放宽原因与恢复条件')
  }
  const unused = Object.keys(groups).filter(name => !referenced.has(name))
  if (unused.length) {
    throw new TypeError(`未被引用的 .github/pr-checks.json 路径组：${unused.join(', ')}`)
  }
  const prProfiles = Object.fromEntries(Object.entries(profiles).filter(([, profile]) => profile?.pr !== false))
  const fallbacks = Object.keys(prProfiles).filter(name => prProfiles[name]?.fallback === true)
  if (fallbacks.length > 1) {
    throw new TypeError(`只能声明一个 .github/pr-checks.json fallback profile：${fallbacks.join(', ')}`)
  }
  return { ...document, alwaysPaths, macosPaths, requireMacos: document.requireMacos !== false, profiles, prProfiles }
}

/** 后置层级只由策略声明决定：tier 2 及以上的 profile 等待全部前置检查。 */
export function deferredProfiles(profiles) {
  return Object.entries(profiles)
    .filter(([, profile]) => (profile?.tier ?? 1) > 1)
    .map(([name]) => name)
    .sort()
}
