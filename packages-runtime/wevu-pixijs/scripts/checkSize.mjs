import { strict as assert } from 'node:assert'
import { stdout } from 'node:process'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { build } from 'esbuild'

const root = fileURLToPath(new URL('../', import.meta.url))
const budgets = [
  ['canvas2D', 14_500, `export { createRenderer2D, Rect2D, Sprite2D, Text2D } from '@wevu/pixijs/2d'`],
  ['wasmAnimation', 38_000, `export { boneTexture, createCrowdLod, loadGltfCrowd, wasmAnimation } from '@wevu/pixijs/gltf'`],
  ['blendedCrowd', 36_000, `export { boneTexture, crowdBlend, loadGltfCrowd } from '@wevu/pixijs/gltf'`],
  ['boneTexture', 34_000, `export { boneTexture, createCrowdLod, loadGltfCrowd } from '@wevu/pixijs/gltf'`],
  ['crowdLod', 32_000, `export { createCrowdLod, loadGltfCrowd } from '@wevu/pixijs/gltf'`],
  ['gltfCrowd', 30_000, `export { loadGltfCrowd } from '@wevu/pixijs/gltf'`],
  ['gltfAnimation', 26_000, `export { loadGltfAnimation } from '@wevu/pixijs/gltf'`],
  ['gltf', 15_000, `export { loadGltfScene } from '@wevu/pixijs/gltf'`],
  ['scene3D', 29_000, `export { createScene3D } from '@wevu/pixijs/3d'`],
  ['mesh3D', 20_000, `export { createMeshRenderer3D } from '@wevu/pixijs/3d'`],
  ['lit3D', 33_500, `export { createRenderer3D, createLitMaterial3D, createMaterial3D, createShader3D } from '@wevu/pixijs/3d'`],
  ['webglStage', 48_000, `export { createWebGLRenderer2D, createShaderFilter2D } from '@wevu/pixijs/effects'`],
  ['webglFeatures', 70_000, `export { createWebGLRenderer2D, createGlyphAtlas2D, createVectorFeature2D, createVectorPath2D, createMaskFilter2D, createBlendFilter2D } from '@wevu/pixijs/effects'`],
  ['pbrCharacter', 68_000, `export { loadGltfPbrCharacter, createAdvancedPbrRenderer } from '@wevu/pixijs/gltf'`],
  ['geometryLod', 15_000, `export { createGeometryLod, simplifyPbrGeometry } from '@wevu/pixijs/gltf'`],
  ['adaptiveCharacter', 72_000, `export { loadAdaptiveGltfPbrCharacter, createAdvancedPbrRenderer, createGeometryLod } from '@wevu/pixijs/gltf'`],
  ['shadowAtlas', 52_000, `export { createShadowPbrRenderer } from '@wevu/pixijs/gltf'`],
  ['screenSpace', 52_000, `export { createScreenSpaceRenderer } from '@wevu/pixijs/gltf'`],
  ['rotatingCcd', 20_000, `export { createRigidWorld2D, rotatingCcd2D } from '@wevu/pixijs/physics'`],
  ['spriteEffects', 21_000, `export { createSpritePipeline2D } from '@wevu/pixijs/effects'`],
  ['dynamicEffects', 25_000, `export { createSpritePipeline2D, createEffectRegion2D, createAdaptiveFilterQuality2D } from '@wevu/pixijs/effects'`],
  ['rootCharacter', 76_000, `export { createCharacterWorld3D } from '@wevu/pixijs'`],
  ['rootVehicle', 72_000, `export { createVehicleWorld3D } from '@wevu/pixijs'`],
  ['rootAdvanced', 68_000, `export { createAdvancedWorld3D } from '@wevu/pixijs'`],
  ['rootSpace', 58_000, `export { createExtendedWorld3D } from '@wevu/pixijs'`],
  ['physicsVehicle', 72_000, `export * from '@wevu/pixijs/physics-ext/vehicle'`],
  ['physicsAdvanced', 68_000, `export * from '@wevu/pixijs/physics-ext/advanced'`],
  ['physicsSpace', 58_000, `export * from '@wevu/pixijs/physics-ext/3d'`],
  ['physicsExt', 25_000, `export * from '@wevu/pixijs/physics-ext'`],
  ['devtools', 16_000, `export * from '@wevu/pixijs/devtools'`],
  ['resources', 22_000, `export * from '@wevu/pixijs/resources'`],
  ['save', 14_000, `export * from '@wevu/pixijs/save'`],
  ['progression', 16_000, `export * from '@wevu/pixijs/progression'`],
  ['combat', 18_000, `export * from '@wevu/pixijs/combat'`],
  ['story', 18_000, `export * from '@wevu/pixijs/story'`],
  ['ai', 20_000, `export * from '@wevu/pixijs/ai'`],
  ['net', 18_000, `export * from '@wevu/pixijs/net'`],
  ['landscape', 36_000, `export * from '@wevu/pixijs/landscape'`],
  ['studio', 74_000, `export * from '@wevu/pixijs/studio'`],
  ['spatial', 24_000, `export * from '@wevu/pixijs/studio/3d'`],
  ['monitor', 12_000, `export * from '@wevu/pixijs/studio/monitor'`],
  ['replay', 12_000, `export * from '@wevu/pixijs/studio/replay'`],
  ['dragon', 18_000, `export * from '@wevu/pixijs/studio/dragon'`],
  ['runtimeRig', 30_000, `export * from '@wevu/pixijs/studio/runtime-rig'`],
  ['rig', 16_000, `export * from '@wevu/pixijs/studio/rig'`],
  ['graphics', 105_000, `export * from '@wevu/pixijs/studio/graphics'`],
  ['svg', 57_000, `export * from '@wevu/pixijs/studio/svg'`],
  ['surface', 15_000, `export { createMeshSurface3D } from '@wevu/pixijs/studio/graphics'`],
  ['simulation', 65_000, `export * from '@wevu/pixijs/studio/simulation'`],
  ['character', 30_000, `export * from '@wevu/pixijs/studio/character'`],
  ['codecs', 32_000, `export * from '@wevu/pixijs/codecs'`],
  ['runtimeQuality', 1_800, `export { createRuntimeQuality } from '@wevu/pixijs/studio'`],
  ['sceneEditor', 12_000, `export { createSceneEditor, drawStudioLayer, sampleStudioLayer } from '@wevu/pixijs/studio'`],
  ['indexedSprites', 11_500, `export { createSpriteBatch2D } from '@wevu/pixijs/2d'`],
  ['instancedSprites', 14_000, `export { createInstancedSpriteBatch2D } from '@wevu/pixijs/2d'`],
  ['particles', 15_000, `export { createParticleBatch2D } from '@wevu/pixijs/2d'`],
  ['pageLite', 12_500, `export { useGraphicsPageLite } from '@wevu/pixijs'`],
  ['page', 33_500, `export { useGraphicsPage } from '@wevu/pixijs'`],
  ['fixedStep', 720, `export { createFixedStep } from '@wevu/pixijs/game'`],
  ['rootFixedStep', 720, `export { createFixedStep } from '@wevu/pixijs'`],
  ['physics2D', 4_900, `export { createPhysicsWorld2D } from '@wevu/pixijs/2d'`],
  ['gridPhysics2D', 6_000, `export { createGridPhysicsWorld2D } from '@wevu/pixijs/2d'`],
  ['rigidPhysics2D', 15_500, `export { createRigidWorld2D } from '@wevu/pixijs/physics'`],
  ['rigidPhysics3D', 5_000, `export { createRigidWorld3D } from '@wevu/pixijs/physics'`],
  ['rotatingPhysics3D', 15_000, `export { createRotatingWorld3D } from '@wevu/pixijs/physics'`],
  ['densePhysics3D', 16_000, `export { createDenseWorld3D } from '@wevu/pixijs/physics'`],
  ['rigidBatch3D', 7_000, `export { createRigidBatch3D } from '@wevu/pixijs/physics'`],
  ['jointPhysics3D', 18_000, `export { createJointWorld3D } from '@wevu/pixijs/physics'`],
  // 含加载器、句柄和完整 TS 回退，不含按需打包的独立二进制。
  ['wasmWorld', 25_000, `export { createPhysicsFrameBudget, createPhysicsWasmLoader, createWasmRigidWorld2D } from '@wevu/pixijs/physics-wasm'`],
  ['gridRigidPhysics2D', 18_500, `export { createGridRigidWorld2D } from '@wevu/pixijs/physics'`],
  ['cachedRigidPhysics2D', 22_500, `export { createCachedRigidWorld2D } from '@wevu/pixijs/physics'`],
  ['adaptiveRigidPhysics2D', 18_500, `export { createAdaptiveRigidWorld2D } from '@wevu/pixijs/physics'`],
  ['profiledRigidPhysics2D', 21_000, `export { createProfiledRigidWorld2D } from '@wevu/pixijs/physics'`],
  ['wechatGameLite', 22_500, `export { startMiniGameLite } from '@wevu/pixijs/game'`],
  ['wechatGame', 52_000, `export { startMiniGame } from '@wevu/pixijs/game'`],
  ['particlePage', 28_500, `
    export { useGraphicsPageLite, createWeappOffscreenCanvas } from '@wevu/pixijs'
    export { createParticleBatch2D, sliceSpriteSheet } from '@wevu/pixijs/2d'
  `],
  // apps/wevu-bargain-activity 的页面、砍价动效和票券共用一个包。
  ['bargainPage', 78_000, `
    export { useGraphicsPage, createKeyframeTrack } from '@wevu/pixijs'
    export { createRenderer2D, Rect2D } from '@wevu/pixijs/2d'
    export { createScene3D } from '@wevu/pixijs/3d'
  `],
  // 与原页面、2D、3D、小游戏四组相同的 API 组合，不能把所有新领域都强制保活。
  ['full', 207_000, `
    import { animateProgress, createAnimationSlot, createCubicBezierEasing, createGraphicsPage, createGraphicsPageLite, createKeyframeTrack, createStepsEasing, createSwipeGesture, createVectorKeyframeTrack, createWeappOffscreenCanvas, getViewportContent, getWeappCanvas, loopProgress, useGraphicsPage, useGraphicsPageLite } from '@wevu/pixijs'
    export const page = { animateProgress, createAnimationSlot, createCubicBezierEasing, createGraphicsPage, createGraphicsPageLite, createKeyframeTrack, createStepsEasing, createSwipeGesture, createVectorKeyframeTrack, createWeappOffscreenCanvas, getViewportContent, getWeappCanvas, loopProgress, useGraphicsPage, useGraphicsPageLite }
    export * as canvas from '@wevu/pixijs/2d'
    export * as scene from '@wevu/pixijs/3d'
    export * as game from '@wevu/pixijs/game'
  `],
]

