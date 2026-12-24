import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PACKAGES_DIR = path.join(ROOT_DIR, 'packages-runtime')
const ECOSYSTEM_REPO = 'git+https://github.com/weapp-vite/ecosystem.git'
const ECOSYSTEM_ISSUES = 'https://github.com/weapp-vite/ecosystem/issues'
const UPSTREAM_REPOSITORY = 'github.com/weapp-vite/weapp-vite'

const errors = []
const checkArtifacts = process.argv.includes('--artifacts')

function check(condition, message) {
  if (!condition) {
    errors.push(message)
  }
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

function checkRepositoryMetadata(manifest, label) {
  check(manifest.repository?.url === ECOSYSTEM_REPO, `${label}: repository.url 应指向 ecosystem 仓库`)
  check(manifest.bugs?.url === ECOSYSTEM_ISSUES, `${label}: bugs.url 应指向 ecosystem issues`)
  if (manifest.homepage) {
    check(!manifest.homepage.includes(UPSTREAM_REPOSITORY), `${label}: homepage 仍指向原仓`)
  }
}

function isExistingPath(file) {
  return fs.existsSync(file)
}

function hasMatchingExportFile(packageDir, target) {
  const wildcardIndex = target.indexOf('*')
  const prefix = target.slice(0, wildcardIndex)
  const directory = path.join(packageDir, prefix.endsWith('/') ? prefix.slice(0, -1) : path.dirname(prefix))
  const pattern = new RegExp(`^${target.split('*').map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`)
  const stack = [directory]
  while (stack.length > 0) {
    const current = stack.pop()
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const fullPath = path.join(current, entry.name)
      if (entry.isDirectory()) {
        stack.push(fullPath)
      }
      else if (entry.isFile()) {
        const relativePath = `./${path.relative(packageDir, fullPath).split(path.sep).join('/')}`
        if (pattern.test(relativePath)) {
          return true
        }
      }
    }
  }
  return false
}

function checkExportTarget(target, packageDir, label, exportName) {
  if (typeof target === 'string') {
    if (!target.startsWith('./')) {
      return
    }
    const wildcardIndex = target.indexOf('*')
    if (wildcardIndex >= 0) {
      const prefix = target.slice(0, wildcardIndex)
      const directory = path.join(packageDir, prefix.endsWith('/') ? prefix.slice(0, -1) : path.dirname(prefix))
      check(isExistingPath(directory), `${label}: export ${exportName} 的产物目录 ${target} 不存在`)
      if (isExistingPath(directory)) {
        check(hasMatchingExportFile(packageDir, target), `${label}: export ${exportName} 的产物 ${target} 未匹配到文件`)
      }
      return
    }
    check(isExistingPath(path.join(packageDir, target)), `${label}: export ${exportName} 指向的产物 ${target} 不存在`)
    return
  }
  if (Array.isArray(target)) {
    for (const item of target) {
      checkExportTarget(item, packageDir, label, exportName)
    }
    return
  }
  if (target && typeof target === 'object') {
    for (const item of Object.values(target)) {
      checkExportTarget(item, packageDir, label, exportName)
    }
  }
}

function checkPackageArtifacts(manifest, packageDir, label) {
  const files = Array.isArray(manifest.files) ? manifest.files : []
  check(files.length > 0, `${label}: 应声明 files 发布清单`)
  for (const entry of files) {
    check(isExistingPath(path.join(packageDir, entry)), `${label}: files 声明的 ${entry} 不存在`)
  }
  for (const field of ['main', 'module', 'types']) {
    const target = manifest[field]
    if (typeof target === 'string') {
      check(isExistingPath(path.join(packageDir, target)), `${label}: ${field} 指向的 ${target} 不存在`)
    }
  }
  if (manifest.exports && typeof manifest.exports === 'object') {
    for (const [exportName, target] of Object.entries(manifest.exports)) {
      checkExportTarget(target, packageDir, label, exportName)
    }
  }
}

const rootManifest = readJson(path.join(ROOT_DIR, 'package.json'))
checkRepositoryMetadata(rootManifest, 'package.json')

const packageDirs = fs.readdirSync(PACKAGES_DIR, { withFileTypes: true })
  .filter(entry => entry.isDirectory())
  .map(entry => entry.name)
  .filter(name => fs.existsSync(path.join(PACKAGES_DIR, name, 'package.json')))

for (const dir of packageDirs) {
  const file = path.join(PACKAGES_DIR, dir, 'package.json')
  const manifest = readJson(file)
  const label = `packages-runtime/${dir}`

  checkRepositoryMetadata(manifest, label)
  check(
    typeof manifest.description === 'string' && manifest.description.length >= 10,
    `${label}: description 缺失或过短`,
  )
  check(
    Array.isArray(manifest.keywords) && manifest.keywords.length >= 3,
    `${label}: keywords 至少需要三个`,
  )
  check(
    Boolean(manifest.homepage),
    `${label}: homepage 缺失`,
  )
  check(
    manifest.engines?.node === rootManifest.engines?.node,
    `${label}: engines.node 应与根清单一致`,
  )
  check(
    manifest.repository?.directory === `packages-runtime/${dir}`,
    `${label}: repository.directory 应为 packages-runtime/${dir}`,
  )
  check(manifest.publishConfig?.access === 'public', `${label}: publishConfig.access 应为 public`)
  check(
    manifest.publishConfig?.registry === 'https://registry.npmjs.org',
    `${label}: publishConfig.registry 应为 npm 官方源`,
  )

  for (const [name, range] of Object.entries(manifest.peerDependencies ?? {})) {
    if ((name === 'wevu' || name === 'weapp-vite') && range === 'workspace:*') {
      errors.push(`${label}: peerDependencies.${name} 不应使用 workspace:*，发布后会变成精确版本`)
    }
  }
  if (checkArtifacts) {
    checkPackageArtifacts(manifest, path.dirname(file), label)
  }
}

if (errors.length > 0) {
  console.error(errors.join('\n'))
  process.exitCode = 1
}
else {
  console.log(`Checked ${packageDirs.length} ecosystem packages${checkArtifacts ? ' artifacts' : ''}.`)
}
