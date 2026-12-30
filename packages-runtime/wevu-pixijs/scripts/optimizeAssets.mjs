#!/usr/bin/env node
import process from 'node:process'
import { parseArgs } from 'node:util'
import { packAtlas } from './optimizeAssets/atlas.mjs'
import { check } from './optimizeAssets/files.mjs'
import { optimizeModel } from './optimizeAssets/model.mjs'
import { optimizeTexture } from './optimizeAssets/texture.mjs'

export { optimizeModel, optimizeTexture, packAtlas }

const usage = `离线资产处理（只创建新文件，输出目录须已存在）
  wevu-assets model scene.gltf scene.glb
  wevu-assets model scene.glb scene.gltf
  wevu-assets model scene.glb hero.wva [--mesh 0] [--primitive 0]
  wevu-assets texture hero.png hero.ktx2 [--format bc1|bc3|rgba8] [--linear]
  wevu-assets atlas sprites.json hero.png star.png [--size 2048] [--padding 1]

模型：未压缩 glTF 2.0 三角网格；.glb/.gltf 使用 EXT_meshopt_compression，
      .wva 仅导出一个局部图元。外部资源必须位于模型目录内。
图片：非交错 PNG，最大 4096 × 4096。KTX2 默认 sRGB、完整 mip 链，
      不透明图用 BC1，含透明度用 BC3。图集生成同名 PNG，帧名含扩展名。`

function integer(value) {
  if (value === undefined) {
    return undefined
  }
  check(/^\d+$/.test(value) && Number.isSafeInteger(Number(value)), `Expected a non-negative integer: ${value}`)
  return Number(value)
}

async function run(command, args) {
  const string = { type: 'string' }
  const options = {
    model: { mesh: string, primitive: string },
    texture: { format: string, linear: { type: 'boolean' } },
    atlas: { size: string, padding: string },
  }
  check(Object.hasOwn(options, command), 'Expected model, texture or atlas')
  const { positionals, values } = parseArgs({ args, options: options[command], allowPositionals: true })
  if (command === 'atlas') {
    const [output, ...inputs] = positionals
    check(output && inputs.length, 'Expected atlas.json and one or more PNG files')
    return packAtlas(inputs, output, { size: integer(values.size), padding: integer(values.padding) })
  }
  check(positionals.length === 2, 'Expected input and output filenames')
  const [input, output] = positionals
  if (command === 'model') {
    return optimizeModel(input, output, { mesh: integer(values.mesh), primitive: integer(values.primitive) })
  }
  return optimizeTexture(input, output, values)
}

if (import.meta.main) {
  const [command, ...args] = process.argv.slice(2)
  if (command === '--help' || command === '-h') {
    console.log(usage)
  }
  else {
    try {
      console.log(JSON.stringify(await run(command, args)))
    }
    catch (error) {
      console.error(`wevu-assets: ${error.message}\n${usage}`)
      process.exitCode = 1
    }
  }
}
