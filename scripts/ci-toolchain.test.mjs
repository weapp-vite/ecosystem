import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { readCiToolchain, validateCiToolchain } from '../.github/scripts/ci-toolchain.mjs'

describe('CI toolchain policy', () => {
  it('keeps the ecosystem runner and runtime policy valid', () => {
    const policy = readCiToolchain()
    expect(policy.runners).toEqual({
      ubuntu: 'ubuntu-latest',
      windows: 'windows-latest',
      macos: 'macos-15',
    })
    expect(policy.node.supportMajors).toEqual([22, 24, 26])
    expect(policy.parallel).toEqual({ default: 4, macos: 2 })
    expect(policy.node.preferred).toEqual({ 22: '22.23.5', 24: '24.22.3', 26: '26.13.1' })
  })

  it('rejects floating or duplicate runner labels', () => {
    const floating = structuredClone(readCiToolchain())
    floating.runners.macos = 'macos-latest'
    expect(() => validateCiToolchain(floating)).toThrow('pinned runner label')

    const duplicate = structuredClone(readCiToolchain())
    duplicate.runners.windows = duplicate.runners.ubuntu
    expect(() => validateCiToolchain(duplicate)).toThrow('unique labels')
  })

  it('rejects policy versions outside the contract and invalid parallel limits', () => {
    const version = structuredClone(readCiToolchain())
    version.version = 2
    expect(() => validateCiToolchain(version)).toThrow('Unsupported CI toolchain policy version')

    const parallel = structuredClone(readCiToolchain())
    parallel.parallel.default = 0
    expect(() => validateCiToolchain(parallel)).toThrow('positive integers')
  })

  it('keeps the policy source in the repository', () => {
    expect(JSON.parse(readFileSync(new URL('../.github/ci-toolchain.json', import.meta.url), 'utf8')).version).toBe(1)
  })
})
