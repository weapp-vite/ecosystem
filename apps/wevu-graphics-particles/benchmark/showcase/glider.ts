import type { Image2D } from '@wevu/pixijs/2d'
import type { RegionRig2D } from '@wevu/pixijs/studio/graphics'
import type { Showcase } from './contract'
import { createRenderer2D } from '@wevu/pixijs/2d'
import { dragonBonesBlendSpace2D, dragonBonesSurface2D } from '@wevu/pixijs/studio/dragon'
import { createDragonBones2D, createSpine2D } from '@wevu/pixijs/studio/graphics'
import { createDragonBonesAtlas2D, createRigRenderer2D, createSpineAtlas2D } from '@wevu/pixijs/studio/rig'
import { dragonBonesBlend2D } from '@wevu/pixijs/studio/runtime-rig'
import { gliderAtlas } from './gliderAtlas'

const frames = {
  sea: [0, 0, 384, 288],
  wing: [0, 296, 288, 144],
  rod: [300, 311, 56, 6],
  glow: [301, 334, 29, 29],
} as const
const bones = [
  { name: 'body' },
  { name: 'left', parent: 'body', x: -36 },
  { name: 'right', parent: 'body', x: 36 },
  { name: 'line', parent: 'body', y: 44, length: 40 },
  { name: 'tip', parent: 'line', x: 40, length: 40 },
  { name: 'lamp', parent: 'body', x: -47, y: 105 },
]
const slots = [
  { name: 'water', bone: 'body', attachment: 'sea', x: 0, y: 16 },
  { name: 'upper', bone: 'line', attachment: 'rod', x: 20, y: 0 },
  { name: 'lower', bone: 'tip', attachment: 'rod', x: 20, y: 0 },
  { name: 'bead', bone: 'tip', attachment: 'glow', x: 40, y: 0 },
  { name: 'fins', bone: 'body', attachment: 'wing', x: 0, y: 0 },
]

// 导出相同的九列控制网格。Spine 为每次影响存局部坐标，DragonBones 独立提供逆绑定前的姿态。
function geometry(spine: boolean) {
  const vertices: number[] = []
  const uvs: number[] = []
  const weights: number[] = []
  const triangles: number[] = []
  const pulse: number[] = []
  for (let y = 0; y <= 4; y++) {
    for (let x = 0; x <= 8; x++) {
      const u = x / 8
      const v = y / 4
      const px = u * 288 - 144
      const py = v * 144 - 72
      const wing = px < 0 ? 1 : 2
      const w = Math.min(1, Math.abs(px) / 108)
      const lift = Math.cos(px / 48) * (y === 1 ? 8 : -7)
      uvs.push(u, v)
      if (spine) {
        vertices.push(2, 0, px, -py, 1 - w, wing, px - bones[wing]!.x!, -py, w)
        if (y === 1 || y === 2) {
          pulse.push(0, -lift, 0, -lift)
        }
      }
      else {
        vertices.push(px, py)
        weights.push(2, 0, 1 - w, wing, w)
        if (y === 1 || y === 2) {
          pulse.push(0, lift)
        }
      }
      if (x < 8 && y < 4) {
        const i = y * 9 + x
        triangles.push(i, i + 1, i + 10, i, i + 10, i + 9)
      }
    }
  }
  return { vertices, uvs, weights, triangles, pulse }
}

// 只变形鳍面，水面与灯尾共用原来的刚性附件。四个角分别描述两种侧倾和两种展幅。
function wave(x: number, y: number, amount: number) {
  const vertices: number[] = []
  for (let row = -1; row <= 1; row++) {
    for (let col = -2; col <= 2; col++) {
      const side = col * 0.5
      const rim = side * side
      vertices.push(x * 18 * (1 - rim) - y * side * 14, amount * (rim * y * 47 + side * x * 52) + row * y * 15)
    }
  }
  return vertices
}

