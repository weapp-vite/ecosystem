import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildManifest, docsRoot, manifestPath, verifyManifest } from '../../ecosystem-docs/scripts/manifest.mjs'

const repoRoot = path.resolve(import.meta.dirname, '../..')
const read = relative => readFileSync(path.join(docsRoot, relative), 'utf8')

describe('ecosystem docs bundle', () => {
  it('keeps manifest sha256 digests aligned with bundle files', async () => {
    expect(await verifyManifest()).toEqual([])
    const generated = await buildManifest()
    expect(generated.files.map(file => file.path)).toEqual(
      JSON.parse(readFileSync(manifestPath, 'utf8')).files.map(file => file.path),
    )
  })

  it('exposes every restored package page through the generated sidebar', () => {
    const sidebar = JSON.parse(read('sidebar.json'))
    const pages = sidebar.packages.map(item => item.link.replace(/^\/packages\//, 'website/packages/'))
    for (const page of pages) {
      expect(existsSync(path.join(docsRoot, `${page}.md`)), page).toBe(true)
    }
    expect(sidebar.wevu[0]?.items?.map(item => item.link)).toEqual(
      sidebar.packages
        .filter(item => ['wevu-hooks', 'wevu-echarts', 'wevu-pixijs', 'wevu-a2ui', 'wevu-bloub']
          .some(name => item.link === `/packages/${name}`))
        .map(item => item.link),
    )
  })

  it('points GitHub source links at the ecosystem repository', () => {
    for (const file of JSON.parse(readFileSync(manifestPath, 'utf8')).files) {
      if (!file.path.endsWith('.md')) {
        continue
      }
      const content = read(file.path)
      expect(content, file.path).not.toContain('github.com/weapp-vite/weapp-vite/')
    }
  })

  it('keeps /packages/ internal links resolvable from either repository', () => {
    for (const file of JSON.parse(readFileSync(manifestPath, 'utf8')).files) {
      if (!file.path.endsWith('.md')) {
        continue
      }
      const content = read(file.path)
      for (const match of content.matchAll(/\]\((\/packages\/[^)#?]+)(?:#[^)]*)?\)/g)) {
        const raw = match[1].replace(/^\//, '').replace(/\/$/, '')
        const target = raw.endsWith('.md') ? raw : `${raw}.md`
        const inBundle = existsSync(path.join(docsRoot, 'website', target))
          || existsSync(path.join(docsRoot, 'website', raw, 'index.md'))
        const inCore = existsSync(path.join(repoRoot, 'weapp-vite/website', target))
          || existsSync(path.join(repoRoot, 'weapp-vite/website', raw, 'index.md'))
        expect(inBundle || inCore, `${file.path} -> ${match[1]}`).toBe(true)
      }
    }
  })
})
