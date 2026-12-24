import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { it } from 'vitest'
import {
  collectChangesetPackages as collectChangesetPackagesFromUtils,
  extractChangesetPackages,
  hasReleaseArtifactsForPackage,
} from './changeset-utils'
import {
  collectPublishableWorkspaceChangesetIssues,
  collectPublishableWorkspacePackages,
  isCurrentModuleEntry,
  isPublishableWorkspaceManifestPath,
  isReleaseWorthyWorkspaceFile,
} from './check-publishable-workspace-changeset'

it('extractChangesetPackages reads package names from frontmatter', () => {
  const packages = extractChangesetPackages([
    '---',
    '"@wevu/a2ui": patch',
    '\'@wevu/bloub\': minor',
    '---',
    '',
    'summary',
  ].join('\n'))

  assert.deepEqual(packages, ['@wevu/a2ui', '@wevu/bloub'])
})

it('collectChangesetPackages ignores deleted changeset files', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ecosystem-changeset-'))
  const existingFile = path.join(root, 'existing.md')
  await fs.writeFile(existingFile, [
    '---',
    '"@wevu/bloub": patch',
    '---',
    '',
    'fix: 修复公开包的行为',
  ].join('\n'))

  try {
    const packages = await collectChangesetPackagesFromUtils([
      existingFile,
      path.join(root, 'missing.md'),
    ])
    assert.deepEqual([...packages], ['@wevu/bloub'])
  }
  finally {
    await fs.rm(root, { force: true, recursive: true })
  }
})

it('hasReleaseArtifactsForPackage detects release-generated package files', () => {
  assert.equal(
    hasReleaseArtifactsForPackage([
      'packages-runtime/bloub/package.json',
      'packages-runtime/bloub/CHANGELOG.md',
    ], 'packages-runtime/bloub'),
    true,
  )
  assert.equal(
    hasReleaseArtifactsForPackage([
      'packages-runtime/bloub/src/index.ts',
    ], 'packages-runtime/bloub'),
    false,
  )
})

it('isCurrentModuleEntry resolves relative argv paths without throwing', () => {
  const entryArg = path.relative(process.cwd(), path.resolve(process.cwd(), 'scripts/check-publishable-workspace-changeset.ts'))
  const moduleUrl = pathToFileURL(path.resolve(process.cwd(), entryArg)).href

  assert.equal(isCurrentModuleEntry(entryArg, moduleUrl), true)
  assert.equal(isCurrentModuleEntry('scripts/other-script.ts', moduleUrl), false)
  assert.equal(isCurrentModuleEntry(undefined, moduleUrl), false)
})

it('only accepts ecosystem publishable workspace manifests', () => {
  assert.equal(isPublishableWorkspaceManifestPath('packages-runtime/bloub/package.json'), true)
  assert.equal(isPublishableWorkspaceManifestPath('packages-runtime/bloub/test/fixtures/package.json'), false)
  assert.equal(isPublishableWorkspaceManifestPath('packages/weapp-vite/package.json'), false)
  assert.equal(isPublishableWorkspaceManifestPath('apps/wevu-a2ui-demo/package.json'), false)
})

it('keeps tests, docs, configs and generated artifacts out of release-worthy files', () => {
  const dir = 'packages-runtime/bloub'
  assert.equal(isReleaseWorthyWorkspaceFile(`${dir}/src/index.ts`, dir), true)
  for (const file of [
    `${dir}/test/index.ts`,
    `${dir}/src/index.test.ts`,
    `${dir}/dist/index.js`,
    `${dir}/README.md`,
    `${dir}/CHANGELOG.md`,
    `${dir}/tsconfig.json`,
    `${dir}/vitest.config.ts`,
  ]) {
    assert.equal(isReleaseWorthyWorkspaceFile(file, dir), false, file)
  }
})

it('requires changesets for changed packages and their release dependency graph', () => {
  const packages = [
    {
      dir: 'packages-runtime/json-render',
      name: '@wevu/json-render',
      localWorkspaceDependencies: ['@wevu/json-render-components'],
    },
    {
      dir: 'packages-runtime/json-render-components',
      name: '@wevu/json-render-components',
      localWorkspaceDependencies: [],
    },
  ]
  const changedFiles = [
    'packages-runtime/json-render/src/index.ts',
    'packages-runtime/json-render-components/src/index.ts',
  ]

  const missing = collectPublishableWorkspaceChangesetIssues({
    packages,
    changedFiles,
    changesetPackages: new Set(),
  })
  assert.equal(missing.length, 1)
  assert.match(missing[0]!, /Missing in changesets: @wevu\/json-render, @wevu\/json-render-components/)

  const graph = collectPublishableWorkspaceChangesetIssues({
    packages,
    changedFiles,
    changesetPackages: new Set(['@wevu/json-render']),
  })
  assert.equal(graph.length, 2)
  assert.match(graph.join('\n'), /Missing in changesets: @wevu\/json-render-components/)
  assert.match(graph.join('\n'), /@wevu\/json-render -> @wevu\/json-render-components/)

  assert.deepEqual(collectPublishableWorkspaceChangesetIssues({
    packages,
    changedFiles,
    changesetPackages: new Set(['@wevu/json-render', '@wevu/json-render-components']),
  }), [])
})

it('collects the ecosystem publishable packages and local dependency graph', async () => {
  const packages = await collectPublishableWorkspacePackages()
  assert.deepEqual(packages.map(pkg => pkg.name), [
    '@wevu/a2ui',
    '@wevu/bloub',
    '@wevu/echarts',
    '@wevu/json-render',
    '@wevu/json-render-components',
    '@wevu/hooks',
    '@wevu/pixijs',
  ])
  assert.deepEqual(
    packages.find(pkg => pkg.name === '@wevu/json-render')?.localWorkspaceDependencies,
    ['@wevu/json-render-components'],
  )
  assert.deepEqual(
    packages.find(pkg => pkg.name === '@wevu/hooks')?.localWorkspaceDependencies,
    [],
  )
})
