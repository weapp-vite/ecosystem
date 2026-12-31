import type { PbrGeometry, PbrMesh, PbrVector } from '../studio/light'
import type { Camera3D } from './types'
import { checkGeometry, createBoundsCache } from '../studio/light/geometry'
import { posedCenter } from '../studio/light/morph'
import { animatedTranslations } from './adaptiveBounds'
import { NEAR, writeModel, writeViewProjection } from './matrices'

export interface GeometryLodLevel {
  /** 包围盒投影的最长边低于此像素数时切入；按阈值从大到小排列。 */
  below: number
  geometry: PbrGeometry
  /** 蒙皮网格仅在沿用原位置数组时可省略；换顶点后必须提供对应的关节和权重。 */
  skin?: PbrMesh['skin']
  /** 形变网格换顶点时须提供对应目标和权重；仅换索引时沿用第 0 级。 */
  morph?: PbrMesh['morph']
}

export interface GeometryLodEntry {
  /** 原始网格就是第 0 级；不提供降级几何时仅参与空间裁剪。 */
  mesh: PbrMesh
  levels?: readonly GeometryLodLevel[]
  /** 覆盖所有级别的局部包围盒。省略时自动跟随蒙皮、形变和动态几何；提供后跳过逐顶点计算。 */
  bounds?: { min: PbrVector, max: PbrVector }
}

export interface GeometryLodOptions {
  /** 像素阈值上下两侧的滞回比例，取值 [0, 1)，默认 0.1。 */
  hysteresis?: number
}

// 前三项为最小点，后三项为最大点。叶子和内节点使用同一套平面测试。
interface BoxNode {
  box: Float64Array
  parent?: Branch
}

interface Branch extends BoxNode {
  left: Tree
  right: Tree
}

interface Leaf extends BoxNode {
  index: number
  entry: GeometryLodEntry
  local: Float64Array
  level: number
  draw: PbrMesh
}

type Tree = Branch | Leaf

function refit(node: Branch) {
  const a = node.left.box
  const b = node.right.box
  for (let i = 0; i < 3; i++) {
    node.box[i] = Math.min(a[i]!, b[i]!)
    node.box[i + 3] = Math.max(a[i + 3]!, b[i + 3]!)
  }
}

function buildTree(leaves: Leaf[], order: Uint32Array): Tree {
  if (order.length === 1) {
    return leaves[order[0]!]!
  }
  let axis = 0
  let span = -1
  for (let i = 0; i < 3; i++) {
    let min = Infinity
    let max = -Infinity
    for (const index of order) {
      const box = leaves[index]!.box
      const center = box[i]! + box[i + 3]!
      min = Math.min(min, center)
      max = Math.max(max, center)
    }
    if (max - min > span) {
      axis = i
      span = max - min
    }
  }
  order.sort((a, b) => {
    const x = leaves[a]!.box
    const y = leaves[b]!.box
    return (x[axis]! + x[axis + 3]!) - (y[axis]! + y[axis + 3]!)
  })
  const mid = order.length >> 1
  const left = buildTree(leaves, order.subarray(0, mid))
  const right = buildTree(leaves, order.subarray(mid))
  const node = { left, right, box: new Float64Array(6) }
  left.parent = right.parent = node
  refit(node)
  return node
}

function transform(leaf: Leaf, model: Float32Array) {
  const { box, local, entry } = leaf
  if (entry.bounds) {
    local.set(entry.bounds.min)
    local.set(entry.bounds.max, 3)
  }
  writeModel(model, entry.mesh)
  for (let i = 0; i < 3; i++) {
    if (!(local[i]! <= local[i + 3]!)) {
      throw new RangeError('Invalid geometry LOD bounds')
    }
    let min = model[12 + i]!
    let max = min
    for (let j = 0; j < 3; j++) {
      const m = model[4 * j + i]!
      const a = m * local[j]!
      const b = m * local[j + 3]!
      min += Math.min(a, b)
      max += Math.max(a, b)
    }
    if (!Number.isFinite(min + max)) {
      throw new RangeError('Non-finite geometry LOD bounds or transform')
    }
    box[i] = min
    box[i + 3] = max
  }
}

