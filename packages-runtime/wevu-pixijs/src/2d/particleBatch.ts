import type { CanvasTarget } from '../canvas'
import type { Image2D } from './index'
import type { QuadBuffer, QuadLayout } from './quadBuffer'
import type { SpriteBatch2D, SpriteBatchOptions } from './spriteBatch'
import type { SpriteFrame2D } from './spriteFrame'
import { createAcceleratedBuffer, createInstanceStreams } from './quadBuffer'
import { batchCapacity, createBatchSurface } from './spriteBatch'

export interface ParticleFrameOptions {
  width?: number
  height?: number
  anchorX?: number
  anchorY?: number
}

/** 固定槽位的单图页粒子。直接修改数组后调用 commit，静态帧和轨道由设置方法标记。 */
export interface ParticleBatch2D extends Pick<SpriteBatch2D, 'capacity' | 'backend' | 'resize' | 'updateTexture' | 'render' | 'dispose'> {
  /** 活跃槽位为 [0, count)，初始为 0。缩减不改变槽位内容。 */
  count: number
  /** 轨道的绝对时间，单位为秒。 */
  time: number
  readonly x: Float32Array
  readonly y: Float32Array
  readonly rotation: Float32Array
  readonly alpha: Float32Array
  /** 标记动态数据的连续区间，不立即上传；缺省标记全部活跃槽。 */
  commit: (start?: number, count?: number) => void
  /** 仅标记全部活跃槽的 x、y；同帧有完整更新时保留全部分量。 */
  commitPositions: () => void
  /** 设置显示尺寸与锚点，省略帧时使用整图。 */
  setFrame: (index: number, frame?: SpriteFrame2D, options?: ParticleFrameOptions) => void
  /** 以 x、y 为中心，rotation 为起始相位，角速度单位为弧度每秒。 */
  setOrbit: (index: number, radius: number, angularVelocity: number) => void
}

const shader = `
attribute vec2 aCorner;
attribute float aX, aY, aAngle, aAlpha;
attribute vec4 aRect, aFrame;
attribute vec2 aOrbit;
uniform float uTime;
void main() {
  float angle = aAngle + aOrbit.y * uTime;
  float c = cos(angle), s = sin(angle);
  vec2 local = aRect.xy + aCorner * aRect.zw + vec2(aOrbit.x, 0.);
  vec2 position = vec2(aX, aY) + mat2(c, s, -s, c) * local;
  gl_Position = vec4(position * uScale + vec2(-1., 1.), 0., 1.);
  vec2 corner = aFrame.z < 0. ? vec2(1. - aCorner.y, aCorner.x) : aCorner;
  vUVAlpha = vec3(mix(aFrame.xy, abs(aFrame.zw), corner), clamp(aAlpha, 0., 1.));
}`

// 每次渲染合并首尾改动，中间少量不变数据也一起上传，避免逐粒子跨桥。
function changes(capacity: number) {
  return {
    first: capacity,
    end: 0,
    mark(start: number, end: number) {
      this.first = Math.min(this.first, start)
      this.end = Math.max(this.end, end)
    },
    reset() {
      this.first = capacity
      this.end = 0
    },
  }
}

