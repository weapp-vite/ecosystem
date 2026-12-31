import type { CoupledParticles3D } from '@wevu/pixijs/studio/simulation'
import type { Showcase } from '../showcase/contract'
import { createVectorFeature2D, createWebGLRenderer2D } from '@wevu/pixijs/effects'
import { createCoupledWorld3D } from '@wevu/pixijs/studio/simulation'

const scale = 46
const radius = 0.09
const bounds = { min: [-3.72, -2.55, -0.5], max: [3.72, 2.55, 0.5] } as const

function grid(columns: number, rows: number, y: number): [number, number, number][] {
  return Array.from({ length: columns * rows }, (_, i) => [-3.5 + i % columns * 0.194, y + Math.floor(i / columns) * 0.194, 0])
}

export const coupling: Showcase = {
  title: '潮汐转子',
  kind: 'webgl',
  actions: ['流体', '布面', '软体', '共振'],
  create(canvas) {
    const world = createCoupledWorld3D({ gravity: [0, 0, 0], iterations: 6 })
    const axle = world.add({ position: [0, 0, 0], radius: 0.08, mass: 0 })
    const rotor = world.add({ position: [0, 0, 0], halfSize: [0.22, 1.6, 0.7], mass: 26, restitution: 0.82 })
    world.addJoint(axle, rotor, { type: 'hinge', axisA: [0, 0, 1], axisB: [0, 0, 1] })
    const view = createWebGLRenderer2D(canvas, { features: [createVectorFeature2D()] })
    const deck = view.stage.group()
    deck.rect({ width: 384, height: 288, color: '#0a1930' })
    deck.rect({ x: 16, y: 22, width: 352, height: 244, color: '#153956', cornerRadius: 12 })
    for (let i = -7; i <= 7; i++) {
      deck.rect({ x: 192 + i * 23, y: 23, width: 1, height: 242, color: '#24516a' })
    }
    for (let i = -5; i <= 5; i++) {
      deck.rect({ x: 17, y: 144 + i * 23, width: 350, height: 1, color: '#24516a' })
    }
    view.cache(deck)
    const blade = view.stage.group({ x: 192, y: 144 })
    blade.rect({ x: -10, y: -74, width: 20, height: 148, cornerRadius: 8, color: '#ffbe69' })
    blade.rect({ x: -6, y: -68, width: 12, height: 37, cornerRadius: 5, color: '#e06c4f' })
    blade.rect({ x: -13, y: -13, width: 26, height: 26, cornerRadius: 13, color: '#fff1c7' })
    blade.rect({ x: -7, y: -7, width: 14, height: 14, cornerRadius: 7, color: '#163e56' })
    const dots = view.stage.group()
    const groups: CoupledParticles3D[] = []
    const spots: { source: readonly number[], target: ReturnType<typeof dots.rect> }[] = []
    function attach(group: CoupledParticles3D, color: string) {
      groups.push(group)
      group.impulse([4.8, 0, 0])
      for (const source of group.positions) {
        const target = dots.rect({ width: 8, height: 8, cornerRadius: 4, color })
        spots.push({ source, target })
      }
    }
    let selected = -1
    let tick = 0
    let hits = 0
    function setup(action: number) {
      for (const group of groups) {
        world.removeParticles(group)
      }
      for (const spot of spots) {
        dots.removeChild(spot.target)
      }
      groups.length = spots.length = tick = hits = 0
      selected = action
      world.reset()
      const base = { radius, bounds, restitution: 0.8, damping: 0.12 }
      if (action === 0 || action === 3) {
        attach(world.addFluid({ ...base, positions: grid(11, 5, 0.45), smoothingRadius: 0.35 }), '#6ff4eb')
      }
      if (action === 1 || action === 3) {
        attach(world.addCloth({ ...base, positions: grid(7, 5, -1.38), columns: 7 }), '#ff9389')
      }
      if (action === 2 || action === 3) {
        const y = action === 2 ? 0.55 : 0
        for (let j = 0; j < 4; j++) {
          const x = -1.35 - j * 0.59
          attach(world.addSoftBody({
            ...base,
            positions: [[x, y, 0.22], [x - 0.22, y - 0.2, -0.15], [x + 0.22, y - 0.2, -0.15], [x, y + 0.2, -0.15]],
            tetrahedra: [[0, 1, 2, 3]],
          }), '#cfb2ff')
        }
      }
    }
    return {
      reset() { selected = -1 },
      pick(x, y) {
        for (const group of groups) {
          group.impulse([x < 192 ? 4 : -4, (144 - y) / 64, 0])
        }
      },
      render(time, action) {
        const end = Math.round(time * 60)
        if (action !== selected || end < tick) {
          setup(action)
        }
        while (tick < end) {
          world.advance(1 / 60)
          hits += world.particleStats.contacts
          tick++
        }
        blade.rotation = -Math.atan2(rotor.axes[0][1], rotor.axes[0][0])
        for (const { source, target } of spots) {
          target.x = 188 + scale * source[0]!
          target.y = 140 - scale * source[1]!
        }
        view.render()
        return `${spots.length} 粒子 · 接触 ${hits} · 转速 ${rotor.angularVelocity[2].toFixed(2)} rad/s · ${tick} 步`
      },
      dispose() {
        world.clear()
        view.dispose()
      },
    }
  },
}