function projectedSize(box: Float64Array, vp: Float64Array, width: number, height: number) {
  let x0 = Infinity
  let x1 = -Infinity
  let y0 = Infinity
  let y1 = -Infinity
  for (let i = 0; i < 8; i++) {
    const x = box[i & 1 ? 3 : 0]!
    const y = box[i & 2 ? 4 : 1]!
    const z = box[i & 4 ? 5 : 2]!
    const w = vp[3]! * x + vp[7]! * y + vp[11]! * z + vp[15]!
    if (w <= NEAR) {
      return Infinity
    }
    const u = (vp[0]! * x + vp[8]! * z + vp[12]!) / w
    const v = (vp[1]! * x + vp[5]! * y + vp[9]! * z + vp[13]!) / w
    x0 = Math.min(x0, u)
    x1 = Math.max(x1, u)
    y0 = Math.min(y0, v)
    y1 = Math.max(y1, v)
  }
  return Math.max((x1 - x0) * width, (y1 - y0) * height) / 2
}

function triangles(geometry: PbrGeometry) {
  return geometry.indices ? geometry.indices.length / 3 : geometry.positions.length / 9
}

// 以不动的对边 AB 为轴，移动角点后新旧面法线的点积必须为正。
function sameWinding(p: Float32Array, a: number, b: number, from: number, to: number) {
  const x = p[3 * a]!
  const y = p[3 * a + 1]!
  const z = p[3 * a + 2]!
  const ux = p[3 * b]! - x
  const uy = p[3 * b + 1]! - y
  const uz = p[3 * b + 2]! - z
  const vx = p[3 * from]! - x
  const vy = p[3 * from + 1]! - y
  const vz = p[3 * from + 2]! - z
  const wx = p[3 * to]! - x
  const wy = p[3 * to + 1]! - y
  const wz = p[3 * to + 2]! - z
  return (ux * ux + uy * uy + uz * uz) * (vx * wx + vy * wy + vz * wz)
    > (ux * vx + uy * vy + uz * vz) * (ux * wx + uy * wy + uz * wz)
}

/**
 * 在局部网格内折叠相邻内点，cells 是最长轴的分段数，越小越粗。
 * 保留边界、拆点接缝和原属性数组（可沿用蒙皮），只创建较短的三角形索引。
 * 适合离线或加载时处理有共享索引的流形；无索引或没有安全折叠时返回原几何。
 */
