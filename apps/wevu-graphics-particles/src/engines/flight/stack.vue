<script setup lang="ts">
import type { CanvasRenderer3D, Mesh3D } from '@wevu/pixijs/3d'
import { useGraphicsPageLite } from '@wevu/pixijs'
import { createRotatingWorld3D } from '@wevu/pixijs/physics'
import { ref } from 'wevu'
import { mountScene, shadedBox } from './projected'

definePageJson({ navigationStyle: 'default', navigationBarTitleText: '双塔实验', navigationBarBackgroundColor: '#10172b', navigationBarTextStyle: 'white', disableScroll: true })
const page = useGraphicsPageLite({ maxPixelRatio: 1.5, frameClock: 'canvas' })
const asleep = ref(0)
const ready = ref(false)
const error = ref('')
const world = createRotatingWorld3D({ sleep: { delay: 0.35 }, gravity: [0, -9.8, 0] })
const base = -1.85
const side = 0.68
const floor = world.add({ position: [0, base - 0.1, 0], halfSize: [2, 0.1, 0.6], mass: 0 })
const blocks = Array.from({ length: 10 }, (_, i) => {
  const position = [i < 5 ? -0.88 : 0.88, base + (i % 5 + 0.5) * side, 0] as const
  const body = world.add({ position, halfSize: [side / 2, side / 2, side / 2] })
  return { position, body }
})
let play: (() => void) | undefined
function count() {
  let n = 0
  for (const block of blocks) {
    if (block.body.sleeping) {
      n++
    }
  }
  asleep.value = n
}
function kick() {
  let body = blocks[0]!.body
  for (let i = 1; i < 5; i++) {
    const candidate = blocks[i]!.body
    if (candidate.position[1] > body.position[1]) {
      body = candidate
    }
  }
  world.impulse(body, [-2, 0.6, 0], [body.position[0], body.position[1] + 0.26, body.position[2]])
  count()
  play?.()
}
function reset() {
  const zero = [0, 0, 0] as const
  world.resetClock()
  for (const { body, position } of blocks) {
    world.move(body, position)
    world.setRotation(body, zero)
    world.setVelocity(body, zero)
    world.setAngularVelocity(body, zero)
  }
  count()
  play?.()
}
function scene(r: Pick<CanvasRenderer3D, 'createMesh' | 'resize' | 'dispose' | 'render'> & { markSolid?: (m: Mesh3D) => void }) {
  const meshes = [floor, ...blocks.map(b => b.body)].map((body, i) => {
    const color = !i ? [0.35, 0.41, 0.55] : i <= 5 ? [1, 0.48, 0.2] : [0.16, 0.86, 0.75]
    const mesh = r.createMesh(shadedBox(color, 0.65, 0.65))
    r.markSolid?.(mesh)
    for (let k = 0; k < 3; k++) {
      mesh.scale[k] = body.halfSize[k]! * (i ? 1.92 : 2)
      mesh.position[k] = body.position[k]!
    }
    return mesh
  })
  return { resize: r.resize, dispose: r.dispose, render() {
    for (let i = 0; i < blocks.length; i++) {
      const { body } = blocks[i]!
      const mesh = meshes[i + 1]!
      for (let k = 0; k < 3; k++) {
        mesh.position[k] = body.position[k]!
        mesh.rotation[k] = body.rotation[k]!
      }
    }
    r.render(meshes)
  } }
}
page.mount('#stack', node => mountScene(node, page.invalidate, scene), (_, assets) => {
  ready.value = true
  let stop: (() => void) | undefined
  play = () => {
    if (stop) {
      return
    }
    stop = assets.onFrame((dt) => {
      world.advance(Math.min(dt, 0.05))
      count()
      if (blocks.every(b => b.body.sleeping || b.body.position[1] < -4)) {
        stop = undefined
        return false
      }
    })
  }
  play()
  return { dispose() {
    stop?.()
    play = undefined
    ready.value = false
  } }
}, (reason) => {
  error.value = String(reason)
})
</script>

<template>
  <view class="lab">
    <view class="readout">休眠 {{ asleep }} / 10</view>
    <canvas id="stack" type="webgl" class="field" />
    <view class="tip">{{ error || '撞击橙塔，观察青塔是否保持休眠' }}</view>
    <view class="actions">
      <button id="kick" :disabled="!ready" @tap="kick">撞击左塔</button>
      <button id="reset" :disabled="!ready" @tap="reset">重置</button>
    </view>
  </view>
</template>

<style>
page { background: #10172b; }
.lab { color: #f8faff; text-align: center; }
.readout { font-size: 20px; font-weight: 700; line-height: 60px; }
.field { width: 94vw; height: 60vh; margin: 0 auto; background: #131735; border-radius: 16px; }
.tip { font-size: 14px; line-height: 48px; color: #c4d5ef; }
.actions { display: flex; justify-content: space-evenly; }
.actions button { width: 40%; margin: 0; font-size: 16px; line-height: 44px; color: white; background: #304362; }
#kick { color: #10172b; background: #ffab68; }
</style>
