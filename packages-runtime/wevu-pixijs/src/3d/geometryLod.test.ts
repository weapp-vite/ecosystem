import type { PbrGeometry, PbrScene } from '../studio/light'
import { describe, expect, it } from 'vitest'
import { createPbrMesh } from '../studio/light'
import { createGeometryLod, simplifyPbrGeometry } from './geometryLod'

const camera = { position: [0, 0, 10], target: [0, 0, 0] } as const

function fan(): PbrGeometry {
  return {
    positions: new Float32Array([0, 0, 0, -1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
    uvs: new Float32Array([0.5, 0.5, 0, 0, 1, 0, 1, 1, 0, 1]),
    indices: new Uint16Array([0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 1]),
  }
}

const triangle = {
  positions: new Float32Array([-1, -1, 0, 1, -1, 0, 0, 1, 0]),
  normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
}

describe('geometry LOD', () => {
  it('folds interior edges without changing the outline, winding, UVs or source topology', () => {
    const fine = fan()
    const coarse = simplifyPbrGeometry(fine, 1)
    expect(coarse.indices).toHaveLength(6)
    expect(coarse.uvs).toBe(fine.uvs)
    expect(coarse.positions).toBe(fine.positions)
    expect(fine.indices).toEqual(fan().indices)
    const p = coarse.positions
    const indices = coarse.indices!
    let area = 0
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i]! * 3
      const b = indices[i + 1]! * 3
      const c = indices[i + 2]! * 3
      const cross = (p[b]! - p[a]!) * (p[c + 1]! - p[a + 1]!) - (p[b + 1]! - p[a + 1]!) * (p[c]! - p[a]!)
      expect(cross).toBeGreaterThan(0)
      area += cross / 2
    }
    expect(area).toBe(4)
    expect(simplifyPbrGeometry(coarse, 1)).toBe(coarse)
  })

  it('changes actual draw geometry with two-sided pixel hysteresis, including jumps over a tier', () => {
    const mesh = createPbrMesh(fan())
    const middle = simplifyPbrGeometry(mesh.geometry, 1)
    const levels = [{ below: 100, geometry: middle }, { below: 40, geometry: triangle }]
    const lod = createGeometryLod([{ mesh, levels }], { hysteresis: 0.1 })
    // 深度 10 时，边长 2 的投影约为视口高度的 17.32%。
    const scene: PbrScene = { camera, meshes: lod.query(camera, 600, 600) }
    expect(scene.meshes[0]).toBe(mesh)
    expect(lod.query(camera, 540, 540)[0]).toBe(mesh)
    const draw = lod.query(camera, 500, 500)[0]!
    expect(draw.geometry).toBe(middle)
    expect(lod.stats).toMatchObject({ triangles: 2, sourceTriangles: 4, lodCounts: [0, 1, 0] })
    mesh.material = { alphaMode: 'BLEND', opacity: 0.4 }
    mesh.castShadow = false
    expect(lod.query(camera, 600, 600)).toBe(scene.meshes)
    expect(scene.meshes[0]).toBe(draw)
    expect(draw.material).toBe(mesh.material)
    expect(draw.castShadow).toBe(false)
    expect(lod.query(camera, 640, 640)[0]).toBe(mesh)
    expect(lod.query(camera, 180, 180)[0]!.geometry).toBe(triangle)
    expect(lod.stats).toMatchObject({ triangles: 1, sourceTriangles: 4, lodCounts: [0, 0, 1] })
    expect(lod.query(camera, 240, 240)[0]!.geometry).toBe(triangle)
    expect(lod.query(camera, 280, 280)[0]!.geometry).toBe(middle)
    expect(mesh.geometry.indices).toHaveLength(12)
  })

  it('prunes an off-screen subtree, refits moved leaves and preserves transparent tie order', () => {
    const entries = Array.from({ length: 64 }, (_, i) => {
      const mesh = createPbrMesh(triangle, { alphaMode: 'BLEND', opacity: (i + 1) / 64 })
      mesh.position[0] = 100 + i
      return { mesh }
    })
    const lod = createGeometryLod(entries)
    expect(lod.query(camera, 300, 300)).toEqual([])
    expect(lod.stats).toMatchObject({ visible: 0, visitedNodes: 1, testedMeshes: 0 })
    for (const index of [54, 3, 17]) {
      entries[index]!.mesh.position[0] = 3 - index / 10
      lod.markDirty(index)
    }
    const visible = lod.query(camera, 300, 300)
    expect(visible).toEqual([entries[3]!.mesh, entries[17]!.mesh, entries[54]!.mesh])
    expect(lod.stats.testedMeshes).toBeLessThan(entries.length)
    entries[17]!.mesh.position[0] = -100
    lod.markDirty(17)
    expect(lod.query(camera, 300, 300)).toEqual([entries[3]!.mesh, entries[54]!.mesh])
    lod.rebuild([entries[54]!, entries[3]!])
    expect(lod.query(camera, 300, 300)).toEqual([entries[54]!.mesh, entries[3]!.mesh])
    lod.rebuild([])
    expect(lod.query(camera, 300, 300)).toEqual([])
    expect(lod.stats).toMatchObject({ total: 0, triangles: 0, visible: 0 })
  })

  it('uses the transformed off-center bounds, viewport aspect, near and far planes', () => {
    const geometry = fan()
    for (let i = 0; i < geometry.positions.length; i += 3) {
      geometry.positions[i] = geometry.positions[i]! + 3
    }
    const mesh = createPbrMesh(geometry)
    mesh.position = [8, 13, 0]
    mesh.rotation[2] = Math.PI / 2
    mesh.scale = [-3, 0.5, 1]
    const near = createPbrMesh(triangle)
    near.position[2] = 9.95
    const far = createPbrMesh(triangle)
    far.position[2] = -991
    const lod = createGeometryLod([{ mesh }, { mesh: near }, { mesh: far }])
    expect(lod.query(camera, 320, 320)).toEqual([])
    expect(lod.query(camera, 640, 320)).toEqual([mesh])
    mesh.position[0] = 0
    lod.markDirty(0)
    expect(lod.query(camera, 320, 320)).toEqual([mesh])
  })

  it('includes off-center lower tiers in the tree and keeps full detail across the near plane', () => {
    const mesh = createPbrMesh(fan())
    mesh.position[0] = 20
    const shifted = { ...triangle, positions: new Float32Array([-21, -1, 0, -19, -1, 0, -20, 1, 0]) }
    const lod = createGeometryLod([{ mesh, levels: [{ below: 1000, geometry: shifted }] }])
    expect(lod.query(camera, 100, 100)[0]!.geometry).toBe(shifted)
    const bounds = { min: [-1, -1, -0.1], max: [1, 1, 0.1] } as const
    mesh.position = [0, 0, 9.85]
    lod.rebuild([{ mesh, bounds, levels: [{ below: 10000, geometry: triangle }] }])
    expect(lod.query(camera, 100, 100)[0]).toBe(mesh)
  })

  it('reselects simplified geometry from animated bounds and refreshes the dynamic streams after a culled frame', () => {
    const mesh = createPbrMesh(fan())
    const coarse = simplifyPbrGeometry(mesh.geometry, 1)
    mesh.morph = { weights: [0], targets: [{ positions: mesh.geometry.positions }] }
    const lod = createGeometryLod([{ mesh, levels: [{ below: 80, geometry: coarse }] }])
    const draw = lod.query(camera, 300, 300)[0]!
    expect(draw.geometry).toBe(coarse)
    expect(draw.morph).toBe(mesh.morph)
    mesh.morph.weights[0] = 1
    expect(lod.query(camera, 300, 300)[0]).toBe(mesh)
    expect(() => createGeometryLod([{ mesh, levels: [{ below: 100, geometry: triangle }] }])).toThrow(/morph/)
    mesh.morph = undefined
    mesh.geometry.dynamicVersion = 1
    lod.rebuild()
    expect(lod.query(camera, 300, 300)[0]!.geometry.dynamicVersion).toBe(1)
    const positions = mesh.geometry.positions
    for (let i = 0; i < positions.length; i += 3) {
      positions[i] += 10
    }
    mesh.geometry.dynamicVersion++
    expect(lod.query(camera, 300, 300)).toEqual([])
    positions.set(fan().positions)
    mesh.geometry.dynamicVersion++
    expect(lod.query(camera, 300, 300)[0]!.geometry.dynamicVersion).toBe(3)
  })

  it('uses animation bounds and switches skin only with compatible vertex data', () => {
    const mesh = createPbrMesh(fan())
    const matrices = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
    mesh.skin = { matrices, joints: new Float32Array(20), weights: new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]) }
    const bounds = { min: [-1, -1, 0], max: [1, 1, 0] } as const
    const middle = { below: 100, geometry: simplifyPbrGeometry(mesh.geometry, 1) }
    const coarse = { below: 40, geometry: triangle }
    const dynamic = createGeometryLod([{ mesh }])
    expect(dynamic.query(camera, 300, 300)).toEqual([mesh])
    matrices[12] = 20
    expect(dynamic.query(camera, 300, 300)).toEqual([])
    matrices[12] = 0
    expect(() => createGeometryLod([{ mesh, bounds, levels: [coarse] }])).toThrow(/skin/)
    const skin = { matrices, joints: new Float32Array(12), weights: mesh.skin.weights.slice(0, 12) }
    const lod = createGeometryLod([{ mesh, bounds, levels: [middle, { ...coarse, skin }] }])
    expect(lod.query(camera, 400, 400)[0]!.skin).toBe(mesh.skin)
    expect(lod.query(camera, 150, 150)[0]!.skin).toBe(skin)
    expect(lod.query(camera, 900, 900)[0]).toBe(mesh)
  })
})
