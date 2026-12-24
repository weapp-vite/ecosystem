/* eslint-disable e18e/ban-dependencies -- e2e 测试需要 execa 驱动 CLI 构建。 */
import type { Component as ComponentJson, Page as PageJson } from '@weapp-core/schematics'
import { fs } from '@weapp-core/shared/node'
import { execa } from 'execa'
import path from 'pathe'
import { describe, expect, it } from 'vitest'

const CLI_PATH = path.resolve(import.meta.dirname, '../../weapp-vite/packages/weapp-vite/bin/weapp-vite.js')
const APP_ROOT = path.resolve(import.meta.dirname, '../../apps/wevu-vue-demo')
const DIST_ROOT = path.join(APP_ROOT, 'dist')
const PAGE_ROOT = path.join(DIST_ROOT, 'pages/wevu/avatars')

async function runBuild() {
  await fs.remove(DIST_ROOT)
  await execa('node', [CLI_PATH, 'build', APP_ROOT, '--platform', 'weapp', '--skipNpm'], {
    stdio: 'inherit',
    cwd: APP_ROOT,
  })
}

describe('e2e app: wevu-vue-demo (@wevu/bloub)', { concurrent: false }, () => {
  it('compiles the Bloub demo page, external component, and image assets', async () => {
    await runBuild()

    const pageJson = await fs.readJson(path.join(PAGE_ROOT, 'index.json')) as PageJson
    const pageWxml = await fs.readFile(path.join(PAGE_ROOT, 'index.wxml'), 'utf-8')
    const pageWxss = await fs.readFile(path.join(PAGE_ROOT, 'index.wxss'), 'utf-8')

    const componentEntry = pageJson.usingComponents?.bloub as string
    expect(componentEntry).toMatch(/^\/weapp_vite_external\/[^/]+\/index$/)
    expect(pageJson.navigationBarTitleText).toBe('Wevu 头像')

    const componentDir = path.join(DIST_ROOT, path.dirname(componentEntry.slice(1)))
    const componentJson = await fs.readJson(path.join(componentDir, 'index.json')) as ComponentJson
    const componentWxml = await fs.readFile(path.join(componentDir, 'index.wxml'), 'utf-8')
    const componentJs = await fs.readFile(path.join(componentDir, 'index.js'), 'utf-8')
    const componentWxss = await fs.readFile(path.join(componentDir, 'index.wxss'), 'utf-8')

    expect(componentJson.component).toBe(true)
    expect(componentWxml).toContain('class="tint-canvas"')
    expect(componentWxml).toContain('class="motion"')
    expect(componentWxml).toContain('class="coat"')
    expect(componentWxml).toContain('class="trim"')
    expect(componentWxml).toContain('class="face"')
    expect(componentWxml).toContain('class="eye"')
    expect(componentWxml).toContain('class="mouth"')
    expect(componentWxml).toContain('class="badge"')
    expect(componentWxml).toContain('class="dots"')
    expect(componentWxss).toContain('.avatar')
    expect(componentWxss).toContain('.glasses .trim')
    expect(componentWxss).toContain('.tint-canvas')

    const pngNames = await fs.readdir(DIST_ROOT)
    const ghostPlush = pngNames.find(name => /^ghost-plush-.+\.png$/.test(name))
    expect(ghostPlush).toBeDefined()
    expect(componentJs).toContain(`/${ghostPlush}`)

    expect(pageWxml).toContain('<bloub character="{{bot.id}}" plush="{{variant === \'plush\'}}" state="{{activeState.id}}" size="{{148}}" paused="{{paused || hidden || !!selectedMember}}" />')
    expect(pageWxml).toContain('<bloub character="{{item.id}}" plush="{{variant === \'plush\'}}" state="idle" size="{{36}}" paused />')
    expect(pageWxml).toContain('id="mint-avatar" preset="{{characters.mint}}" state="{{wink ? \'wink\' : \'idle\'}}" size="{{112}}"')
    expect(pageWxml).toContain('id="peach-avatar" preset="{{characters.peach}}" size="{{112}}"')
    expect(pageWxml).toContain('{{paused ? \'开启动画\' : \'暂停动画\'}}')
    expect(pageWxss).toContain('.avatars')
    expect(pageWxss).toContain('.stage')
  })
})