export function simplifyPbrGeometry(geometry: PbrGeometry, cells: number): PbrGeometry {
  if (!Number.isSafeInteger(cells) || cells <= 0) {
    throw new RangeError('Expected a positive geometry LOD grid resolution')
  }
  checkGeometry(geometry)
  const { positions: p, normals: n, tangents, indices } = geometry
  if (!indices) {
    return geometry
  }
  const box = createBoundsCache().get(geometry)
  const extent = 2 * Math.max(box.dx, box.dy, box.dz)
  if (!extent) {
    return geometry
  }
  const scale = cells / extent
  const faces = indices.slice()
  const incident: Set<number>[] = []
  for (let i = 0; i < faces.length; i++) {
    const ring = incident[faces[i]!] ??= new Set<number>()
    ring.add(i - i % 3)
  }
  const neighbors = new Map<number, number>()
  let removed = 0
  for (let source = 0; source < incident.length; source++) {
    const ring = incident[source]
    if (!ring || ring.size < 3) {
      continue
    }
    neighbors.clear()
    for (const face of ring) {
      for (let i = face; i < face + 3; i++) {
        const v = faces[i]!
        if (v !== source) {
          neighbors.set(v, (neighbors.get(v) ?? 0) + 1)
        }
      }
    }
    const s = source * 3
    let best = Infinity
    let target = -1
    for (const [v, count] of neighbors) {
      // 只移除所有邻边均被两面共用的顶点，避免掀开边界或纹理接缝。
      if (count !== 2) {
        target = -1
        break
      }
      const t = v * 3
      if (Math.round((p[s]! - box.x) * scale) !== Math.round((p[t]! - box.x) * scale)
        || Math.round((p[s + 1]! - box.y) * scale) !== Math.round((p[t + 1]! - box.y) * scale)
        || Math.round((p[s + 2]! - box.z) * scale) !== Math.round((p[t + 2]! - box.z) * scale)
        || n[s]! * n[t]! + n[s + 1]! * n[t + 1]! + n[s + 2]! * n[t + 2]! <= 0
        || (tangents && tangents[source * 4 + 3] !== tangents[v * 4 + 3])) {
        continue
      }
      const dx = p[s]! - p[t]!
      const dy = p[s + 1]! - p[t + 1]!
      const dz = p[s + 2]! - p[t + 2]!
      const d = dx * dx + dy * dy + dz * dz
      if (d < best) {
        best = d
        target = v
      }
    }
    if (target === -1) {
      continue
    }
    // 两个端点的公共邻点只能是待删两面的对顶点；它们还不能与目标构成重复面。
    let first = -1
    let second = -1
    let valid = true
    for (const face of ring) {
      const a = faces[face] === source ? faces[face + 1]! : faces[face]!
      const b = faces[face + 2] === source ? faces[face + 1]! : faces[face + 2]!
      if (a === target || b === target) {
        second = first
        first = a === target ? b : a
      }
      else if (!sameWinding(p, a, b, source, target)) {
        valid = false
        break
      }
    }
    if (!valid || first === second || second === -1) {
      continue
    }
    const adjacent = incident[target]!
    for (const face of adjacent) {
      if (ring.has(face)) {
        continue
      }
      let shared = 0
      for (let i = face; i < face + 3; i++) {
        const v = faces[i]!
        if (v !== target && neighbors.has(v) && (++shared > 1 || (v !== first && v !== second))) {
          valid = false
          break
        }
      }
      if (!valid) {
        break
      }
    }
    if (!valid) {
      continue
    }
    for (const face of ring) {
      if (adjacent.has(face)) {
        for (let i = face; i < face + 3; i++) {
          incident[faces[i]!]!.delete(face)
        }
        removed += 3
      }
      else {
        const i = faces[face] === source ? face : faces[face + 1] === source ? face + 1 : face + 2
        faces[i] = target
        adjacent.add(face)
      }
    }
    ring.clear()
  }
  if (!removed) {
    return geometry
  }
  const reduced = new Uint16Array(faces.length - removed)
  let out = 0
  for (let i = 0; i < faces.length; i += 3) {
    // 用邻接表识别被折叠的面，避免把输入中原本存在的退化面误当作删除标记。
    if (incident[faces[i]!]!.has(i)) {
      reduced[out++] = faces[i]!
      reduced[out++] = faces[i + 1]!
      reduced[out++] = faces[i + 2]!
    }
  }
  return { ...geometry, indices: reduced }
}

function setTier(draw: PbrMesh, mesh: PbrMesh, tier: GeometryLodLevel) {
  draw.geometry = tier.geometry
  draw.skin = tier.skin ?? mesh.skin
  draw.morph = tier.morph ?? mesh.morph
  if (tier.geometry.positions === mesh.geometry.positions && mesh.geometry.dynamicVersion !== undefined) {
    tier.geometry.dynamicVersion = mesh.geometry.dynamicVersion
  }
}

function select(leaf: Leaf, pixels: number, h: number) {
  const { entry: { levels, mesh }, draw, level } = leaf
  let next = 0
  const count = levels?.length ?? 0
  while (next < count) {
    const factor = level < 0 ? 1 : next < level ? 1 + h : 1 - h
    if (pixels >= levels![next]!.below * factor) {
      break
    }
    next++
  }
  leaf.level = next
  if (!next) {
    return mesh
  }
  setTier(draw, mesh, levels![next - 1]!)
  draw.position = mesh.position
  draw.rotation = mesh.rotation
  draw.scale = mesh.scale
  draw.material = mesh.material
  draw.castShadow = mesh.castShadow
  draw.receiveShadow = mesh.receiveShadow
  return draw
}

