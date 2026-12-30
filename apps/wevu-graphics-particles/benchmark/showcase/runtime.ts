import type { RuntimeLease, RuntimeQuality } from '@wevu/pixijs/studio'
import type { Showcase } from './contract'
import { createRuntimeCache, createRuntimeProfiler, createRuntimeQuality } from '@wevu/pixijs/studio'

const vertex = `
attribute vec4 seed;
uniform float time, mode, intensity;
varying mediump vec3 tint;
void main() {
  float t = seed.x;
  float a = 6.283185 * t;
  float w = seed.y;
  float phase = time * 0.5;
  float jitter = (seed.z - 0.5) * 0.045;
  vec2 p;
  if (mode < 0.5) {
    float r = 0.54 + 0.21 * sin(7.0 * a + 2.3 * w + phase) + 0.16 * w + jitter;
    a += phase * 0.32 + 0.18 * sin(3.0 * a - phase + w);
    p = vec2(1.18 * cos(a), sin(a)) * r;
  } else if (mode < 1.5) {
    float r = 0.08 + 1.05 * sqrt(t) + jitter;
    a = 5.0 * r + floor(w * 4.0) * 1.5708 + 1.3 * fract(w * 4.0) + phase;
    p = vec2(cos(a) * r, sin(a) * r * 0.56 + 0.09 * sin(3.0 * a + phase));
    p = mat2(0.94, 0.34, -0.34, 0.94) * p;
  } else {
    float tilt = floor(w * 3.0) * 1.0472 + phase * 0.28;
    p = vec2(cos(a + phase), 0.28 * sin(a + phase)) * (0.85 + 0.28 * fract(w * 3.0) + jitter);
    p = mat2(cos(tilt), sin(tilt), -sin(tilt), cos(tilt)) * p;
  }
  vec3 cool = mix(vec3(0.19,0.42,1.0), vec3(0.24,1.0,0.88), w * 1.4);
  tint = mix(cool, vec3(1.0,0.55,0.14), smoothstep(0.70,0.77,w));
  tint *= intensity * (0.36 + 0.64 * seed.w);
  gl_Position = vec4(0.75 * p.x, p.y * 0.87 + 0.075, 0.0, 1.0);
  gl_PointSize = 1.8 + 3.7 * seed.w;
}`
const fragment = `
precision mediump float;
varying vec3 tint;
void main() {
  vec2 d = gl_PointCoord * 2.0 - 1.0;
  float light = max(0.0, 1.0 - dot(d,d));
  gl_FragColor = vec4(tint * light * light, 1.0);
}`

function program(gl: WebGLRenderingContext) {
  const handle = gl.createProgram()
  if (!handle) {
    throw new Error('无法创建粒子程序')
  }
  try {
    for (const [stage, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(stage)
      if (!shader) {
        throw new Error('无法创建粒子着色器')
      }
      try {
        gl.shaderSource(shader, source)
        gl.compileShader(shader)
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
          throw new Error(gl.getShaderInfoLog(shader) || '粒子着色器编译失败')
        }
        gl.attachShader(handle, shader)
      }
      finally {
        gl.deleteShader(shader)
      }
    }
    gl.linkProgram(handle)
    if (!gl.getProgramParameter(handle, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(handle) || '粒子着色器链接失败')
    }
    return handle
  }
  catch (error) {
    gl.deleteProgram(handle)
    throw error
  }
}

const points = 256
const layers: Record<RuntimeQuality, number> = { low: 3, medium: 8, high: 14 }
const label: Record<RuntimeQuality, string> = { low: '低', medium: '中', high: '高' }

