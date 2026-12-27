import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

/**
 * 核心包源码位于 `weapp-vite/packages/*`，部分核心测试按 `../../node_modules` 查找仓库根依赖。
 * 依赖统一安装在生态仓根 `node_modules`；这里在子模块根创建一个真实的 node_modules 目录，
 * 内部逐项链接根依赖（不链接 `.pnpm` 等状态文件）。目录本身保持真实目录，避免 pnpm 拒绝符号链接的任务状态目录。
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
      fs.symlinkSync(source, destination, linkType)
    }
  }
  for (const entry of fs.readdirSync(rootModules)) {
    if (entry.startsWith('.')) {
      continue
    }
    const source = path.join(rootModules, entry)
    const destination = path.join(targetModules, entry)
    if (!entry.startsWith('@')) {
      linkEntry(source, destination)
      continue
    }
    // 作用域目录保持真实目录，避免 pnpm 向软链接目录 hoist 时报错。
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
  return true
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  ensureSubmoduleNodeModules()
}