/**
 * 按世界空间包围盒建立平衡 BVH。query 返回可直接交给 PBR 渲染器的借用数组，
 * 下次查询会复用数组、降级网格和 stats。保留输入顺序，透明物体由渲染器稳定地按深度混合。
 * 仅裁剪当前相机；若需视锥外的投影物体，阴影通道应使用独立的可见集。
 */
export function createGeometryLod(entries: readonly GeometryLodEntry[], options: GeometryLodOptions = {}) {
  const h = options.hysteresis ?? 0.1
  if (!(h >= 0 && h < 1)) {
    throw new RangeError('Invalid geometry LOD hysteresis')
  }
  const model = new Float32Array(16)
  const vp = new Float64Array(16)
  const planes = new Float64Array(24)
  const meshes: PbrMesh[] = []
  const stats = {
    total: 0,
    visible: 0,
    visitedNodes: 0,
    testedMeshes: 0,
    triangles: 0,
    /** 本次可见网格若全部按第 0 级绘制的三角形数。 */
    sourceTriangles: 0,
    /** 各级实际绘制的网格数，首项是第 0 级。 */
    lodCounts: [] as number[],
  }
  let leaves: Leaf[]
  let order: Uint32Array
  let root: Tree | undefined
  let animated: number[]
  const cache = createBoundsCache()
  const pose = { x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 0 }

  function updateBounds({ entry: { mesh, levels, bounds }, draw, local }: Leaf) {
    if (bounds) {
      return
    }
    local.fill(Infinity, 0, 3)
    local.fill(-Infinity, 3)
    for (let i = 0; i <= (levels?.length ?? 0); i++) {
      if (i) {
        const tier = levels![i - 1]!
        // 简化器仅替换索引，不必为每级重复执行相同的形变。
        if (tier.geometry.positions === mesh.geometry.positions && !tier.skin && !tier.morph) {
          continue
        }
        setTier(draw, mesh, tier)
      }
      const part = i ? draw : mesh
      const deformed = part.skin || part.morph
      if (deformed) {
        posedCenter(part, pose)
      }
      const b = deformed ? pose : cache.get(part.geometry)
      local[0] = Math.min(local[0]!, b.x - b.dx)
      local[1] = Math.min(local[1]!, b.y - b.dy)
      local[2] = Math.min(local[2]!, b.z - b.dz)
      local[3] = Math.max(local[3]!, b.x + b.dx)
      local[4] = Math.max(local[4]!, b.y + b.dy)
      local[5] = Math.max(local[5]!, b.z + b.dz)
    }
  }

  function reset() {
    stats.visitedNodes = stats.testedMeshes = stats.visible = stats.triangles = stats.sourceTriangles = 0
    stats.lodCounts.fill(0)
  }

  /** 更换网格、几何、蒙皮或层级后重建；重建也会清除滞回历史。 */
  function rebuild(next: readonly GeometryLodEntry[] = entries) {
    const moving: number[] = []
    const checked = new Set<PbrGeometry>()
    const indices = new Uint32Array(next.length)
    let count = 1
    const items = next.map((entry, index) => {
      const { mesh, levels } = entry
      const local = new Float64Array(6)
      let dynamic = !!(mesh.skin || mesh.morph || animatedTranslations.has(mesh))
      let threshold = Infinity
      const length = levels?.length ?? 0
      count = Math.max(count, length + 1)
      for (let i = 0; i <= length; i++) {
        const tier = i ? levels![i - 1]! : undefined
        const geometry = tier?.geometry ?? mesh.geometry
        if (tier) {
          if (!(tier.below > 0 && tier.below < threshold)) {
            throw new RangeError('Expected decreasing positive geometry LOD thresholds')
          }
          threshold = tier.below
        }
        if (!checked.has(geometry)) {
          checkGeometry(geometry)
          cache.release(geometry)
          checked.add(geometry)
        }
        const skin = tier?.skin ?? (geometry.positions === mesh.geometry.positions ? mesh.skin : undefined)
        const size = geometry.positions.length / 3 * 4
        const extra = skin?.joints1 || skin?.weights1
        if (!!skin !== !!mesh.skin || (skin && (skin.joints.length !== size || skin.weights.length !== size))
          || (extra && (skin?.joints1?.length !== size || skin?.weights1?.length !== size))) {
          throw new RangeError('Incompatible geometry LOD skin')
        }
        const morph = tier?.morph ?? (geometry.positions === mesh.geometry.positions ? mesh.morph : undefined)
        if (!!morph !== !!mesh.morph || (morph && (morph.targets.length !== morph.weights.length
          || morph.targets.some(t => (t.positions && t.positions.length !== geometry.positions.length)
            || (t.normals && t.normals.length !== geometry.positions.length))))) {
          throw new RangeError('Incompatible geometry LOD morph')
        }
        if (geometry.dynamicVersion !== undefined) {
          dynamic = true
        }
      }
      if (dynamic) {
        moving.push(index)
      }
      const leaf = { entry, index, local, level: -1, draw: length ? { ...mesh } : mesh, box: new Float64Array(6) }
      updateBounds(leaf)
      transform(leaf, model)
      indices[index] = index
      return leaf
    })
    root = items.length ? buildTree(items, indices) : undefined
    entries = next
    leaves = items
    animated = moving
    order = indices
    meshes.length = 0
    stats.total = items.length
    stats.lodCounts.length = count
    reset()
  }

  /** 原地修改 TRS 或局部包围盒后，按输入下标更新叶子及祖先，无需重扫场景。 */
  function markDirty(index: number) {
    const leaf = leaves[index]
    if (!leaf) {
      throw new RangeError('Invalid geometry LOD entry index')
    }
    updateBounds(leaf)
    transform(leaf, model)
    for (let node = leaf.parent; node; node = node.parent) {
      refit(node)
    }
  }

  function visit(node: Tree) {
    stats.visitedNodes++
    if ('index' in node) {
      stats.testedMeshes++
    }
    const box = node.box
    for (let p = 0; p < 24; p += 4) {
      const x = planes[p]!
      const y = planes[p + 1]!
      const z = planes[p + 2]!
      if (x * box[x < 0 ? 0 : 3]! + y * box[y < 0 ? 1 : 4]! + z * box[z < 0 ? 2 : 5]! + planes[p + 3]! < -1e-6) {
        return
      }
    }
    if ('index' in node) {
      order[stats.visible++] = node.index
    }
    else {
      visit(node.left)
      visit(node.right)
    }
  }

  /** 宽高使用实际渲染视口的像素尺寸，投影与 PBR 渲染器一致。 */
  function query(camera: Camera3D, width: number, height: number): readonly PbrMesh[] {
    if (!(width > 0 && height > 0 && Number.isFinite(width + height))) {
      throw new RangeError('Invalid geometry LOD viewport')
    }
    writeViewProjection(vp, width / height, camera)
    for (let i = 0; i < 6; i++) {
      const row = i >> 1
      const sign = i % 2 ? -1 : 1
      const p = i * 4
      for (let k = 0; k < 4; k++) {
        planes[p + k] = vp[4 * k + 3]! + sign * vp[4 * k + row]!
      }
      const length = Math.hypot(planes[p]!, planes[p + 1]!, planes[p + 2]!)
      for (let k = p; k < p + 4; k++) {
        planes[k] = planes[k]! / length
      }
    }
    reset()
    for (const index of animated) {
      markDirty(index)
    }
    if (root) {
      visit(root)
    }
    // 仅对命中的下标原地排序，不遍历被整个子树剔除的物体。
    if (stats.visible > 1) {
      order.subarray(0, stats.visible).sort()
    }
    for (let i = 0; i < stats.visible; i++) {
      const leaf = leaves[order[i]!]!
      const pixels = leaf.entry.levels?.length ? projectedSize(leaf.box, vp, width, height) : 0
      const mesh = select(leaf, pixels, h)
      meshes[i] = mesh
      stats.triangles += triangles(mesh.geometry)
      stats.sourceTriangles += triangles(leaf.entry.mesh.geometry)
      stats.lodCounts[leaf.level] = stats.lodCounts[leaf.level]! + 1
    }
    meshes.length = stats.visible
    return meshes
  }

  rebuild()
  return { query, markDirty, rebuild, stats }
}
