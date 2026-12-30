import type { Lighting3D, Mesh3D, Renderer3D } from '@wevu/pixijs/3d'
import { createLitMaterial3D, createMaterial3D, createShader3D, loadGltfMesh } from '@wevu/pixijs/3d'
import crystal from './crystal.json'

// 绕 Y 轴旋转轮廓线。建模时一次展开三角形，动画只改变 uniform 或网格变换。
function revolve(rows: number, profile: (t: number) => [number, number]) {
  const sides = 32
  const vertices = new Float32Array(rows * sides * 6 * 6)
  let offset = 0
  function vertex([radius, y]: [number, number], side: number) {
    const angle = side * Math.PI * 2 / sides
    vertices[offset++] = radius * Math.cos(angle)
    vertices[offset++] = y
    vertices[offset++] = -radius * Math.sin(angle)
    vertices[offset++] = 1
    vertices[offset++] = 1
    vertices[offset++] = 1
  }
  let a = profile(0)
  for (let row = 1; row <= rows; row++) {
    const b = profile(row / rows)
    for (let side = 0; side < sides; side++) {
      vertex(a, side)
      vertex(a, side + 1)
      vertex(b, side)
      vertex(b, side)
      vertex(a, side + 1)
      vertex(b, side + 1)
    }
    a = b
  }
  return vertices
}

function light(renderer: Renderer3D) {
  const position: [number, number, number] = [0, 0, 2]
  const lights: Lighting3D = {
    ambient: [0.12, 0.1, 0.19],
    points: [
      { position, color: [1.6, 0.87, 0.38], radius: 4 },
      { position: [-2, -1, 0.5], color: [0.28, 0.85, 1.5], radius: 3.8 },
    ],
  }
  const material = createLitMaterial3D(lights)
  const ring = revolve(18, t => [1.3 + 0.52 * Math.cos(t * 2 * Math.PI), 0.52 * Math.sin(t * 2 * Math.PI)])
  const mesh = renderer.createMesh(ring, { material })
  mesh.rotation[0] = 0.94
  mesh.rotation[2] = -0.45
  return { mesh, tick(t: number) {
    position[0] = 2 * Math.cos(t)
    position[1] = 2 * Math.sin(t)
    material.setLights(lights)
  } }
}

function shader(renderer: Renderer3D) {
  const material = createMaterial3D(createShader3D({
    vertex: `
      varying mediump vec3 point;
      vec3 transformPosition(vec3 p) {
        point = p;
        return p;
      }`,
    fragment: `
      uniform float uTime;
      varying mediump vec3 point;
      vec3 shadeColor(vec3 color) {
        float wave = sin(point.y * 11.0 + 3.0 * sin(point.x * 3.0 + uTime) - uTime * 3.0);
        vec3 ink = mix(vec3(0.27, 0.12, 0.72), vec3(0.19, 0.97, 0.83), wave * 0.5 + 0.5);
        return color * ink * (0.45 + 0.3 * point.z);
      }`,
  }), { uTime: 0 })
  const sphere = revolve(20, t => [1.75 * Math.sin(Math.PI * t), -1.75 * Math.cos(Math.PI * t)])
  const mesh = renderer.createMesh(sphere, { material })
  return { mesh, tick(t: number) {
    material.uniforms.uTime = t % (Math.PI * 2)
  } }
}

function model(renderer: Renderer3D) {
  const { vertices } = loadGltfMesh(crystal, { tint: [0.48, 0.55, 1] })
  const material = createLitMaterial3D({ ambient: [0.45, 0.35, 0.64], directional: { direction: [-1, -1, -1], color: [0.9, 0.9, 0.6] } })
  const mesh = renderer.createMesh(vertices, { material })
  mesh.scale.fill(1.45)
  mesh.rotation[0] = 0.3
  mesh.rotation[2] = 0.2
  return { mesh, tick(t: number) {
    mesh.rotation[1] = t
  } }
}

function bones(renderer: Renderer3D) {
  // 绑定姿势的根、中、末关节位于 y = -1.8、0、1.8。中关节为原点，末关节继承中关节旋转。
  const pose = new Float32Array(4)
  const material = createMaterial3D(createShader3D({
    vertex: `
      uniform vec4 uPose;
      varying mediump vec2 surface;
      vec3 transformPosition(vec3 p) {
        mat2 middle = mat2(uPose.x, uPose.y, -uPose.y, uPose.x);
        mat2 tip = mat2(uPose.z, uPose.w, -uPose.w, uPose.z);
        vec2 pivot = vec2(0.0, 1.8);
        vec2 midPosition = middle * p.xy;
        vec2 tipPosition = middle * (pivot + tip * (p.xy - pivot));
        float h = clamp(p.y / 1.8, -1.0, 1.0);
        surface = vec2(h, p.z / (0.38 - 0.17 * h));
        vec2 xy = mix(midPosition, p.xy, max(-h, 0.0)) + max(h, 0.0) * (tipPosition - midPosition);
        return vec3(xy, p.z);
      }`,
    fragment: `
      varying mediump vec2 surface;
      vec3 shadeColor(vec3 color) {
        vec3 ink = mix(vec3(0.48, 0.26, 1.0), vec3(0.18, 0.94, 0.88), 0.5 + 0.5 * surface.x);
        float band = 0.8 + 0.2 * smoothstep(0.0, 0.12, fract(surface.x * 6.0));
        return color * ink * band * (0.5 + 0.5 * surface.y);
      }`,
  }), { uPose: pose })
  const mesh = renderer.createMesh(revolve(28, t => [0.55 - 0.34 * t, 3.6 * t - 1.8]), { material })
  return { mesh, tick(t: number) {
    const angle = Math.sin(t * 2) * 0.8
    const bend = Math.cos(t * 2) * 0.95
    pose[0] = Math.cos(angle)
    pose[1] = Math.sin(angle)
    pose[2] = Math.cos(bend)
    pose[3] = Math.sin(bend)
  } }
}

export const scenes = [
  { name: '灯光', create: light, caption: '暖色点光绕环移动，冷色点光固定在左下方。' },
  { name: '着色器', create: shader, caption: '自定义 GLSL 着色器只更新时间参数，让色带沿球面流动。' },
  { name: '模型', create: model, caption: '加载分包内的水晶模型，展开顶点索引，旋转观察切面。' },
  { name: '骨骼', create: bones, caption: '三节骨骼驱动同一张蒙皮，顶点在相邻关节之间平滑过渡。' },
]

/** 四个固定案例按首次选择建模，网格与程序随页面渲染器一起释放。 */
export function createStudies(renderer: Renderer3D, initial = 0) {
  type Study = ReturnType<(typeof scenes)[number]['create']>
  const cache: Study[] = []
  const visible: Mesh3D[] = []
  let current: Study
  let time = 0

  function select(index: number) {
    current = cache[index] ??= scenes[index]!.create(renderer)
    time = 0
    current.tick(time)
    visible[0] = current.mesh
  }

  select(initial)
  return {
    select,
    tick(delta: number) {
      time += delta
      current.tick(time)
    },
    render: () => renderer.render(visible),
  }
}
