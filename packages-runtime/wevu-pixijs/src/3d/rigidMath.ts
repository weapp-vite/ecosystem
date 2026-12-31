import type { XYZ } from './rotationTypes'

type Vector = Readonly<XYZ>

export function dot(a: Vector, b: Vector) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

export function set(out: XYZ, x: number, y: number, z: number) {
  out[0] = x
  out[1] = y
  out[2] = z
}

export function add(out: XYZ, v: Vector, scale: number) {
  out[0] += v[0] * scale
  out[1] += v[1] * scale
  out[2] += v[2] * scale
}

export function difference(out: XYZ, a: Vector, b: Vector) {
  set(out, a[0] - b[0], a[1] - b[1], a[2] - b[2])
}

export function cross(out: XYZ, a: Vector, b: Vector) {
  set(out, a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])
}
