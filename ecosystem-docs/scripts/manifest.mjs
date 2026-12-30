import { createHash } from 'node:crypto'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

/** 生态仓文档包根目录；主仓构建期按 manifest 校验并拉取其中声明的文件。 */
export const docsRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const manifestPath = path.join(docsRoot, 'manifest.json')

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')

async function collectFiles(dir) {
  const result = []
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const absolute = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      result.push(...await collectFiles(absolute))
    }
    else if (entry.name !== 'manifest.json') {
      result.push(absolute)
    }
  }
  return result.sort()
}

/** 收集除 manifest.json 之外的所有文档包文件，并生成带 sha256 的清单。 */
export async function buildManifest() {
  const files = []
  for (const absolute of await collectFiles(path.join(docsRoot, 'website'))) {
    const relative = path.relative(docsRoot, absolute).replaceAll('\\', '/')
    files.push({ path: relative, sha256: sha256(await readFile(absolute)) })
  }
  const sidebarAbsolute = path.join(docsRoot, 'sidebar.json')
  files.push({
    path: 'sidebar.json',
    sha256: sha256(await readFile(sidebarAbsolute)),
  })
  files.sort((a, b) => a.path.localeCompare(b.path))
  return {
    schemaVersion: 1,
    site: 'website',
    sourceRepository: 'weapp-vite/ecosystem',
    files,
  }
}

/** 校验清单与实际文件一致，返回不匹配的路径列表。 */
export async function verifyManifest() {
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  const mismatches = []
  for (const file of manifest.files) {
    if (!/^(?:website\/|sidebar\.json$)/.test(file.path)) {
      mismatches.push(`${file.path}: unexpected path`)
      continue
    }
    const bytes = await readFile(path.join(docsRoot, file.path)).catch(() => null)
    if (!bytes || sha256(bytes) !== file.sha256) {
      mismatches.push(`${file.path}: sha256 mismatch or missing`)
    }
  }
  const expected = (await buildManifest()).files.map(file => file.path).sort()
  const declared = manifest.files.map(file => file.path).sort()
  for (const file of expected) {
    if (!declared.includes(file)) {
      mismatches.push(`${file}: missing from manifest`)
    }
  }
  for (const file of declared) {
    if (!expected.includes(file)) {
      mismatches.push(`${file}: extra in manifest`)
    }
  }
  return mismatches
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const mode = process.argv[2] ?? 'verify'
  if (mode === 'generate') {
    await writeFile(manifestPath, `${JSON.stringify(await buildManifest(), null, 2)}\n`, 'utf8')
    console.log(`Generated ${manifestPath}`)
  }
  else {
    const mismatches = await verifyManifest()
    if (mismatches.length) {
      console.error(`Manifest verification failed:\n${mismatches.join('\n')}`)
      process.exitCode = 1
    }
    else {
      console.log('Ecosystem docs manifest verified')
    }
  }
}
