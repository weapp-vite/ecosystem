import type { CanvasRenderer3D, Mesh3D, WorldPlane3D } from '@wevu/pixijs/3d'
import type { createFlight } from './game'
import { createVectorKeyframeTrack } from '@wevu/pixijs'
import { createBoxGeometry, createGlossMaterial3D, createLitMaterial3D, createMaterial3D, createPlanarShadow3D, createShader3D, createSkeleton3D, loadGltfMesh } from '@wevu/pixijs/3d'
import crystal from '../spatial/crystal.json'
import { radius, shardScale, shardSize } from './game'

const plane: WorldPlane3D = { point: [0, 0, 0], normal: [0, 0, 1] }
const wings = createShader3D({
  vertex: `uniform mat4 uBones[3];
    vec3 transformPosition(vec3 p) {
      vec4 v = vec4(p, 1.0);
      vec4 wing = p.x < 0.0 ? uBones[1] * v : uBones[2] * v;
      return mix((uBones[0] * v).xyz, wing.xyz, min(1.0, abs(p.x) / 0.23));
    }`,
})

function wingTrack(amplitude: number, bank: number) {
  return createVectorKeyframeTrack([0, 1, 0, -1, 0].map((k, i) => ({
    at: i / 4,
    value: [0, 0, bank, 0, 0, -k * amplitude, 0, 0, k * amplitude],
  })))
}

function halo() {
  const vertices: number[] = []
  function point(i: number, r: number, light: number) {
    const a = i * Math.PI / 32
    vertices.push(Math.cos(a) * r, Math.sin(a) * r, 0, 0.22 * light, light, 0.92 * light)
  }
  for (let i = 0; i < 64; i++) {
    const outer = radius + (i % 16 < 2 ? 0.15 : 0.065)
    const light = i % 4 === 3 ? 0.57 : 1
    point(i, radius, light)
    point(i, outer, light)
    point(i + 1, outer, light)
    point(i, radius, light)
    point(i + 1, outer, light)
    point(i + 1, radius, light)
  }
  return new Float32Array(vertices)
}

