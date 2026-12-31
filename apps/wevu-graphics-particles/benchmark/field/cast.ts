import type { CharacterNode3D } from '@wevu/pixijs/studio/character'
import type { Showcase } from '../showcase/contract'
import { createVectorFeature2D, createWebGLRenderer2D } from '@wevu/pixijs/effects'
import { createFullBodyIK3D, createGarment3D, createGltfCharacter3D, createRetarget3D } from '@wevu/pixijs/studio/character'

function skeleton(arm: number, leg: number) {
  const nodes = [
    { children: [1, 7, 9] },
    { translation: [0, 1, 0], children: [2, 3, 5] },
    { translation: [0, 0.52, 0] },
    { translation: [-arm, 0.06, 0], children: [4] },
    { translation: [-arm, 0, 0] },
    { translation: [arm, 0.06, 0], children: [6] },
    { translation: [arm, 0, 0] },
    { translation: [-0.25, -leg, 0], children: [8] },
    { translation: [-0.06, -leg, 0] },
    { translation: [0.25, -leg, 0], children: [10] },
    { translation: [0.06, -leg, 0] },
  ]
  return createGltfCharacter3D({ asset: { version: '2.0' }, nodes })
}

const scale = 46
export const cast: Showcase = {
  title: '双生舞台',
  kind: 'webgl',
  actions: ['四肢', '重定向', '披风', '迎风'],
  create(canvas) {
    const rig = skeleton(0.84, 0.83)
    const ik = createFullBodyIK3D(rig, { limits: { 3: 2.6, 5: 2.6 } })
    const remap = createRetarget3D(ik, skeleton(0.62, 1.04), ik.nodes.map((_, i) => [i, i] as const))
    const cloth = createGarment3D(ik, {
      columns: 7,
      positions: Array.from({ length: 63 }, (_, i) => [(i % 7 - 3) * 0.22, 1 - Math.floor(i / 7) * 0.28, -0.18] as [number, number, number]),
      anchors: [{ particle: 0, node: 3 }, { particle: 3, node: 1 }, { particle: 6, node: 5 }],
      colliders: [{ from: 0, to: 1, radius: 0.26 }, { from: 0, to: 7, radius: 0.18 }, { from: 0, to: 9, radius: 0.18 }],
    })
    const view = createWebGLRenderer2D(canvas, { features: [createVectorFeature2D()] })
    const stage = view.stage
    stage.rect({ width: 384, height: 288, color: '#101e39' })
    const source = stage.group({ x: 124, y: 145 })
    const target = stage.group({ x: 294, y: 145 })
    const fabric = source.group()
    const panels = Array.from({ length: 48 }, (_, i) => fabric.polygon(Array.from<number>({ length: 8 }).fill(0), { color: i % 2 ? '#ef665c' : '#f89674' }))
    function figure(group: typeof source, nodes: readonly CharacterNode3D[], color: string) {
      const bones = nodes.map(() => group.rect({ width: 1, height: 8, pivotY: 4, color, cornerRadius: 4 }))
      const joints = nodes.map((_, i) => {
        const r = i === 2 ? 16 : 5
        return group.rect({ width: r * 2, height: r * 2, pivotX: r, pivotY: r, color: i === 2 ? color : '#f4f4e8', cornerRadius: r })
      })
      return () => {
        for (let i = 0; i < nodes.length; i++) {
          const node = nodes[i]!
          const joint = joints[i]!
          joint.x = node.worldMatrix[12]! * scale
          joint.y = -node.worldMatrix[13]! * scale
          const bar = bones[i]!
          if (node.parent === null) {
            bar.visible = false
            continue
          }
          const parent = nodes[node.parent]!.worldMatrix
          bar.x = parent[12]! * scale
          bar.y = -parent[13]! * scale
          bar.rotation = Math.atan2(joint.y - bar.y, joint.x - bar.x)
          bar.width = Math.hypot(joint.y - bar.y, joint.x - bar.x)
        }
      }
    }
    const drawSource = figure(source, ik.nodes, '#7ee6cf')
    const drawTarget = figure(target, remap.nodes, '#ffc678')
    const wrist: [number, number, number] = [1.18, 1.92, 0]
    const goals = [
      { node: 4, target: [-1.42, 0.64, 0] as const },
      { node: 6, target: wrist },
      { node: 8, target: [-0.58, -1.57, 0] as const },
      { node: 10, target: [0.43, -1.61, 0] as const },
    ]
    let dragging = false
    let tick = 0
    return {
      dragAction: 0,
      pick(x, y) {
        dragging = true
        wrist[0] = (x - source.x) / scale
        wrist[1] = (source.y - y) / scale
      },
      reset() {
        dragging = false
        tick = 0
        cloth.reset()
      },
      render(time, action) {
        rig.sample([])
        if (!dragging) {
          wrist[0] = 1.01 + 0.33 * Math.sin(time * 2)
          wrist[1] = 1.45 + 0.9 * Math.cos(time * 2)
        }
        ik.solve(goals)
        remap.apply()
        const end = Math.round(time * 60)
        source.x = action === 0 ? 192 : 124
        target.visible = action !== 0
        fabric.visible = action >= 2
        // 晚切到披风时仅重放最近一秒，不追算此前未挂载的所有帧。
        tick = Math.max(tick, end - 60)
        while (tick < end && fabric.visible) {
          if (action === 3 && tick % 12 === 0) {
            cloth.impulse([-1.15, 0.48, -0.4])
          }
          cloth.advance(1 / 60)
          tick++
        }
        if (fabric.visible) {
          for (const [i, panel] of panels.entries()) {
            const k = Math.floor(i / 6) * 7 + i % 6
            for (let j = 0; j < 4; j++) {
              const p = cloth.positions[k + (j < 2 ? j : 10 - j)]!
              panel.points[j * 2] = (p[0] + 0.31 * p[2]) * scale
              panel.points[j * 2 + 1] = -p[1] * scale
            }
          }
        }
        drawSource()
        drawTarget()
        view.render()
        return `4 个末端 · ${action ? '11 节点重定向' : '关节限位'} · ${fabric.visible ? '63 个布料粒子' : '未挂载披风'}`
      },
      dispose: view.dispose,
    }
  },
}
