import type { PbrVector, StudioEase } from '@wevu/pixijs/studio'
import type { SpatialKey, SpatialMaterial, SpatialPose, SpatialScene, SpatialShape } from '@wevu/pixijs/studio/3d'

export const kinds: SpatialShape[] = ['box', 'sphere', 'ring', 'cylinder']
export const kindNames = ['方块', '球体', '圆环', '圆柱']
export const swatches: PbrVector[] = [[0.018, 0.79, 0.63], [1, 0.12, 0.044], [1, 0.53, 0.1], [0.29, 0.18, 1], [0.91, 0.93, 1], [0.035, 0.08, 0.2]]
export const finishNames = ['碧玉', '朱红', '琥珀', '鸢尾', '珍珠', '藏青']

export function material(index: number, metallic = 0.35, roughness = 0.28): SpatialMaterial {
  return { baseColor: swatches[index]!, metallic, roughness }
}

function key(frame: number, pose: SpatialPose, ease: StudioEase = 'smooth'): SpatialKey {
  return { frame, pose, ease }
}

/** 悬浮陀螺：内核自转、铜环翻转，两颗卫星错峰升降；底座和镶边也是可编辑的物体。 */
export function gyroscope(): SpatialScene {
  const turn = Math.PI * 2
  return {
    version: 1,
    fps: 30,
    lastFrame: 120,
    camera: { yaw: 0, pitch: 0.22, distance: 5.4 },
    light: { azimuth: -0.83, intensity: 4.5, shadows: true },
    objects: [
      { id: 1, name: '靛蓝展台', shape: 'cylinder', material: material(5, 0.24, 0.58), keys: [key(0, [0, -1.34, 0, 0, 0, 0, 4.24, 0.29, 4.24])] },
      { id: 2, name: '黄铜镶边', shape: 'cylinder', material: material(2, 0.86), keys: [key(0, [0, -1.4, 0, 0, 0, 0, 4.27, 0.055, 4.27])] },
      {
        id: 3,
        name: '铜环',
        shape: 'ring',
        material: material(2, 0.84, 0.23),
        keys: [key(0, [0, 0.57, 0, 0.27, -0.51, 0.32, 3.5, 3.5, 2.4], 'linear'), key(120, [0, 0.57, 0, turn + 0.27, -0.51, 0.32, 3.5, 3.5, 2.4])],
      },
      {
        id: 4,
        name: '朱红卫星',
        shape: 'sphere',
        material: material(1, 0.27, 0.21),
        keys: [key(0, [-2.06, 0.48, 0.61, 0, 0, 0, 0.89, 0.89, 0.89]), key(60, [-1.91, -0.67, 0.9, 0, 0, 0, 1, 1, 1]), key(120, [-2.06, 0.48, 0.61, 0, 0, 0, 0.89, 0.89, 0.89])],
      },
      {
        id: 5,
        name: '鸢尾卫星',
        shape: 'sphere',
        material: material(3, 0.44),
        keys: [key(0, [1.95, -0.43, 0.51, 0, 0, 0, 1.1, 1.1, 1.1]), key(60, [2.08, 0.54, -0.6, 0, 0, 0, 0.78, 0.78, 0.78]), key(120, [1.95, -0.43, 0.51, 0, 0, 0, 1.1, 1.1, 1.1])],
      },
      { id: 6, name: '珍珠', shape: 'sphere', material: material(4, 0.65), keys: [key(0, [1.61, 1.36, -0.61, 0, 0, 0, 0.54, 0.54, 0.54])] },
      {
        id: 7,
        name: '碧玉内核',
        shape: 'box',
        material: material(0, 0.49, 0.28),
        keys: [
          key(0, [0, 0.57, 0, 0.44, -0.57, -0.34, 1.29, 1.29, 1.29], 'linear'),
          key(60, [0, 0.68, 0, -0.24, Math.PI - 0.57, 0.41, 1.11, 1.11, 1.11], 'linear'),
          key(120, [0, 0.57, 0, 0.44, turn - 0.57, -0.34, 1.29, 1.29, 1.29]),
        ],
      },
    ],
  }
}
