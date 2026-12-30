import type { Camera3D } from '@wevu/pixijs/3d'
import type { RigidFeedback3D } from '@wevu/pixijs/physics'
import { createProjection3D } from '@wevu/pixijs/3d'
import { triangles } from './denseFeedback.ts'
import { maxPoints, maxSpeeds, speedOffset } from './denseProbe.ts'

/** 逻辑视口 360²；每条箭头两个四边形和一个三角形，接触点用菱形。 */
export function denseVectors() {
  const { frame, line, vertex } = triangles(360, 4 * maxPoints + 3 * maxSpeeds)
  const occupied = new Uint8Array(18 * 18)
  const point: [number, number, number] = [0, 0, 0]
  const from = { x: 0, y: 0, scale: 0 }
  const to = { ...from }
  let projection: ReturnType<typeof createProjection3D> | undefined
  let version = 0
  let last: Float32Array | undefined
  let flags = 0
  let cut: number | undefined
  let lensX: number | undefined
  let lensY: number | undefined

  function arrow(x: number, y: number, dx: number, dy: number, color: number, focus: boolean) {
    const size = Math.hypot(dx, dy)
    if (size < 0.001) {
      return
    }
    const u = dx / size
    const v = dy / size
    // 低速也保留可读的箭头，真正静止或沿视线方向的分量不画。
    const length = color === 3 ? (focus ? 34 : 14) : Math.min(focus ? 70 : 32, focus ? 18 + size * 10 : 8 + size * 5)
    const head = Math.min(focus ? 8 : 5, length * 0.45)
    const a = x + (length - head) * u
    const b = y + (length - head) * v
    line(x, y, a, b, focus ? 2.7 : 1.6, 5, 0.88)
    line(x, y, a, b, focus ? 1.6 : 0.85, color, 1)
    vertex(a - v * head * 0.6, b + u * head * 0.6, color, 1)
    vertex(a + v * head * 0.6, b - u * head * 0.6, color, 1)
    vertex(x + u * length, y + v * length, color, 1)
  }
  function dot(x: number, y: number, r: number) {
    vertex(x - r, y, 2, 1)
    vertex(x, y - r, 2, 1)
    vertex(x + r, y, 2, 1)
    vertex(x - r, y, 2, 1)
    vertex(x + r, y, 2, 1)
    vertex(x, y + r, 2, 1)
  }
  return (view: Camera3D, moved: boolean, pose: Float32Array, data: Float32Array, layers: number, base: RigidFeedback3D) => {
    const lens = base.lens
    if (!moved && last === data && flags === layers && cut === base.maxX && lensX === lens?.x && lensY === lens?.y) {
      return frame
    }
    if (!projection || moved) {
      projection = createProjection3D(360, 360, view)
    }
    last = data
    flags = layers
    cut = base.maxX
    lensX = lens?.x
    lensY = lens?.y
    frame.vertexVersion = ++version
    frame.used = 0
    occupied.fill(0)
    const focus = data[0]! >= 0
    const count = data[1]!
    const end = count + data[2]!
    for (let i = 0; i < end; i++) {
      const contact = i < count
      if (!(flags & (contact ? 3 : 4))) {
        continue
      }
      const k = contact ? 3 + i * 8 : speedOffset + (i - count) * 4
      const id = data[k]!
      const other = contact ? data[k + 1]! : -1
      if (cut !== undefined && (pose[id * 7]! > cut || (other >= 0 && pose[other * 7]! > cut))) {
        continue
      }
      const origin = contact ? data : pose
      const j = contact ? k + 2 : id * 7
      for (let d = 0; d < 3; d++) {
        point[d] = origin[j + d]!
      }
      if (!projection.project(point, from)) {
        continue
      }
      let x = from.x
      let y = from.y
      if (lens) {
        const dx = (x / 360 - lens.x) * lens.zoom
        const dy = (y / 360 - lens.y) * lens.zoom
        if (Math.max(Math.abs(dx), Math.abs(dy)) < lens.size / 2) {
          x = 360 * (lens.left + lens.size / 2 + dx)
          y = 360 * (lens.top + lens.size / 2 + dy)
        }
        else if (x >= lens.left * 360 && x <= (lens.left + lens.size) * 360 && y >= lens.top * 360 && y <= (lens.top + lens.size) * 360) {
          continue
        }
      }
      if (x < 0 || y < 0 || x >= 360 || y >= 360) {
        continue
      }
      const cell = Math.floor(x / 20) + Math.floor(y / 20) * 18
      const bit = contact ? 1 : 2
      if (!focus && (occupied[cell]! & bit)) {
        continue
      }
      occupied[cell] = occupied[cell]! | bit
      if (!contact || (flags & 2)) {
        const vector = contact ? k + 5 : k + 1
        for (let d = 0; d < 3; d++) {
          point[d] = point[d]! + data[vector + d]! * 0.01
        }
        if (projection.project(point, to)) {
          const scale = 100 / from.scale
          arrow(x, y, (to.x - from.x) * scale, (to.y - from.y) * scale, contact ? 3 : 4, focus)
        }
      }
      if (contact && (flags & 1)) {
        dot(x, y, focus ? 4 : 2.5)
      }
    }
    return frame
  }
}
