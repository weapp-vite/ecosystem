<script setup lang="ts">
import { createLitMaterial3D, createRenderer3D } from '@wevu/pixijs/3d'
import { loadGltfScene } from '@wevu/pixijs/gltf'
import { onReady, onUnload, ref } from 'wevu'
import crystal from '../src/engines/spatial/crystal.json'

definePageJson({ navigationBarTitleText: 'P8-1 · 水晶星群' })
const status = ref('正在加载场景')
let release: (() => void) | undefined
let unloaded = false

// 同一网格分为上下两个材质区，左右节点复用网格并继承根节点的旋转。
const source = {
  ...crystal,
  accessors: [crystal.accessors[0], { ...crystal.accessors[1], count: 24 }, { ...crystal.accessors[1], byteOffset: 24, count: 24 }],
  meshes: [{ primitives: [1, 2].map(indices => ({ indices, material: indices - 1, attributes: { POSITION: 0 } })) }],
  materials: [
    { pbrMetallicRoughness: { baseColorFactor: [0.16, 0.88, 1, 1] } },
    { pbrMetallicRoughness: { baseColorFactor: [0.66, 0.38, 1, 1] } },
  ],
  nodes: [
    { children: [1, 2, 3], rotation: [0, 0, 0.08, 0.9968] },
    { mesh: 0, rotation: [0.12, 0.24, 0, 0.96], scale: [1.3, 1.3, 1.3] },
    { mesh: 0, translation: [-1.65, 0.4, 0], scale: [-0.66, 0.66, 0.66] },
    { mesh: 0, translation: [1.65, -0.4, 0], scale: [0.66, 0.66, 0.66] },
  ],
}

async function draw(canvas: WechatMiniprogram.Canvas) {
  const renderer = createRenderer3D(canvas)
  release = renderer.dispose
  renderer.resize(480, 480)
  const scene = await loadGltfScene(renderer, source, {
    material: () => createLitMaterial3D({ ambient: [0.4, 0.36, 0.54], directional: { direction: [-1, -1, -1], color: [0.9, 0.9, 0.8] } }),
  })
  if (unloaded) {
    return
  }
  release = () => {
    scene.dispose()
    renderer.dispose()
  }
  renderer.render(scene.meshes)
  status.value = `${scene.nodes.length} 个节点 · ${scene.meshes.length} 个图元 · ${source.materials.length} 种材质`
}

onReady(() => {
  wx.createSelectorQuery().select('#model').fields({ node: true, size: true }).exec(([item]) => {
    if (!unloaded) {
      draw(item?.node).catch((error) => {
        release?.()
        release = undefined
        status.value = String(error)
      })
    }
  })
})
onUnload(() => {
  unloaded = true
  release?.()
})
</script>

<template>
  <view class="study">
    <view class="heading">水晶星群</view>
    <canvas id="model" type="webgl" class="surface" />
    <view class="caption">{{ status }}</view>
  </view>
</template>

<style src="../src/engines/study.css"></style>
