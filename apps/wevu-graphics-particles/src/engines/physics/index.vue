<script setup lang="ts">
import type { PhysicsBody2D } from '@wevu/pixijs/2d'
import { useGraphicsPageLite } from '@wevu/pixijs'
import { createPhysicsWorld2D, createRenderer2D } from '@wevu/pixijs/2d'
import { ref } from 'wevu'
import { useMotion } from '../motion'

definePageJson({ navigationStyle: 'default', navigationBarTitleText: '重力反弹' })
const page = useGraphicsPageLite({ maxPixelRatio: 1 })
const { attach, paused, fps, toggle } = useMotion()
const error = ref('')
let launch: (() => void) | undefined
let pulse: ((x: number, y: number) => void) | undefined

function kick() {
  if (!paused.value) {
    launch?.()
  }
}

const surface = page.mount('#stage', canvas => createRenderer2D(canvas), ({ stage }, assets) => {
  const span = 320
  const gravityY = 460
  const world = createPhysicsWorld2D({ gravityY, bounceThreshold: 24 })
  const fixed = { mass: 0, restitution: 0.72, friction: 0.25 }
  for (const edge of [-10, span + 10]) {
    world.add({ ...fixed, shape: 'box', x: edge, y: span / 2, width: 20, height: span })
    world.add({ ...fixed, shape: 'box', x: span / 2, y: edge, width: span, height: 20 })
  }
  for (const x of [80, 160, 240]) {
    const y = x === 160 ? 212 : 164
    world.add({ ...fixed, shape: 'circle', x, y, radius: 14 })
    stage.rect({ x: x - 14, y: y - 14, width: 28, height: 28, cornerRadius: 14, color: '#635888', pickable: false })
  }

  const colors = ['#b195ff', '#59dec4', '#ffbd74', '#f484ad']
  const bodies = Array.from({ length: 32 }, (_, i) => {
    const row = Math.floor(i / 8)
    const circle = (i + row) % 2 === 0
    const body = world.add({
      ...(circle ? { shape: 'circle' as const, radius: 9 } : { shape: 'box' as const, width: 16, height: 16 }),
      x: 20 + i % 8 * 40,
      y: 20 + row * 32,
      vx: Math.sin(i * 7) * 125,
      restitution: 0.62,
      friction: 0.18,
    })
    const half = body.width / 2
    const sprite = stage.rect({
      width: body.width,
      height: body.height,
      x: body.x - half,
      y: body.y - half,
      cornerRadius: circle ? half : 0,
      color: colors[i % colors.length]!,
      pickable: false,
    })
    return { body, sprite, half }
  })

  launch = () => {
    for (const { body } of bodies) {
      const speed = Math.sqrt(2 * gravityY * body.y) * (0.5 + Math.random() * 0.5)
      world.setVelocity(body, body.vx, -speed)
    }
  }
  const hits: PhysicsBody2D[] = []
  pulse = (px, py) => {
    const x = px / stage.scaleX
    const y = py / stage.scaleY
    const radius = 72
    world.query({ x: x - radius, y: y - radius, width: radius * 2, height: radius * 2 }, hits)
    for (const body of hits) {
      if (!body.mass) {
        continue
      }
      const dx = body.x - x
      const strength = 1 - Math.hypot(dx, body.y - y) / radius
      if (strength > 0) {
        const vx = Math.max(-240, Math.min(240, body.vx + dx * 8 * strength))
        const vy = Math.max(-500, body.vy - 480 * strength)
        world.impulse(body, vx - body.vx, vy - body.vy)
      }
    }
  }
  attach(assets, (seconds) => {
    world.advance(seconds)
    for (let i = 0; i < bodies.length; i++) {
      const { body, sprite, half } = bodies[i]!
      sprite.x = body.x - half
      sprite.y = body.y - half
    }
  })
  return {
    layout({ width, height }) {
      stage.scaleX = width / span
      stage.scaleY = height / span
    },
    dispose() {
      launch = pulse = undefined
      hits.length = 0
      bodies.length = 0
      world.clear()
    },
  }
}, (reason) => {
  error.value = String(reason)
})

function tapStage(event: WechatMiniprogram.TouchEvent) {
  if (paused.value) {
    return
  }
  const point = surface.point(event)
  if (point) {
    pulse?.(point.x, point.y)
  }
}
</script>

<template>
  <view class="study">
    <view class="stats"><text>WEVU / CANVAS 2D</text><text id="fps">{{ paused ? '已暂停' : `${fps} FPS` }}</text></view>
    <canvas id="stage" type="2d" class="surface" @tap="tapStage" />
    <text v-if="error" id="error" class="caption">{{ error }}</text>
    <view v-else>
      <text class="caption">圆球和方块会互相碰撞，绕过固定的紫色圆桩。轻点画布震起附近的物体，点「弹起」让它们一起跳。</text>
      <view class="tools">
        <button id="kick" class="active" :disabled="paused" @tap="kick">弹起</button>
        <button id="pause" @tap="toggle">{{ paused ? '继续' : '暂停' }}</button>
      </view>
      <navigator id="batch" class="caption" url="/engines/physics/batch">体验 WebGL 图集星轨 ›</navigator>
    </view>
  </view>
</template>

<style src="../study.css"></style>
