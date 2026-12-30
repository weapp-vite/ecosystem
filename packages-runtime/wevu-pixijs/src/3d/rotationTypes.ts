import type { Body, RigidBody3D, RigidBodyOptions3D } from './rigidWorld'

export type XYZ = [number, number, number]
type Vec = Readonly<XYZ>

export type RotatingBodyOptions3D = RigidBodyOptions3D & {
  /** 初始局部到世界的 XYZ 欧拉角，弧度，与 Mesh3D 同序。 */
  rotation?: Vec
  /** 世界坐标角速度，弧度每秒。 */
  angularVelocity?: Vec
}

export interface RotatingBody3D extends RigidBody3D {
  /** 局部到世界的三个单位基向量，批绘可直接读取而无需重新计算欧拉角。 */
  readonly axes: readonly [Vec, Vec, Vec]
  readonly sleeping: boolean
  readonly rotation: Vec
  readonly angularVelocity: Vec
  readonly angularMomentum: Vec
  /** 均质球或长方体在质心主轴系下的惯性张量对角元。固定体以零表示。 */
  readonly inertia: Vec
}

export interface Rotating extends Body, RotatingBody3D {
  position: XYZ
  velocity: XYZ
  rotation: XYZ
  sleeping: boolean
  idle: number
  parent: Rotating | undefined
  supported: boolean
  angularVelocity: XYZ
  angularMomentum: XYZ
  axes: [XYZ, XYZ, XYZ]
  extent: XYZ
  inertia: XYZ
  inverseInertia: XYZ
}

export interface Contact {
  normal: XYZ
  point: XYZ
  points: XYZ[]
  count: number
}
