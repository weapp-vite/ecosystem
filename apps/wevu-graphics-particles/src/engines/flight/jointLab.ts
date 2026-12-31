import type { CanvasRenderer3D, Mesh3D } from '@wevu/pixijs/3d'
import { createJointWorld3D } from '@wevu/pixijs/physics'
import { shadedBox } from './projected'

type Renderer = Pick<CanvasRenderer3D, 'createMesh' | 'resize' | 'dispose' | 'render'> & { markSolid?: (mesh: Mesh3D) => void }
type Vec = readonly [number, number, number]

export function createJointLab(r: Renderer) {
  const world = createJointWorld3D({ gravity: [0, -9.8, 0], iterations: 8 })
  const meshes: Mesh3D[] = []
  const steel = [0.75, 0.84, 1] as const
  function box(color: Vec, x: number, y: number, z: number) {
    const mesh = r.createMesh(shadedBox(color))
    r.markSolid?.(mesh)
    mesh.scale[0] = x
    mesh.scale[1] = y
    mesh.scale[2] = z
    meshes.push(mesh)
    return mesh
  }
  const divider = [0.2, 0.25, 0.39] as const
  box(divider, 5.6, 0.018, 0.01)
  box(divider, 0.018, 5.6, 0.01)
  function pin(x: number, y: number) {
    return world.add({ position: [x, y, 0], halfSize: [0.12, 0.12, 0.22], mass: 0 })
  }
  const top = 2.29
  const bottom = -0.53
  const hinge = pin(-1.43, top)
  const spring = pin(1.43, top)
  const rope = pin(-1.43, bottom)
  const distance = pin(1.43, bottom)
  const length = 1.64
  const zero = [0, 0, 0] as const
  const cube = [0.21, 0.21, 0.21] as const
  function weight(position: Vec, color: Vec, rotation: Vec, halfSize: Vec = cube) {
    const body = world.add({ position, rotation, halfSize })
    const mesh = box(color, 2 * halfSize[0], 2 * halfSize[1], 2 * halfSize[2])
    return { body, mesh, position, rotation }
  }
  const coil = Array.from({ length: 12 }, () => box([0.22, 0.91, 0.8], 1, 0.045, 0.045))
  const cord = [box([1, 0.73, 0.34], 1, 0.04, 0.04), box([1, 0.73, 0.34], 1, 0.04, 0.04)] as const
  const rod = box(steel, 1, 0.075, 0.075)
  const angle = -0.73
  const arm = 0.79
  const bar = weight([-1.43 + arm * Math.sin(angle), top - arm * Math.cos(angle), 0], [1, 0.46, 0.32], [0, 0, angle], [0.14, 0.89, 0.13])
  const bounce = weight([1.43, top - 0.64, 0], [0.22, 0.91, 0.8], [0.28, -0.41, 0])
  const drop = weight([-2.18, bottom - 0.3, 0], [1, 0.73, 0.34], [0.27, 0.4, -0.25])
  const bob = weight([1.43 + length * Math.sin(0.61), bottom - length * Math.cos(0.61), 0], [0.66, 0.58, 1], [0.32, -0.42, 0.24])
  const weights = [bar, bounce, drop, bob]
  world.addJoint(hinge, bar.body, { type: 'hinge', anchorB: [0, arm, 0] })
  world.addJoint(spring, bounce.body, { type: 'spring', length: 1, stiffness: 36, damping: 0.65 })
  world.addJoint(rope, drop.body, { type: 'rope', length })
  world.addJoint(distance, bob.body, { type: 'distance', length })
  for (const anchor of [hinge, spring, rope, distance]) {
    const cap = box(steel, 0.24, 0.24, 0.44)
    cap.position[0] = anchor.position[0]
    cap.position[1] = anchor.position[1]
    cap.rotation[2] = Math.PI / 4
  }
  function segment(mesh: Mesh3D, x: number, y: number, endX: number, endY: number) {
    mesh.position[0] = (x + endX) / 2
    mesh.position[1] = (y + endY) / 2
    mesh.scale[0] = Math.hypot(endX - x, endY - y) + mesh.scale[1] / 2
    mesh.rotation[2] = Math.atan2(endY - y, endX - x)
  }
  function render() {
    for (const { body, mesh } of weights) {
      for (let k = 0; k < 3; k++) {
        mesh.position[k] = body.position[k]!
        mesh.rotation[k] = body.rotation[k]!
      }
    }
    const [x, y] = spring.position
    let px = x
    let py = y
    for (let i = 1; i <= coil.length; i++) {
      const nx = x + (i === coil.length ? 0 : i % 2 ? 0.13 : -0.13)
      const ny = y + (bounce.body.position[1] - y) * i / coil.length
      segment(coil[i - 1]!, px, py, nx, ny)
      px = nx
      py = ny
    }
    // 两段等长绳的折点沿垂线下垂；绳拉紧时自动收为直线。
    const [ax, ay] = rope.position
    const [bx, by] = drop.body.position
    const dx = bx - ax
    const dy = by - ay
    const d2 = dx * dx + dy * dy
    const sag = 0.5 * Math.sqrt(Math.max(0, length * length - d2) / Math.max(d2, 1e-8))
    const mx = (ax + bx) / 2 - dy * sag
    const my = (ay + by) / 2 + dx * sag
    segment(cord[0], ax, ay, mx, my)
    segment(cord[1], mx, my, bx, by)
    segment(rod, distance.position[0], distance.position[1], bob.body.position[0], bob.body.position[1])
    r.render(meshes)
  }
  return {
    render,
    resize: r.resize,
    dispose: r.dispose,
    advance: world.advance,
    angle: () => Math.round(bar.body.rotation[2] * 180 / Math.PI),
    reset() {
      world.resetClock()
      for (const { body, position, rotation } of weights) {
        world.move(body, position)
        world.setRotation(body, rotation)
        world.setVelocity(body, zero)
        world.setAngularVelocity(body, zero)
      }
    },
  }
}
