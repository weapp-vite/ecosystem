import { readFileSync } from 'node:fs'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const policyPath = fileURLToPath(new URL('../ci-toolchain.json', import.meta.url))

function readPolicy() {
  const raw = process.env.CI_TOOLCHAIN_POLICY?.trim()
  return raw ? JSON.parse(raw) : JSON.parse(readFileSync(policyPath, 'utf8'))
}

function platformRows(policy, node, options = {}) {
  return ['ubuntu', 'windows', 'macos'].map((platform) => {
    const os = policy.runners[platform]
    const row = { os, node: String(node) }
    if (options.flags) {
      const major = String(node)
      row.run_lint = platform === 'ubuntu' && major === String(policy.node.supportMajors[0])
      row.run_types = platform === 'ubuntu' && major === String(policy.node.ci)
    }
    return row
  })
}

/** 生成 PR 与完整验证的跨平台矩阵，矩阵节点选择器统一来自共享工具链策略。 */
export function buildCiPlatformMatrices(policy, { mode = 'pr' } = {}) {
  const full = mode === 'full'
  const firstMajor = policy.node.supportMajors[0]
  const ciMajor = String(policy.node.ci)

  const quality = full
    ? policy.node.supportMajors.flatMap(major => platformRows(policy, major, { flags: true }))
    : [
        ...platformRows(policy, firstMajor, { flags: true }),
        { os: policy.runners.ubuntu, node: ciMajor, run_lint: false, run_types: true },
        ...(policy.node.supportMajors.length > 2
          ? [{ os: policy.runners.ubuntu, node: String(policy.node.supportMajors[2]), run_lint: false, run_types: false }]
          : []),
      ]

  const coverage = full
    ? platformRows(policy, ciMajor)
    : [{ os: policy.runners.ubuntu, node: ciMajor }]

  const headless = full
    ? policy.node.supportMajors.flatMap(major => platformRows(policy, major))
    : platformRows(policy, firstMajor)

  return {
    quality,
    coverage,
    headless,
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const mode = process.argv[2] === 'full' ? 'full' : 'pr'
  const matrices = buildCiPlatformMatrices(readPolicy(), { mode })
  process.stdout.write([
    `quality_matrix=${JSON.stringify(matrices.quality)}`,
    `coverage_matrix=${JSON.stringify(matrices.coverage)}`,
    `headless_matrix=${JSON.stringify(matrices.headless)}`,
    '',
  ].join('\n'))
}