const report = {}
const failures = []
for (const [name, ceilingBytes, contents] of budgets) {
  const { outputFiles, metafile } = await build({
    absWorkingDir: root,
    bundle: true,
    external: ['wevu'],
    format: 'esm',
    legalComments: 'none',
    logLevel: 'silent',
    metafile: true,
    minify: true,
    platform: 'browser',
    stdin: { contents, resolveDir: root, sourcefile: `${name}.mjs` },
    target: 'es2018',
    treeShaking: true,
    write: false,
  })
  assert.equal(outputFiles.length, 1, `${name}: expected a single bundle`)
  const output = outputFiles[0].contents
  const bytes = output.byteLength
  report[name] = { bytes, ceilingBytes, gzipBytes: gzipSync(output, { level: 9 }).byteLength }
  if (bytes > ceilingBytes) {
    failures.push(`${name}: ${bytes} bytes exceeds ${ceilingBytes} bytes`)
  }
  const [bundle] = Object.values(metafile.outputs)
  if (name.startsWith('root') && bundle.imports.some(item => item.path === 'wevu')) {
    failures.push(`${name}: non-page imports must not retain Wevu lifecycle hooks`)
  }
  for (const [path, input] of Object.entries(bundle.inputs)) {
    if (name !== 'wasmWorld' && input.bytesInOutput > 0 && path.includes('physics-wasm')) {
      failures.push(`${name}: unexpected WASM adapter`)
    }
    if (input.bytesInOutput > 0 && path !== bundle.entryPoint && !path.replaceAll('\\', '/').startsWith('dist/')) {
      failures.push(`${name}: unexpected dependency ${path} (${input.bytesInOutput} bytes)`)
    }
  }
}
stdout.write(`${JSON.stringify(report, null, 2)}\n`)
assert(!failures.length, failures.join('\n'))