function glider(image: Image2D, action: number, axes: [number, number]) {
  if (action === 1 || action === 4 || action === 5) {
    const resolve = createDragonBonesAtlas2D({
      imagePath: 'glider.png',
      SubTexture: Object.entries(frames).map(([name, [x, y, width, height]]) => ({ name, x, y, width, height })),
    }, () => image)
    const { pulse, ...mesh } = geometry(false)
    const armature = {
      name: 'sea',
      bone: bones.map(({ x, y, ...joint }) => ({ ...joint, transform: { x, y } })),
      slot: slots.map(slot => ({ name: slot.name, parent: slot.bone })),
      ik: [{ name: 'lineIK', chain: 1, bone: 'tip', target: 'lamp' }],
      skin: [{ slot: slots.map(({ name, attachment, x, y }) => ({
        name,
        display: [name === 'fins'
          ? { ...mesh, name: 'wing', type: 'mesh', slotPose: [1, 0, 0, 1, 0, 0], bonePose: [0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, -36, 0, 2, 1, 0, 0, 1, 36, 0] }
          : { name: attachment, transform: { x, y, scX: attachment === 'rod' ? 40 / 56 : 1 } }],
      })) }],
      animation: [{
        name: 'sail',
        duration: 48,
        playTimes: 0,
        bone: [
          ...['left', 'right'].map((name, i) => ({ name, rotateFrame: [-24, 14].map(rotate => ({ rotate: i ? -rotate : rotate, duration: 24, tweenEasing: 0 })) })),
          { name: 'lamp', translateFrame: [0, 90].map(x => ({ duration: 24, x, tweenEasing: 0 })) },
        ],
        ffd: [{ slot: 'fins', name: 'wing', frame: [{ duration: 24, tweenEasing: 0 }, { duration: 24, offset: 18, vertices: pulse, tweenEasing: 0 }] }],
        frame: [{ duration: 24, event: '起翼' }, { duration: 24, event: '收翼' }],
      }],
    }
    if (action === 5) {
      const vertices: number[] = []
      for (let y = -200; y <= 200; y += 200) {
        for (let x = -200; x <= 200; x += 100) {
          vertices.push(x, y)
        }
      }
      const fin = { name: 'membrane', parent: 'body', type: 'surface', segmentX: 4, segmentY: 2, vertices }
      const corners = [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const
      const timeline = corners.map(([x, y], i) => ({
        type: 40,
        name: `glide${i}`,
        x,
        y,
        frame: [{ duration: 48, value: 0, tweenEasing: 0 }, { duration: 0, value: 1 }],
      }))
      const animation = corners.map(([x, y], i) => ({
        name: `glide${i}`,
        duration: 48,
        timeline: [
          { type: 50, name: fin.name, frame: [0.75, 1, 0.75].map((amount, n) => ({ duration: n === 2 ? 0 : 24, vertices: wave(x, y, amount), tweenEasing: 0 })) },
          { type: 11, name: 'lamp', frame: [{ x: 47 + x * 42, y: y * 18 - 6 }] },
        ],
      }))
      const membrane = {
        name: 'fins',
        display: [{ name: 'wing', type: 'mesh', vertices: mesh.vertices, triangles: mesh.triangles, uvs: mesh.uvs }],
      }
      const data = {
        ...armature,
        bone: [...armature.bone, fin],
        slot: armature.slot.map(s => s.name === 'fins' ? { ...s, parent: fin.name } : s),
        skin: [{ slot: armature.skin[0]!.slot.map(s => s.name === 'fins' ? membrane : s) }],
        animation: [{ name: 'surface', duration: 48, playTimes: 0, blendType: '2d', timeline }, ...animation],
      }
      return createDragonBones2D({ frameRate: 24, armature: [data] }, resolve, {
        surface: dragonBonesSurface2D,
        blend: dragonBonesBlendSpace2D,
        parameters: () => axes,
      })
    }
    if (action === 1) {
      return createDragonBones2D({ frameRate: 24, armature: [armature] }, resolve)
    }
    const mix = {
      name: 'tide',
      duration: 48,
      playTimes: 0,
      frame: [{ duration: 24, event: '展翼' }, { duration: 24, event: '转向' }],
      timeline: [
        { type: 40, name: 'sail', frame: [{ duration: 48, value: 0, tweenEasing: 0 }, { duration: 0, value: 1 }] },
        { type: 41, name: 'sail', frame: [{ duration: 24, value: 1, tweenEasing: 0 }, { duration: 24, value: 0.3, tweenEasing: 0 }] },
        { type: 40, name: 'turn', frame: [{ duration: 48, value: 0, tweenEasing: 0 }, { duration: 0, value: 1 }] },
        { type: 41, name: 'turn', frame: [{ duration: 24, value: 0, tweenEasing: 0 }, { duration: 24, value: 0.7, tweenEasing: 0 }] },
      ],
    }
    const turn = {
      name: 'turn',
      duration: 48,
      bone: [
        { name: 'lamp', offset: 0.25, scale: 0.5, translateFrame: [15, 48].map(x => ({ duration: 24, x, y: -21, tweenEasing: 0 })) },
        { name: 'left', rotateFrame: [{ duration: 48, rotate: -32 }] },
        { name: 'right', rotateFrame: [{ duration: 48, rotate: -18 }] },
      ],
    }
    return createDragonBones2D({ frameRate: 24, armature: [{ ...armature, animation: [mix, ...armature.animation, turn] }] }, resolve, { animation: 'tide', blend: dragonBonesBlend2D })
  }
  const regions = Object.entries(frames).map(([name, rect]) => `${name}\nbounds: ${rect.join(',')}`)
  const resolve = createSpineAtlas2D(`glider.png\nsize: 384,480\n${regions.join('\n')}`, () => image)
  const { vertices, uvs, triangles, pulse } = geometry(true)
  const attachments: Record<string, object> = {}
  for (const { name, attachment, x, y } of slots) {
    attachments[name] = { [attachment]: { x, y: -y, width: attachment === 'rod' ? 40 : undefined } }
  }
  attachments.fins = { wing: { type: 'mesh', vertices, uvs, triangles }, frost: { type: 'linkedmesh', path: 'wing', parent: 'wing' } }
  const setup = slots.map(({ name, bone, attachment }) => ({ name, bone, attachment }))
  if (action === 3) {
    setup.splice(4, 0, { name: 'window', bone: 'body', attachment: 'mask' })
    attachments.window = { mask: { type: 'clipping', end: 'fins', vertexCount: 8, vertices: [-105, 0, -66, 56, 0, 40, 74, 60, 114, 0, 65, -42, 0, -72, -77, -54] } }
  }
  const tinted = action === 2
  if (tinted) {
    setup[4]!.attachment = 'frost'
  }
  return createSpine2D({
    skeleton: { spine: '4.2' },
    bones: bones.map(joint => ({ ...joint, y: -(joint.y ?? 0) })),
    ik: [{ name: 'lineIK', bones: ['line', 'tip'], target: 'lamp' }],
    slots: setup,
    skins: [{ name: 'default', attachments }],
    animations: {
      sail: {
        bones: {
          left: { rotate: [{ value: -18 }, { time: 1, value: 24 }, { time: 2, value: -18 }] },
          right: { rotate: [{ value: 18 }, { time: 1, value: -24 }, { time: 2, value: 18 }] },
          lamp: { translate: [{ x: 0 }, { time: 1, x: 90 }, { time: 2, x: 0 }] },
        },
        slots: tinted ? { fins: { rgba2: [{ light: 'f7daffff', dark: '310c45' }, { time: 1, light: 'ffe392ff', dark: 'be414a' }, { time: 2, light: 'f7daffff', dark: '310c45' }] } } : {},
        attachments: { default: { fins: { wing: { deform: [{}, { time: 1, offset: 36, vertices: pulse }, { time: 2 }] } } } },
        events: [{ name: '起翼' }, { time: 1, name: '收翼' }],
      },
    },
  }, resolve)
}

export function gliderScene(gpu: boolean): Showcase {
  return {
    title: `星海翼鳐 · ${gpu ? '批绘' : '三角裁切'}`,
    kind: gpu ? 'webgl' : '2d',
    actions: gpu ? ['Spine', '龙骨', '双色', '裁剪', '混合', '曲面'] : ['Spine', '龙骨', '裁剪', '混合', '曲面'],
    async create(canvas) {
      const image = canvas.createImage()
      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve()
        image.onerror = () => reject(new Error('翼鳐图集解码失败'))
        image.src = gliderAtlas
      })
      const flat = !gpu && createRenderer2D(canvas)
      const batch = gpu && createRigRenderer2D(canvas.getContext('webgl') as unknown as WebGLRenderingContext)
      const loaded = new Map<number, RegionRig2D>()
      const visible: RegionRig2D[] = []
      const axes: [number, number] = [0, 0]
      const dragAction = gpu ? 5 : 4
      let manual = false
      return {
        dragAction,
        reset() {
          manual = false
        },
        pick(x, y) {
          manual = true
          axes[0] = x / 192 - 1
          axes[1] = y / 144 - 1
        },
        render(time, index) {
          const action = !gpu && index >= 2 ? index + 1 : index
          if (index === dragAction && !manual) {
            axes[0] = Math.sin(time * 1.4) * 0.85
            axes[1] = Math.cos(time * 2.45) * 0.9
          }
          let rig = loaded.get(action)
          if (!rig) {
            rig = glider(image, action, axes)
            loaded.set(action, rig)
            rig.root.x = 192
            rig.root.y = 128
            if (flat) {
              flat.stage.addChild(rig.root)
            }
          }
          if (visible[0] !== rig) {
            if (visible[0]) {
              visible[0].root.visible = false
            }
            rig.root.visible = true
            visible[0] = rig
          }
          const progress = rig.sample(time)
          const calls = batch ? batch.render(visible, canvas.width, canvas.height) : 0
          if (flat) {
            flat.render()
          }
          if (index === dragAction) {
            return `曲面 · X ${axes[0].toFixed(2)}  Y ${axes[1].toFixed(2)} · 拖动控制倾斜和展幅`
          }
          const fin = rig.slots.find(s => s.name === 'fins')!.mesh!
          const event = rig.events[progress >= 0.5 ? 1 : 0]
          return `${event?.name} · ${fin.positions.length / 2} 顶点 · ${fin.triangles.length / 3} 三角 · IK ${rig.bone('lamp').x.toFixed(1)}${calls ? ` · ${calls} 批` : ''}`
        },
        dispose() {
          if (batch) {
            batch.dispose()
          }
          if (flat) {
            for (const rig of loaded.values()) {
              flat.stage.removeChild(rig.root)
            }
          }
          loaded.clear()
        },
      }
    },
  }
}
