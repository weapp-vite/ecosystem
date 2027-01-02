import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import MagicString from 'magic-string'
import { defineConfig } from 'tsdown'
import ts from 'typescript'

// JS 压缩器不处理 GLSL。只缩短内置 PBR 管线私有的 a*/v*/u* 绑定，
// 宿主绑定、跨阶段变量和 shader 共享稳定的名字；不经过用户材质。
const binding = /\b[avu][A-Z]\w*\b/g
const shaders = ['light/shaders', 'sky/shaders', 'cinema/shaders', 'screenSpaceShaders'].map(path => readFileSync(new URL(`./src/studio/${path}.ts`, import.meta.url), 'utf8')).join('\n')
const fields = new Map<string, string>()
for (const name of new Set(shaders.match(binding))) {
  fields.set(name, `Z${fields.size.toString(36)}`)
}

// 私有 GLSL 片段会跨文件拼接。只改写内建着色器中显式声明的名字，
// 绑定仍用上面的宿主映射；跳过分量选择（如 .rgb）以及已有名字。
const locals = new Map<string, string>()
const used = new Set(shaders.match(/\b[A-Z]\w*\b/g))
let cursor = 0
function reserve(name: string) {
  if (fields.has(name) || locals.has(name) || name === 'main' || name.startsWith('gl_')) {
    return
  }
  let label: string
  do {
    label = cursor < 26 ? String.fromCharCode(65 + cursor) : `Q${(cursor - 26).toString(36)}`
    cursor++
  } while (used.has(label) || label.startsWith('Z'))
  if (label.length < name.length) {
    locals.set(name, label)
  }
}
reserve('PBR_COORD')
for (const match of shaders.replace(/\/\/[^\n]*/g, '').matchAll(/\b(?:float|int|vec[234]|mat[234])\s+([A-Za-z]\w+)\b/g)) {
  reserve(match[1]!)
}

function compactShader(text: string) {
  return text.split(/(\n[ \t]*#[^\n]*)/g).map((part, i) => {
    if (i % 2) {
      return `${part}\n`
    }
    const line = part.replace(/\/\/[^\n]*/g, '').replace(/\s+/g, ' ')
    return line.replace(/ *([{}(),;=<>*?:]) */g, '$1').replace(/ ([+\-/]) /g, '$1').replace(/\b0\.(?=\d)/g, '.').replace(/\b([1-9]\d*)\.0\b/g, '$1.')
  }).join('')
}

// 在编译阶段合并高频内置函数引用。只匹配直接访问，按消费入口摇树，保留 ES2018 目标。
const intrinsic = fileURLToPath(new URL('./src/intrinsics.ts', import.meta.url))
export default defineConfig({
  inputOptions: {
    transform: {
      inject: {
        'Math.fround': [intrinsic, 'fround'],
        'Math.hypot': [intrinsic, 'hypot'],
        'Math.min': [intrinsic, 'min'],
        'Math.round': [intrinsic, 'round'],
        'Number.isFinite': [intrinsic, 'isFinite'],
        'Number.isSafeInteger': [intrinsic, 'isSafeInteger'],
        'Number.isInteger': [intrinsic, 'isInteger'],
      },
    },
  },
  plugins: [{
    name: 'compact-studio-glsl',
    transform(source, id) {
      if (!/[/\\]studio[/\\](?:light|sky|cinema|screenSpace|screenSpaceShaders)(?:[/\\](?:advanced|pass|resources|composer|shaders|shadows))?\.ts$/.test(id)) {
        return
      }
      const shader = /[sS]haders\.ts$/.test(id)
      const file = ts.createSourceFile(id, source, ts.ScriptTarget.Latest, true)
      const output = new MagicString(source)
      function visit(node: ts.Node) {
        if (ts.isTemplateLiteralToken(node) || ts.isStringLiteral(node) || ts.isIdentifier(node)) {
          const template = ts.isTemplateLiteralToken(node)
          const quote = Number(!ts.isIdentifier(node))
          const start = node.getStart(file) + quote
          const end = node.end - (ts.isTemplateHead(node) || ts.isTemplateMiddle(node) ? 2 : quote)
          const input = source.slice(start, end)
          const code = shader && template ? compactShader(input) : input
          const body = shader && (template || (ts.isStringLiteral(node) && !ts.isImportDeclaration(node.parent)))
            ? code.replace(/(?<!\.)\b[a-z_]\w*\b/gi, token => locals.get(token) ?? token)
            : code
          const result = body.replace(binding, name => fields.get(name) ?? name)
          if (result !== input) {
            output.overwrite(start, end, result)
          }
        }
        else {
          ts.forEachChild(node, visit)
        }
      }
      visit(file)
      return { code: output.toString(), map: output.generateMap({ hires: true }) }
    },
  }],
  entry: {
    'index': './src/index.ts',
    // 保留独立的宿主依赖边界，按需导入物理等功能时可完整移除 Wevu 页面钩子。
    'pageHooks': './src/wevu.ts',
    '2d': './src/2d/index.ts',
    'effects': './src/effects.ts',
    'studio': './src/studio.ts',
    'audio': './src/audio.ts',
    'ui': './src/ui.ts',
    'vfx': './src/vfx.ts',
    'physicsVehicle': './src/physicsVehicle.ts',
    'physicsAdvanced': './src/physicsAdvanced.ts',
    'physicsSpace': './src/physicsSpace.ts',
    'physicsExt': './src/physicsExt.ts',
    'devtools': './src/devtools.ts',
    'resources': './src/resources.ts',
    'save': './src/save.ts',
    'progression': './src/progression.ts',
    'combat': './src/combat.ts',
    'story': './src/story.ts',
    'ai': './src/ai.ts',
    'net': './src/net.ts',
    'landscape': './src/landscape.ts',
    'world': './src/world.ts',
    'spatial': './src/studio/spatial.ts',
    'graphics': './src/studio/graphics.ts',
    'monitor': './src/studio/monitor.ts',
    'replay': './src/studio/replay.ts',
    'runtimeRig': './src/studio/runtimeRig.ts',
    'dragon': './src/studio/dragon.ts',
    'rig': './src/studio/rig.ts',
    'svg': './src/studio/svg.ts',
    'simulation': './src/studio/simulation.ts',
    'character': './src/studio/character.ts',
    'codecs': './src/codecs.ts',
    'decoders': './src/decoders.ts',
    '3d': './src/3d/index.ts',
    'gltf': './src/gltf.ts',
    'physics': './src/physics.ts',
    'physics-wasm': './src/physicsWasm.ts',
    'game': './src/gameEntry.ts',
  },
  deps: { alwaysBundle: [/^@noble\/hashes\//, 'svgpath', 'saxes', /^xmlchars\//], neverBundle: ['./codec-bindings.mjs'] },
  format: ['esm'],
  minify: true,
  target: 'es2018',
  dts: true,
  clean: true,
  sourcemap: true,
})
