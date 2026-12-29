import { globSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

it('declares a non-placeholder WeChat AppID in each E2E app and fixture', () => {
  const root = fileURLToPath(new URL('../..', import.meta.url))
  const files = globSync([
    'apps/*/project.config.json',
  ], { cwd: root }).sort()

  expect(files).not.toHaveLength(0)
  for (const file of files) {
    const { appid } = JSON.parse(readFileSync(join(root, file), 'utf8'))
    expect(appid, file.replaceAll('\\', '/')).toMatch(/^wx[\da-f]{16}$/u)
  }
})
