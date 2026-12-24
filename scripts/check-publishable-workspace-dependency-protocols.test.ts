import { describe, expect, it } from 'vitest'
import { collectWorkspaceProtocolViolations } from './check-publishable-workspace-dependency-protocols'

const workspacePackageNames = new Set([
  '@wevu/json-render',
  '@wevu/json-render-components',
  'wevu',
  'weapp-vite',
])

describe('publishable workspace dependency protocols', () => {
  it('keeps peer dependencies on wevu and weapp-vite caret-aware', () => {
    expect(collectWorkspaceProtocolViolations({
      file: 'packages-runtime/demo/package.json',
      packageJson: {
        name: '@wevu/demo',
        peerDependencies: { 'wevu': 'workspace:^', 'weapp-vite': 'workspace:^' },
      },
      workspacePackageNames,
    })).toEqual([])

    expect(collectWorkspaceProtocolViolations({
      file: 'packages-runtime/demo/package.json',
      packageJson: {
        name: '@wevu/demo',
        peerDependencies: { wevu: 'workspace:*' },
      },
      workspacePackageNames,
    })).toEqual([
      expect.stringContaining('peerDependencies.wevu=workspace:* (expected workspace:^)'),
    ])
  })

  it('requires workspace:* for other local dependencies and plugins', () => {
    const violations = collectWorkspaceProtocolViolations({
      file: 'packages-runtime/demo/package.json',
      packageJson: {
        name: '@wevu/demo',
        dependencies: { '@wevu/json-render-components': 'workspace:^' },
        devDependencies: { '@wevu/json-render': '^0.1.0' },
        peerDependencies: { '@wevu/json-render': 'workspace:^' },
      },
      workspacePackageNames,
    })
    expect(violations).toHaveLength(3)
    expect(violations.join('\n')).toContain('dependencies.@wevu/json-render-components=workspace:^ (expected workspace:*)')
    expect(violations.join('\n')).toContain('devDependencies.@wevu/json-render=^0.1.0 (expected workspace:*)')
    expect(violations.join('\n')).toContain('peerDependencies.@wevu/json-render=workspace:^ (expected workspace:*)')
  })

  it('ignores private packages and external dependencies', () => {
    expect(collectWorkspaceProtocolViolations({
      file: 'packages-runtime/demo/package.json',
      packageJson: {
        name: '@wevu/demo',
        private: true,
        dependencies: { '@wevu/json-render': '^0.1.0' },
      },
      workspacePackageNames,
    })).toEqual([])

    expect(collectWorkspaceProtocolViolations({
      file: 'packages-runtime/demo/package.json',
      packageJson: {
        name: '@wevu/demo',
        dependencies: { vue: '^3.5.48' },
      },
      workspacePackageNames,
    })).toEqual([])
  })
})