export const runtime: Showcase = {
  title: '星流性能仪',
  kind: 'webgl',
  actions: ['自适应', '高负载', '低预算'],
  create(canvas) {
    const context = (canvas as unknown as HTMLCanvasElement).getContext('webgl')
    if (!context) {
      throw new Error('星流需要 WebGL')
    }
    const gl = context
    const shader = program(gl)
    const seed = gl.getAttribLocation(shader, 'seed')
    const seconds = gl.getUniformLocation(shader, 'time')
    const mode = gl.getUniformLocation(shader, 'mode')
    const intensity = gl.getUniformLocation(shader, 'intensity')
    const data = new Float32Array(points * 4)
    const cache = createRuntimeCache<WebGLBuffer>({ budgetBytes: 0, dispose: buffer => gl.deleteBuffer(buffer) })
    const scope = cache.scope()
    const active: RuntimeLease<WebGLBuffer>[] = []
    const quality = createRuntimeQuality({ budgetMs: 8 })
    const profiler = createRuntimeProfiler({ capacity: 60, spikeMs: 8 })
    let previous = -1
    let budget = 0

    function allocate() {
      const buffer = gl.createBuffer()
      if (!buffer) {
        throw new Error('粒子缓存分配失败')
      }
      let state = active.length + 1
      for (let i = 0; i < data.length; i++) {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0
        data[i] = state / 4294967296
      }
      try {
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW)
        if (gl.getError() !== gl.NO_ERROR) {
          throw new Error('粒子缓存上传失败')
        }
        return buffer
      }
      catch (error) {
        gl.deleteBuffer(buffer)
        throw error
      }
    }

    // 左侧青色条是当前 VBO 占用 / 预算，右侧橙色条是本帧 CPU 提交耗时 / 8 ms。
    function meter(x: number, fraction: number, cpu: boolean) {
      gl.scissor(x, 12, 166, 5)
      gl.clearColor(0.15, 0.24, 0.35, 1)
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.scissor(x, 12, Math.round(166 * Math.min(1, fraction)), 5)
      gl.clearColor(cpu ? 1 : 0.28, cpu ? 0.68 : 0.92, cpu ? 0.28 : 0.87, 1)
      gl.clear(gl.COLOR_BUFFER_BIT)
    }

    return {
      render(time, action) {
        if (action !== previous) {
          quality.setMode(action === 1 ? 'high' : action === 2 ? 'low' : 'auto')
          budget = (action === 1 ? 36 : action === 2 ? 3 : 20) * data.byteLength
          cache.trim(budget)
          profiler.clear()
          previous = action
        }
        const level = quality.level
        const count = action === 1 ? 32 : layers[level]
        profiler.begin()
        profiler.measure('buffers', () => {
          while (active.length > count) {
            active.pop()!.release()
          }
          while (active.length < count) {
            const lease = scope.acquire(String(active.length), data.byteLength, allocate)
            if (!lease) {
              break
            }
            active.push(lease)
          }
        })
        profiler.measure('submit', () => {
          gl.viewport(0, 0, 384, 288)
          gl.clearColor(16 / 255, 25 / 255, 47 / 255, 1)
          gl.clear(gl.COLOR_BUFFER_BIT)
          gl.enable(gl.BLEND)
          gl.blendFunc(gl.ONE, gl.ONE)
          gl.useProgram(shader)
          gl.uniform1f(seconds, time)
          gl.uniform1f(mode, action)
          gl.uniform1f(intensity, Math.min(1.6, 3.2 / Math.sqrt(count)))
          gl.enableVertexAttribArray(seed)
          for (const layer of active) {
            gl.bindBuffer(gl.ARRAY_BUFFER, layer.value)
            gl.vertexAttribPointer(seed, 4, gl.FLOAT, false, 0, 0)
            gl.drawArrays(gl.POINTS, 0, points)
          }
          gl.disableVertexAttribArray(seed)
          gl.disable(gl.BLEND)
        })
        const { bytes, pinnedBytes } = cache.stats()
        const frame = profiler.end({ time, action, bytes, count: active.length })
        quality.sample(frame.cpuMs, pinnedBytes / budget)
        gl.enable(gl.SCISSOR_TEST)
        meter(20, bytes / budget, false)
        meter(198, frame.cpuMs / 8, true)
        gl.disable(gl.SCISSOR_TEST)
        return `${label[level]}档 ${active.length * points} 点 · VBO ${bytes / 1024}/${budget / 1024} KiB · CPU P95 ${profiler.summary().p95} ms`
      },
      dispose() {
        active.length = 0
        cache.dispose()
        gl.useProgram(null)
        gl.deleteProgram(shader)
      },
    }
  },
}
