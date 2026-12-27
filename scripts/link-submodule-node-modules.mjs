import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

/**
 * 核心包源码位于 `weapp-vite/packages/*`，部分核心测试按 `../../node_modules` 查找仓库根依赖。
 * 依赖统一安装在生态仓根 `node_modules`，这里在子模块根补一个目录链接指向它。
 */
export function ensureSubmoduleNodeModules(root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')) {
  const submoduleRoot = path.join(root, 'weapp-vite')
  const rootModules = path.join(root, 'node_modules')
  const linkPath = path.join(submoduleRoot, 'node_modules')

  if (!fs.existsSync(path.join(submoduleRoot, 'package.json')) || !fs.existsSync(rootModules)) {
    return false
  }

  const stats = fs.lstatSync(linkPath, { throwIfNoEntry: false })
  if (stats) {
    if (!stats.isSymbolicLink()) {
      return false
    }
    const currentTarget = fs.realpathSync(linkPath)
    if (currentTarget === fs.realpathSync(rootModules)) {
      return true
    }
    fs.unlinkSync(linkPath)
  }

  fs.symlinkSync(rootModules, linkPath, process.platform === 'win32' ? 'junction' : 'dir')
  return true
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  ensureSubmoduleNodeModules()
}
