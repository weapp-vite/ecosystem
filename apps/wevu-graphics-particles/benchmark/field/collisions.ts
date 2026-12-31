import type { Showcase } from '../showcase/contract'
import { createVectorFeature2D, createWebGLRenderer2D } from '@wevu/pixijs/effects'
import { createRigidWorld2D, rotatingCcd2D } from '@wevu/pixijs/physics'
import { createCoupledWorld3D } from '@wevu/pixijs/studio/simulation'

function pendulum(continuous: boolean) {
  const world = createRigidWorld2D({ step: 1 / 60, ...(continuous && { rotatingCcd: rotatingCcd2D }) })
  const bar = world.add({ shape: 'box', x: 0, y: 0, width: 10, height: 0.2, bullet: true, angularVelocity: Math.PI * 60, restitution: 1 })
  world.add({ shape: 'circle', x: 0, y: 4, radius: 0.25, mass: 0 })
  world.advance(1 / 60)
  return bar
}

function impact(active: boolean) {
  const world = createCoupledWorld3D({ particleCollisions: active })
  const spec = { radius: 0.1, smoothingRadius: 0.4, damping: 0, restitution: 1 }
  const left = world.addFluid({ ...spec, positions: [[-0.24, 0, 0]] })
  const right = world.addFluid({ ...spec, positions: [[0, 0, 0]] })
  left.impulse([3, 0, 0])
  world.advance(1 / 60)
  return { left: left.velocities[0]![0], right: right.velocities[0]![0], contacts: world.particlePairStats.contacts }
}

export const collisions: Showcase = {
  title: '步间碰撞',
  kind: 'webgl',
  actions: ['普通', '旋转 CCD', '独立组', '跨组'],
  create(canvas) {
    const renderer = createWebGLRenderer2D(canvas, { features: [createVectorFeature2D()] })
    const stage = renderer.stage
    stage.rect({ width: 384, height: 288, color: '#0d203a' })
    const rotor = stage.group({ x: 192, y: 144 })
    rotor.rect({ x: -108, y: -108, width: 216, height: 216, cornerRadius: 108, color: '#1b4058' })
    rotor.rect({ x: -100, y: -100, width: 200, height: 200, cornerRadius: 100, color: '#102c45' })
    for (let i = 0; i < 12; i++) {
      const marker = rotor.group({ rotation: i * Math.PI / 6 })
      marker.rect({ x: -1, y: -99, width: 2, height: 6, color: '#91c5dd' })
    }
    const handle = rotor.group()
    handle.rect({ x: -120, y: -3, width: 240, height: 6, cornerRadius: 3, color: '#ffb867' })
    handle.rect({ x: -119, y: -5, width: 29, height: 10, cornerRadius: 5, color: '#ea735c' })
    handle.rect({ x: -8, y: -8, width: 16, height: 16, cornerRadius: 8, color: '#fff1c8' })
    rotor.rect({ x: -6, y: -102, width: 12, height: 12, cornerRadius: 6, color: '#84e8db' })
    const track = stage.group()
    track.rect({ x: 22, y: 102, width: 340, height: 84, cornerRadius: 42, color: '#1b4058' })
    const balls = ['#ffd18e', '#7ff3e1'].map(color => track.rect({ y: 119, width: 50, height: 50, cornerRadius: 25, color }))
    const bars = [pendulum(false), pendulum(true)]
    const hits = [impact(false), impact(true)]
    return {
      render(time, action) {
        rotor.visible = action < 2
        track.visible = !rotor.visible
        const t = Math.min(1, time % 2)
        let result: string
        if (rotor.visible) {
          const b = bars[action]!
          handle.x = 24 * b.x * t
          handle.y = -24 * b.y * t
          handle.rotation = -b.angle * t
          result = `单步末态 · 转速 188.50 → ${b.angularVelocity.toFixed(2)} rad/s`
        }
        else {
          const h = hits[action - 2]!
          balls[0]!.x = 134 + 40 * h.left * t
          balls[1]!.x = 185 + 40 * h.right * t
          result = `跨组接触 ${h.contacts} · 两球出射速度 ${h.left.toFixed(1)} / ${h.right.toFixed(1)}`
        }
        renderer.render()
        return result
      },
      dispose: renderer.dispose,
    }
  },
}