export function createCourse(renderer: Pick<CanvasRenderer3D, 'resize' | 'createMesh' | 'unprojectToPlane' | 'render' | 'dispose'> & { markSolid?: (mesh: Mesh3D) => void, bindSkin?: (mesh: Mesh3D, sample: () => Float32Array) => void }, game: ReturnType<typeof createFlight>) {
  const direction = [1, -1, -1] as const
  const light = createLitMaterial3D({ ambient: [0.65, 0.54, 0.65], directional: { direction, color: [0.7, 0.8, 0.95] }, points: [{ position: [0, 0, 1], color: [1, 0.7, 0.5], radius: 6 }] })
  const gem = createGlossMaterial3D({ ambient: [0.56, 0.34, 0.4], directional: { direction, color: [0.95, 0.84, 0.76] } }, { power: 14, strength: 1.1, rim: [0.72, 0.14, 0.34] })
  const projectShadow = createPlanarShadow3D({ point: [0, 0, -0.11], normal: [0, 0, 1] }, direction)
  const skeleton = createSkeleton3D([
    { parent: -1, offset: [0, 0, 0] },
    { parent: 0, offset: [-0.1, 0, 0] },
    { parent: 0, offset: [0.1, 0, 0] },
  ])
  const cruise = wingTrack(0.24, 0)
  const left = wingTrack(0.54, 0.55)
  const right = wingTrack(0.54, -0.55)
  const rest = [0, 0, 0, 0, 0, 0, 0, 0, 0]
  const turn = rest.slice()
  const body = renderer.createMesh(new Float32Array([
    0,
    0.24,
    0,
    -0.12,
    -0.14,
    0,
    0,
    -0.07,
    0.12,
    0,
    0.24,
    0,
    0,
    -0.07,
    0.12,
    0.12,
    -0.14,
    0,
  ].flatMap((n, i) => i % 3 === 2 ? [n, 1, 0.8, 0.27] : [n])), { material: light })
  const feathers = new Float32Array([-1, 1].flatMap(s => [
    0,
    0.14,
    0,
    1,
    1,
    1,
    s * 0.38,
    -0.13,
    0,
    0.29,
    0.7,
    1,
    s * 0.08,
    -0.08,
    0,
    1,
    1,
    1,
    s * 0.08,
    -0.08,
    0,
    1,
    0.48,
    0.15,
    s * 0.23,
    -0.22,
    0,
    1,
    0.24,
    0.15,
    0,
    -0.12,
    0,
    1,
    0.9,
    0.2,
  ]))
  const material = createMaterial3D(wings, { uBones: skeleton.palette })
  const fins = renderer.createMesh(feathers, { material })
  // 双翼只在 XY 平面内变形，整个剪影可共用一次平行投影。
  const silhouette = feathers.slice()
  for (let i = 0; i < silhouette.length; i += 6) {
    silhouette[i + 3] = 0.012
    silhouette[i + 4] = 0.022
    silhouette[i + 5] = 0.065
  }
  const shadow = renderer.createMesh(silhouette, { material })
  if (renderer.bindSkin) {
    const joints: number[] = []
    const weights: number[] = []
    for (let i = 0; i < feathers.length; i += 6) {
      const x = feathers[i]!
      const weight = Math.min(1, Math.abs(x) / 0.23)
      joints.push(0, x < 0 ? 1 : 2)
      weights.push(1 - weight, weight)
    }
    renderer.bindSkin(fins, skeleton.skin(feathers, joints, weights))
    renderer.bindSkin(shadow, skeleton.skin(silhouette, joints, weights))
  }
  const stone = loadGltfMesh(crystal, { tint: [1, 0.19, 0.14] }).vertices
  const ring = halo()
  const pool = Array.from({ length: 4 }, () => {
    const rock = renderer.createMesh(stone, { material: gem })
    renderer.markSolid?.(rock)
    rock.scale.fill(0.39)
    return { rock, gate: renderer.createMesh(ring, { material: light }) }
  })
  const stars: number[] = []
  for (let i = 1; i <= 480; i++) {
    const x = Math.sin(i * 432.1) * 14
    const y = Math.cos(i * 761.3) * 19
    const r = 0.018 + (i % 6) * 0.011
    stars.push(x - r, y, -26, 0.26, 0.42, 0.85, x + r, y, -26, 0.6, 0.88, 1, x, y + r * 2, -26, 0.9, 1, 1)
  }
  const sky = renderer.createMesh(new Float32Array(stars))
  const cube = createBoxGeometry(shardSize)
  for (let i = 0; i < cube.length; i += 6) {
    cube[i + 3] = 1
    cube[i + 4] = 0.33
    cube[i + 5] = 0.16
  }
  const fragments = game.shards.map(() => {
    const mesh = renderer.createMesh(cube, { material: gem })
    mesh.scale[1] = shardScale[1]
    mesh.scale[2] = shardScale[2]
    renderer.markSolid?.(mesh)
    return mesh
  })
  const meshes = [sky, ...pool.slice().reverse().flatMap(p => [p.rock, p.gate]), ...fragments, shadow, body, fins]
  const out: [number, number, number] = [0, 0, 0]
  return {
    resize: renderer.resize,
    dispose: renderer.dispose,
    locate(x: number, y: number) {
      return renderer.unprojectToPlane(x, y, plane, undefined, out)
    },
    render() {
      const d = game.distance
      const progress = d * 0.45 % 1
      const bank = Math.min(1, Math.abs(game.x) / 1.52)
      const track = game.x < 0 ? left : right
      skeleton.pose(cruise(progress, rest), track(progress, turn), bank)
      body.rotation[2] = turn[2]! * bank
      body.position[0] = fins.position[0] = game.x
      body.position[1] = fins.position[1] = game.y
      shadow.visible = !!projectShadow(fins.position, shadow.position)
      sky.rotation[2] = d * 0.003
      for (let i = 0; i < pool.length; i++) {
        const { gate, rock } = pool[i]!
        const target = game.gates[game.passed + i]
        rock.visible = gate.visible = !!target
        if (!target) {
          continue
        }
        rock.visible = i !== 0 || !game.struck
        gate.position[0] = target.x
        rock.position[0] = target.rock
        gate.position[1] = rock.position[1] = target.y
        gate.position[2] = rock.position[2] = target.z + d
        gate.rotation[2] = d * 0.3
        rock.rotation[1] = d
        rock.rotation[2] = d * 0.4
        gate.alpha = rock.alpha = i ? 0.35 : 1
      }
      for (let i = 0; i < fragments.length; i++) {
        const mesh = fragments[i]!
        mesh.visible = game.debrisTime > 0
        if (mesh.visible) {
          const shard = game.shards[i]!.body
          for (let k = 0; k < 3; k++) {
            mesh.position[k] = shard.position[k]!
            mesh.rotation[k] = shard.rotation[k]!
          }
          mesh.alpha = Math.min(1, game.debrisTime * 5)
        }
      }
      renderer.render(meshes)
    },
  }
}
