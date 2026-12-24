import { describe, expect, it } from 'vitest'
import { buildCiPlatformMatrices } from '../.github/scripts/ci-platforms.mjs'
import { readCiToolchain } from '../.github/scripts/ci-toolchain.mjs'

const policy = readCiToolchain()
const rows = matrix => matrix.map(row => `${row.os}/node-${row.node}`)

describe('CI platform matrices', () => {
  it('keeps pull requests cross-platform with scoped lint, types and latest-major coverage', () => {
    const { quality, coverage, headless } = buildCiPlatformMatrices(policy, { mode: 'pr' })
    expect(rows(quality)).toEqual([
      'ubuntu-latest/node-22',
      'windows-latest/node-22',
      'macos-15/node-22',
      'ubuntu-latest/node-24',
      'ubuntu-latest/node-26',
    ])
    expect(quality.filter(row => row.run_lint).map(row => `${row.os}/${row.node}`)).toEqual(['ubuntu-latest/22'])
    expect(quality.filter(row => row.run_types).map(row => `${row.os}/${row.node}`)).toEqual(['ubuntu-latest/24'])
    expect(rows(coverage)).toEqual(['ubuntu-latest/node-24'])
    expect(rows(headless)).toEqual(['ubuntu-latest/node-22', 'windows-latest/node-22', 'macos-15/node-22'])
  })

  it('keeps scheduled and manual full runs on every supported OS and Node major', () => {
    const { quality, coverage, headless } = buildCiPlatformMatrices(policy, { mode: 'full' })
    const expected = ['22', '24', '26'].flatMap(node => ['ubuntu-latest', 'windows-latest', 'macos-15'].map(os => `${os}/node-${node}`))
    expect(rows(quality)).toEqual(expected)
    expect(quality.filter(row => row.run_lint).map(row => row.node)).toEqual(['22'])
    expect(quality.filter(row => row.run_types).map(row => row.node)).toEqual(['24'])
    expect(rows(coverage)).toEqual(['ubuntu-latest/node-24', 'windows-latest/node-24', 'macos-15/node-24'])
    expect(rows(headless)).toEqual(expected)
  })
})
