import type { CanvasTarget, ImageScaleMode } from '../canvas'
import type { Image2D } from './index'
import type { InstanceLayout } from './quadBuffer'
import type { SpriteBatch2D, SpriteBatchOptions, SpriteRegion } from './spriteBatch'
import { createAcceleratedBuffer, createInstanceStreams } from './quadBuffer'
import { createBatch } from './spriteBatch'

const turn = 2 * Math.PI

const shader = `
attribute vec2 aCorner;
attribute vec4 aPose;
attribute vec4 aRect;
attribute vec4 aFrame;
void main() {
  vec2 local = aRect.xy + aCorner * aRect.zw;
  float c = cos(aPose.z), s = sin(aPose.z);
  vec2 position = aPose.xy + mat2(c, s, -s, c) * local;
  gl_Position = vec4(position * uScale + vec2(-1., 1.), 0., 1.);
  vec2 corner = aPose.w < 0. ? vec2(1. - aCorner.y, aCorner.x) : aCorner;
  vUVAlpha = vec3(mix(aFrame.xy, aFrame.zw, corner), abs(aPose.w));
}`

function instanceLayout(gl: WebGLRenderingContext, ext: ANGLE_instanced_arrays, capacity: number): InstanceLayout {
  const poses = new Float32Array(capacity * 8)
  const uvs = new Float32Array(capacity * 4)
  const slots: SpriteRegion[] = []
  let first = capacity
  let end = 0
  let prefix = poses
  let vertex: WebGLBuffer
  let frames: WebGLBuffer
  const { setup, attribute, dispose } = createInstanceStreams(gl, ext)
  return {
    shader,
    slots,
    attributes: ['aCorner', 'aPose', 'aRect', 'aFrame'],
    setup(vertices, corners) {
      vertex = vertices
      frames = setup(corners)
      gl.bindBuffer(gl.ARRAY_BUFFER, vertex)
      gl.bufferData(gl.ARRAY_BUFFER, poses.byteLength, gl.DYNAMIC_DRAW)
      attribute(1, 4, 32, 0)
      attribute(2, 4, 32, 16)
      gl.bindBuffer(gl.ARRAY_BUFFER, frames)
      gl.bufferData(gl.ARRAY_BUFFER, uvs.byteLength, gl.DYNAMIC_DRAW)
      attribute(3, 4, 0, 0)
      gl.bindBuffer(gl.ARRAY_BUFFER, vertex)
      // 新建缓冲全零，退化四边形不产生像素。探测声明了接口但不能实际绘制的宿主。
      ext.drawArraysInstancedANGLE(gl.TRIANGLE_STRIP, 0, 4, 1)
    },
    write(index, sprite, rect) {
      const width = (sprite.width ?? rect.width) * sprite.scaleX
      const height = (sprite.height ?? rect.height) * sprite.scaleY
      const alpha = Math.min(1, sprite.alpha)
      const base = index * 8
      poses[base] = sprite.x
      poses[base + 1] = sprite.y
      // 连续旋转和大批量相位偏移可达数万弧度，先约化再转为单精度。
      const angle = sprite.rotation
      poses[base + 2] = Math.abs(angle) < 1e7
        ? angle - Math.round(angle / turn) * turn
        : Math.atan2(Math.sin(angle), Math.cos(angle))
      // 只提交 alpha > 0 的精灵，符号位用于标记打包旋转，不占额外属性。
      poses[base + 3] = rect.rotated ? -alpha : alpha
      poses[base + 4] = (rect.left - (sprite.anchorX ?? rect.anchorX)) * width
      poses[base + 5] = (rect.top - (sprite.anchorY ?? rect.anchorY)) * height
      poses[base + 6] = rect.spanX * width
      poses[base + 7] = rect.spanY * height
      // 比较可见槽而非池下标，隐藏、归还和换帧都会自动刷新对应区间。
      if (slots[index] !== rect) {
        slots[index] = rect
        const uv = index * 4
        uvs[uv] = rect.u0
        uvs[uv + 1] = rect.v0
        uvs[uv + 2] = rect.u1
        uvs[uv + 3] = rect.v1
        first = Math.min(first, index)
        end = Math.max(end, index + 1)
      }
    },
    draw(count) {
      if (end) {
        gl.bindBuffer(gl.ARRAY_BUFFER, frames)
        gl.bufferSubData(gl.ARRAY_BUFFER, first * 16, first === 0 && end === capacity ? uvs : uvs.subarray(first * 4, end * 4))
        gl.bindBuffer(gl.ARRAY_BUFFER, vertex)
        first = capacity
        end = 0
      }
      if (prefix.length !== count * 8) {
        prefix = count === capacity ? poses : poses.subarray(0, count * 8)
      }
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, prefix)
      ext.drawArraysInstancedANGLE(gl.TRIANGLE_STRIP, 0, 4, count)
    },
    dispose,
  }
}

function createBuffer(gl: WebGLRenderingContext, image: Image2D, capacity: number, mode: ImageScaleMode) {
  return createAcceleratedBuffer(gl, image, capacity, mode, instanceLayout)
}

/** 优先用 WebGL 1 实例化绘制；无可用扩展时自动改用索引批绘。 */
export function createInstancedSpriteBatch2D(canvas: CanvasTarget, image: Image2D, options: SpriteBatchOptions = {}): SpriteBatch2D {
  return createBatch(canvas, image, options, createBuffer)
}
