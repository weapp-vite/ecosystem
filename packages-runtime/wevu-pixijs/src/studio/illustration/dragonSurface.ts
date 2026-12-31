import type { Json } from './json'
import type { Bone, Matrix, Update } from './rig'
import type { Track } from './timeline'
import { concatenate, matrixAt } from './constraints/world'
import { deformation } from './deform'
import { numbers } from './deform/bind'
import { integer } from './json'

// DragonBones 的 Surface 以中心为原点，外圈连接到由四个角估算的整体仿射平面。
const edge = 200
const outer = 1000
const span = edge * 2

/** Surface 骨骼插件。控制点为父空间坐标，按行排列，每个格沿右上到左下的对角线分片。 */
export function dragonBonesSurface2D(bone: Bone, item: Json, track: Track, duration: number, updates: Update[]) {
  const cols = integer(item.segmentX, 1)
  const rows = integer(item.segmentY, 1)
  const vertices = numbers(item.vertices)
  if ((item.type !== 'surface' && item.type !== 1) || vertices.length !== (cols + 1) * (rows + 1) * 2 || vertices.length > 2 ** 21) {
    throw new RangeError('Invalid DragonBones surface grid')
  }
  const dx = span / cols
  const dy = span / rows
  const stride = (cols + 3) * 2
  const points = new Float64Array((rows + 3) * stride)
  const sample = deformation(new Float32Array(vertices), track, false, duration)
  let local: Float32Array
  updates.push((time, last) => {
    local = sample(time, last)
  })
  const { world } = bone
  const patch = { ...world }
  const bound = { ...world }
  let previous = -1
  function project(index: number, x: number, y: number, m: Matrix) {
    points[index] = m.x + m.a * x + m.c * y
    points[index + 1] = m.y + m.b * x + m.d * y
  }
  function update() {
    previous = -1
    const parent = bone.parent
    for (let j = 0, v = 0; j <= rows; j++) {
      let index = (j + 1) * stride + 2
      for (let i = 0; i <= cols; i++, index += 2) {
        const x = local[v++]!
        const y = local[v++]!
        if (parent) {
          project(index, x, y, matrixAt(parent, x, y))
        }
        else {
          points[index] = x
          points[index + 1] = y
        }
      }
    }
    const tl = stride + 2
    const tr = tl + cols * 2
    const bl = tl + rows * stride
    const br = bl + cols * 2
    world.x = (points[tl]! + points[tr]! + points[bl]! + points[br]!) * 0.25
    world.y = (points[tl + 1]! + points[tr + 1]! + points[bl + 1]! + points[br + 1]!) * 0.25
    world.a = ((points[tr]! + points[br]!) * 0.5 - world.x) / edge
    world.b = ((points[tr + 1]! + points[br + 1]!) * 0.5 - world.y) / edge
    world.c = ((points[bl]! + points[br]!) * 0.5 - world.x) / edge
    world.d = ((points[bl + 1]! + points[br + 1]!) * 0.5 - world.y) / edge
    for (let i = 0; i <= cols; i++) {
      const x = i * dx - edge
      project((i + 1) * 2, x, -outer, world)
      project((rows + 2) * stride + (i + 1) * 2, x, outer, world)
    }
    for (let i = 0; i <= rows; i++) {
      const y = i * dy - edge
      project((i + 1) * stride, -outer, y, world)
      project((i + 2) * stride - 2, outer, y, world)
    }
  }

  function cell(x: number, y: number) {
    const sideX = Math.abs(x) > edge
    const sideY = Math.abs(y) > edge
    if ((sideX && sideY) || Math.abs(x) >= outer || Math.abs(y) >= outer) {
      return world
    }
    const i = sideX ? (x < 0 ? -1 : cols) : Math.min(cols - 1, Math.floor((x + edge) / dx))
    const j = sideY ? (y < 0 ? -1 : rows) : Math.min(rows - 1, Math.floor((y + edge) / dy))
    const x0 = i < 0 ? -outer : i * dx - edge
    const y0 = j < 0 ? -outer : j * dy - edge
    const w = sideX ? outer - edge : dx
    const h = sideY ? outer - edge : dy
    const lower = (x - x0) * h + (y - y0) * w > w * h
    const base = (j + 1) * stride + (i + 1) * 2
    const id = base + Number(lower)
    if (previous !== id) {
      // 上三角以左上角为原点，下三角反向取右下角，避免旋转角分解和退化格除零。
      const ax = lower ? base + stride : base
      const ay = lower ? base + 2 : base
      patch.a = (points[ax + 2]! - points[ax]!) / w
      patch.b = (points[ax + 3]! - points[ax + 1]!) / w
      patch.c = (points[ay + stride]! - points[ay]!) / h
      patch.d = (points[ay + stride + 1]! - points[ay + 1]!) / h
      patch.x = points[ay]! - patch.a * (lower ? x0 + w : x0) - patch.c * y0
      patch.y = points[ay + 1]! - patch.b * (lower ? x0 + w : x0) - patch.d * y0
      previous = id
    }
    return patch
  }

  bone.surface = {
    update,
    at(x, y, bind) {
      if (!bind) {
        return cell(x, y)
      }
      // 权重的逆绑定变换和未蒙皮网格的显示变换都先于选格，不能用槽位原点代替顶点。
      const { a, b, c, d } = bind
      const m = cell(a * x + c * y + bind.x, b * x + d * y + bind.y)
      return concatenate(bound, m, bind)
    },
  }
}
