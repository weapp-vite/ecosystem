import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

function listPackageDirs(base) {
  if (!fs.existsSync(base)) {
    return []
  }
  return fs.readdirSync(base)
    .sort()
    .map(entry => path.join(base, entry))
    .filter(dir => fs.statSync(dir).isDirectory() && fs.existsSync(path.join(dir, 'package.json')))
}

/**
 * 核心包源码位于 `weapp-vite/*`，部分核心测试与临时夹具按向上查找 `node_modules` 的方式解析依赖，
 * 且原仓内层 workspace 开启了 `shamefullyHoist`。
 * 这里在子模块根维护一个真实的 `node_modules` 目录（不链接 `.pnpm` 等状态文件），
 * 汇总链接根 `node_modules` 以及子模块各工作区包 `node_modules` 的顶层依赖项，模拟原仓根依赖可见性。
 */
export function ensureSubmoduleNodeModules(root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')) {
  const submoduleRoot = path.join(root, 'weapp-vite')
  const rootModules = path.join(root, 'node_modules')
  const targetModules = path.join(submoduleRoot, 'node_modules')

  if (!fs.existsSync(path.join(submoduleRoot, 'package.json')) || !fs.existsSync(rootModules)) {
    return false
  }

  const existing = fs.lstatSync(targetModules, { throwIfNoEntry: false })
  if (existing?.isSymbolicLink()) {
    fs.unlinkSync(targetModules)
  }
  else if (existing && !existing.isDirectory()) {
    return false
  }
  fs.mkdirSync(targetModules, { recursive: true })

  const linkType = process.platform === 'win32' ? 'junction' : 'dir'
  const linkEntry = (source, destination) => {
    const stat = fs.lstatSync(destination, { throwIfNoEntry: false })
    if (!stat) {
      fs.symlinkSync(fs.realpathSync(source), destination, linkType)
    }
  }
  const linkModulesDir = (sourceModules) => {
    if (!fs.existsSync(sourceModules) || !fs.statSync(sourceModules).isDirectory()) {
      return
    }
    for (const entry of fs.readdirSync(sourceModules)) {
      if (entry.startsWith('.')) {
        continue
      }
      const source = path.join(sourceModules, entry)
      const destination = path.join(targetModules, entry)
      if (!entry.startsWith('@')) {
        linkEntry(source, destination)
        continue
      }
      // 作用域目录保持真实目录，避免 pnpm 或测试写入时穿透到软链接目录。
      const scopeStat = fs.lstatSync(destination, { throwIfNoEntry: false })
      if (scopeStat?.isSymbolicLink()) {
        fs.unlinkSync(destination)
      }
      fs.mkdirSync(destination, { recursive: true })
      for (const child of fs.readdirSync(source)) {
        if (!child.startsWith('.')) {
          linkEntry(path.join(source, child), path.join(destination, child))
        }
      }
    }
  }

  linkModulesDir(rootModules)
  const packageRoots = [
    path.join(submoduleRoot, 'packages'),
    path.join(submoduleRoot, 'packages-runtime'),
    path.join(submoduleRoot, 'packages-private'),
    path.join(submoduleRoot, 'mpcore', 'packages'),
    path.join(submoduleRoot, '@weapp-core'),
    path.join(submoduleRoot, 'apps'),
    path.join(submoduleRoot, 'e2e-apps'),
  ]
  for (const packageRoot of packageRoots) {
    for (const packageDir of listPackageDirs(packageRoot)) {
      linkModulesDir(path.join(packageDir, 'node_modules'))
    }
  }
  return true
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  ensureSubmoduleNodeModules()
}