/** 直接写入分量数组；有实例化扩展时仅上传改动，无扩展时用 CPU 展开相同的四角。 */
export function createParticleBatch2D(canvas: CanvasTarget, image: Image2D, options: SpriteBatchOptions = {}): ParticleBatch2D {
  const capacity = batchCapacity(options)
  let data = new Float32Array(capacity * 4)
  // 每槽：局部矩形、UV 边界、半径、角速度。右侧 UV 恒为正，其符号标记旋转打包。
  let shapes = new Float32Array(capacity * 10)
  const dynamic = changes(capacity)
  let positionsOnly = false
  const fixed = changes(capacity)
  let count = 0
  let time = 0

  function layout(gl: WebGLRenderingContext, ext: ANGLE_instanced_arrays): QuadLayout {
    const streams = createInstanceStreams(gl, ext)
    let vertices: WebGLBuffer
    let frames: WebGLBuffer
    let clock: WebGLUniformLocation | null
    let lastTime: number | undefined
    let rangeStart = -1
    let rangeEnd = -1
    const ranges: Float32Array[] = []
    const positions = data.subarray(0, capacity * 2)
    return {
      shader,
      attributes: ['aCorner', 'aX', 'aY', 'aAngle', 'aAlpha', 'aRect', 'aFrame', 'aOrbit'],
      setup(buffer, corners, program) {
        clock = gl.getUniformLocation(program, 'uTime')
        if (clock === null) {
          throw new Error('Missing particle time uniform')
        }
        vertices = buffer
        frames = streams.setup(corners)
        gl.bindBuffer(gl.ARRAY_BUFFER, vertices)
        gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW)
        for (let i = 0; i < 4; i++) {
          streams.attribute(i + 1, 1, 0, i * capacity * 4)
        }
        gl.bindBuffer(gl.ARRAY_BUFFER, frames)
        gl.bufferData(gl.ARRAY_BUFFER, shapes.byteLength, gl.DYNAMIC_DRAW)
        streams.attribute(5, 4, 40, 0)
        streams.attribute(6, 4, 40, 16)
        streams.attribute(7, 2, 40, 32)
        gl.bindBuffer(gl.ARRAY_BUFFER, vertices)
        ext.drawArraysInstancedANGLE(gl.TRIANGLE_STRIP, 0, 4, 1)
        // 上下文恢复可能更换后端，旧 GPU 上已提交的区域必须重新上传。
        positionsOnly = false
        dynamic.mark(0, count)
        fixed.mark(0, count)
      },
      draw(n) {
        if (fixed.end && fixed.first < n) {
          gl.bindBuffer(gl.ARRAY_BUFFER, frames)
          const first = fixed.first
          const end = Math.min(n, fixed.end)
          gl.bufferSubData(gl.ARRAY_BUFFER, first * 40, first === 0 && end === capacity ? shapes : shapes.subarray(first * 10, end * 10))
          gl.bindBuffer(gl.ARRAY_BUFFER, vertices)
          fixed.reset()
        }
        if (dynamic.end && dynamic.first < n) {
          const first = dynamic.first
          const end = Math.min(n, dynamic.end)
          if (first === 0 && end === capacity) {
            gl.bufferSubData(gl.ARRAY_BUFFER, 0, positionsOnly ? positions : data)
          }
          else {
            // WebGL 1 没有带源偏移的重载，稳定区间复用四个视图。
            if (rangeStart !== first || rangeEnd !== end) {
              rangeStart = first
              rangeEnd = end
              for (let i = 0; i < 4; i++) {
                ranges[i] = data.subarray(i * capacity + first, i * capacity + end)
              }
            }
            const components = positionsOnly ? 2 : 4
            for (let i = 0; i < components; i++) {
              const range = ranges[i]!
              gl.bufferSubData(gl.ARRAY_BUFFER, range.byteOffset, range)
            }
          }
          dynamic.reset()
        }
        if (lastTime !== time) {
          gl.uniform1f(clock, time)
          lastTime = time
        }
        ext.drawArraysInstancedANGLE(gl.TRIANGLE_STRIP, 0, 4, n)
      },
      dispose: streams.dispose,
    }
  }

  const surface = createBatchSurface(canvas, image, capacity, options, (gl, source, limit, mode) => createAcceleratedBuffer(gl, source, limit, mode, layout))

  function checkSlot(index: number) {
    surface.check()
    if (!Number.isInteger(index) || index < 0 || index >= capacity) {
      throw new RangeError('Invalid particle slot')
    }
  }

  function setFrame(index: number, frame?: SpriteFrame2D, size?: ParticleFrameOptions) {
    checkSlot(index)
    const rect = surface.resolve(frame)
    const w = size?.width ?? rect.width
    const h = size?.height ?? rect.height
    const ax = size?.anchorX ?? rect.anchorX
    const ay = size?.anchorY ?? rect.anchorY
    if (!(w > 0 && h > 0 && Number.isFinite(w) && Number.isFinite(h) && Number.isFinite(ax) && Number.isFinite(ay))) {
      throw new RangeError('Invalid particle size or anchor')
    }
    const k = index * 10
    shapes[k] = (rect.left - ax) * w
    shapes[k + 1] = (rect.top - ay) * h
    shapes[k + 2] = rect.spanX * w
    shapes[k + 3] = rect.spanY * h
    shapes[k + 4] = rect.u0
    shapes[k + 5] = rect.v0
    shapes[k + 6] = rect.rotated ? -rect.u1 : rect.u1
    shapes[k + 7] = rect.v1
    fixed.mark(index, index + 1)
  }

  function pack(buffer: QuadBuffer<QuadLayout>) {
    if (buffer.layout) {
      return count
    }
    const out = buffer.vertices!
    let offset = 0
    for (let i = 0; i < count; i++) {
      const opacity = Math.min(1, data[3 * capacity + i]!)
      if (!(opacity > 0)) {
        continue
      }
      const k = i * 10
      const angle = data[2 * capacity + i]! + shapes[k + 9]! * time
      const c = Math.cos(angle)
      const s = Math.sin(angle)
      const rotated = shapes[k + 6]! < 0
      for (let j = 0; j < 4; j++) {
        const right = j === 1 || j === 2
        const bottom = j >= 2
        const dx = shapes[k]! + shapes[k + 8]! + (right ? shapes[k + 2]! : 0)
        const dy = shapes[k + 1]! + (bottom ? shapes[k + 3]! : 0)
        out[offset++] = data[i]! + c * dx - s * dy
        out[offset++] = data[capacity + i]! + s * dx + c * dy
        out[offset++] = (rotated ? !bottom : right) ? Math.abs(shapes[k + 6]!) : shapes[k + 4]!
        out[offset++] = (rotated ? right : bottom) ? shapes[k + 7]! : shapes[k + 5]!
        out[offset++] = opacity
      }
    }
    return offset / 20
  }

  const batch = {
    capacity,
    x: data.subarray(0, capacity),
    y: data.subarray(capacity, 2 * capacity),
    rotation: data.subarray(2 * capacity, 3 * capacity),
    alpha: data.subarray(3 * capacity).fill(1),
    get backend() { return surface.backend },
    get count() { return count },
    set count(value) {
      surface.check()
      if (!Number.isInteger(value) || value < 0 || value > capacity) {
        throw new RangeError('Invalid particle count')
      }
      if (value > count) {
        for (let i = count; i < value; i++) {
          if (!shapes[i * 10 + 6]) {
            setFrame(i)
          }
        }
        positionsOnly = false
        dynamic.mark(count, value)
        fixed.mark(count, value)
      }
      count = value
    },
    get time() { return time },
    set time(value) {
      surface.check()
      if (!Number.isFinite(value)) {
        throw new RangeError('Invalid particle time')
      }
      time = value
    },
    commit(start = 0, length = count - start) {
      surface.check()
      if (!Number.isInteger(start) || !Number.isInteger(length) || start < 0 || length < 0 || start + length > count) {
        throw new RangeError('Particle update outside active range')
      }
      if (length) {
        positionsOnly = false
        dynamic.mark(start, start + length)
      }
    },
    commitPositions() {
      surface.check()
      if (count) {
        // 不覆盖同帧的 commit、扩容或上下文恢复所要求的完整上传。
        if (!dynamic.end) {
          positionsOnly = true
        }
        dynamic.mark(0, count)
      }
    },
    setFrame,
    setOrbit(index, radius, angularVelocity) {
      checkSlot(index)
      if (!(Number.isFinite(radius) && radius >= 0 && Number.isFinite(angularVelocity))) {
        throw new RangeError('Invalid particle orbit')
      }
      shapes[index * 10 + 8] = radius
      shapes[index * 10 + 9] = angularVelocity
      fixed.mark(index, index + 1)
    },
    resize: surface.resize,
    updateTexture: surface.updateTexture,
    render: () => surface.render(pack),
    dispose() {
      if (!data.length) {
        return
      }
      // subarray(0, 0) 仍引用整个底层缓冲，改用独立的空视图。
      count = 0
      data = new Float32Array(0)
      shapes = data
      batch.x = batch.y = batch.rotation = batch.alpha = data
      surface.dispose()
    },
  } satisfies ParticleBatch2D
  return batch
}
