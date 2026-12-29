import fs from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'

const CONSTANTS_PACKAGE_NAME = '@weapp-core/constants'
const EXPECTED_SPEC = 'workspace:*'
const sections = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'] as const
/** 拆分前目录与拆分后 weapp-vite 子模块目录均纳入扫描；缺失目录按空目录处理。 */
const PACKAGE_SCAN_ROOTS = [
  'packages',
  'packages-runtime',
  '@weapp-core',
  'weapp-vite/packages',
  'weapp-vite/packages-runtime',
  'weapp-vite/@weapp-core',
] as const
const SKIPPED_DIRS = new Set(['node_modules', 'test', 'tests', 'test-d', 'fixtures', 'fixture-projects'])

async function collectPackageJsonFiles(dir: string) {
  let entries: Awaited<ReturnType<typeof fs.readdir>>
  try {
    entries = await fs.readdir(dir, { withFileTypes: true })
  }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return []
    }
    throw error
  }

  const files: string[] = []

  for (const entry of entries) {
    if (SKIPPED_DIRS.has(entry.name)) {
      continue
    }

    const fullPath = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      files.push(...await collectPackageJsonFiles(fullPath))
      continue
    }

    if (entry.isFile() && entry.name === 'package.json') {
      files.push(fullPath)
    }
  }

  return files
}

async function main() {
  const packageJsonFiles = (
    await Promise.all(PACKAGE_SCAN_ROOTS.map(dir => collectPackageJsonFiles(dir)))
  ).flat()

  const violations: string[] = []

  for (const file of packageJsonFiles) {
    const content = await fs.readFile(file, 'utf8')
    const packageJson = JSON.parse(content) as {
      name?: string
      private?: boolean
      dependencies?: Record<string, string>
      devDependencies?: Record<string, string>
      optionalDependencies?: Record<string, string>
      peerDependencies?: Record<string, string>
    }

    if (packageJson.private) {
      continue
    }

    for (const section of sections) {
      const deps = packageJson[section]
      const spec = deps?.[CONSTANTS_PACKAGE_NAME]
      if (!spec) {
        continue
      }
      if (spec !== EXPECTED_SPEC) {
        violations.push(`${path.normalize(file)} -> ${section}.${CONSTANTS_PACKAGE_NAME}=${spec}`)
      }
    }
  }

  if (violations.length > 0) {
    console.error(`Expected ${CONSTANTS_PACKAGE_NAME} to use ${EXPECTED_SPEC} in public package manifests:`)
    for (const violation of violations) {
      console.error(`- ${violation}`)
    }
    process.exitCode = 1
  }
}

await main()
