import type { SdfText2D } from '@wevu/pixijs/effects'
import type { Showcase } from './contract'
import { createSdfText2D } from '@wevu/pixijs/effects'
import { createGpuMonitor } from '@wevu/pixijs/studio/monitor'

// 前三角形顶点用于合成；同一缓冲的其余顶点是等面积球面采样和两圈星尘。
const planet = `
attribute vec2 seed;
uniform float time, size;
varying mediump vec3 tint;
void main() {
  float t = seed.x;
  float a = seed.y * 6.283185 + time * 0.31;
  vec3 p;
  if (t < 1.0) {
    float y = t * 2.0 - 1.0;
    float r = sqrt(max(0.0, 1.0 - y*y));
    p = vec3(r*cos(a), y, r*sin(a));
    float wave = sin(22.0*y + 2.4*sin(a*3.0 + time) + sin(a*6.0));
    float sun = max(0.0, dot(p, vec3(-0.64,0.58,0.5)));
    tint = mix(vec3(0.06,0.32,0.55), vec3(0.30,1.0,0.88), 0.55 + wave*0.45);
    tint *= 0.45 + 0.75*sun;
    tint += vec3(0.20,0.55,0.48)*pow(1.0-abs(p.z),3.0);
    p *= 0.52;
    gl_PointSize = size * (0.018 + 0.003 * wave);
  } else {
    float w = t - 1.0;
    float r = 0.65 + 0.22*w + step(0.7,w)*0.065;
    a += time*(1.2-r);
    p = vec3(r*cos(a), 0.27*r*sin(a), 0.96*r*sin(a));
    tint = mix(vec3(1.0,0.51,0.16), vec3(1.0,0.90,0.57), seed.y);
    tint *= 0.72 + 0.28*cos(a*7.0-time);
    gl_PointSize = size * (0.009 + 0.005*seed.y);
  }
  p.xy = mat2(0.94,0.34,-0.34,0.94) * p.xy;
  gl_Position = vec4(p.xy,-p.z,1.0);
}`
const light = `
precision mediump float;
varying vec3 tint;
void main() {
  vec2 d = gl_PointCoord*2.0-1.0;
  if (dot(d,d)>1.0) discard;
  gl_FragColor = vec4(tint,1.0);
}`
const screen = `
attribute vec2 seed;
varying mediump vec2 uv;
void main() {
  uv = seed*0.5 + 0.5;
  gl_Position = vec4(seed,0.0,1.0);
}`
const composite = `
precision mediump float;
uniform sampler2D frame;
uniform float pressure;
varying vec2 uv;
void main() {
  vec2 p = (uv-0.5)*vec2(1.333333,1.0) - vec2(0.0,0.04);
  vec3 navy = vec3(0.06275,0.09804,0.18431);
  vec4 cloud = texture2D(frame,p+0.5);
  vec3 color = navy + vec3(0.0,0.19,0.22)*exp(-6.0*abs(length(p)-0.24));
  color = mix(color, cloud.rgb, cloud.a);
  if (uv.y > 0.046 && uv.y < 0.067 && abs(uv.x-0.5)<0.42) {
    float slot = (uv.x-0.08)/0.84;
    vec3 ink = pressure>0.7 ? vec3(1.0,0.67,0.28) : vec3(0.23,0.94,0.83);
    color = fract(slot*36.0)<0.12 ? navy : slot<pressure ? ink : vec3(0.14,0.23,0.33);
  }
  gl_FragColor = vec4(color,1.0);
}`

function link(gl: WebGLRenderingContext, vertex: string, fragment: string) {
  const program = gl.createProgram()
  if (!program) {
    throw new Error('无法创建星环程序')
  }
  try {
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(type)
      if (!shader) {
        throw new Error('无法创建星环着色器')
      }
      try {
        gl.shaderSource(shader, source)
        gl.compileShader(shader)
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
          throw new Error(gl.getShaderInfoLog(shader) || '星环着色器编译失败')
        }
        gl.attachShader(program, shader)
      }
      finally {
        gl.deleteShader(shader)
      }
    }
    gl.bindAttribLocation(program, 0, 'seed')
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(program) || '星环程序链接失败')
    }
    return program
  }
  catch (error) {
    gl.deleteProgram(program)
    throw error
  }
}

interface StarScene {
  resize: (side: number) => void
  draw: (seconds: number, pressure: number) => void
  dispose: () => void
}

function createScene(gl: WebGLRenderingContext): StarScene {
  const points = link(gl, planet, light)
  let display: WebGLProgram | null = null
  let frame: WebGLFramebuffer | null = null
  let depth: WebGLRenderbuffer | null = null
  let color: WebGLTexture | null = null
  let seeds: WebGLBuffer | null = null
  function dispose() {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.useProgram(null)
    gl.deleteFramebuffer(frame)
    gl.deleteRenderbuffer(depth)
    gl.deleteTexture(color)
    gl.deleteBuffer(seeds)
    gl.deleteProgram(display)
    gl.deleteProgram(points)
  }
  try {
    frame = gl.createFramebuffer()
    depth = gl.createRenderbuffer()
    color = gl.createTexture()
    seeds = gl.createBuffer()
    if (!seeds || !color || !depth || !frame) {
      throw new Error('星环离屏资源创建失败')
    }
    display = link(gl, screen, composite)
    const time = gl.getUniformLocation(points, 'time')
    const size = gl.getUniformLocation(points, 'size')
    const gauge = gl.getUniformLocation(display, 'pressure')
    gl.disable(gl.BLEND)
    gl.disable(gl.CULL_FACE)
    gl.disable(gl.SCISSOR_TEST)
    gl.depthMask(true)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, color)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, color, 0)
    gl.bindRenderbuffer(gl.RENDERBUFFER, depth)
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth)
    gl.bindBuffer(gl.ARRAY_BUFFER, seeds)
    let side = 0
    let count = 0
    return {
      dispose,
      resize(next: number) {
        if (next === side) {
          return
        }
        side = next
        count = side * 32
        const data = new Float32Array(count * 2 + 6)
        data.set([-1, -1, 3, -1, -1, 3])
        for (let i = 0; i < count; i++) {
          data[6 + i * 2] = i < count * 0.75 ? i / (count * 0.75) : 1 + (i - count * 0.75) / (count * 0.25)
          data[7 + i * 2] = (i * 0.618033989) % 1
        }
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW)
        gl.bindTexture(gl.TEXTURE_2D, color)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, side, side, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
        gl.generateMipmap(gl.TEXTURE_2D)
        gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, side, side)
        gl.bindFramebuffer(gl.FRAMEBUFFER, frame)
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
          throw new Error('星环离屏附件不完整')
        }
      },
      draw(seconds: number, pressure: number) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, frame)
        gl.viewport(0, 0, side, side)
        gl.clearColor(0, 0, 0, 0)
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
        gl.enable(gl.DEPTH_TEST)
        gl.useProgram(points)
        gl.uniform1f(time, seconds)
        gl.uniform1f(size, side)
        gl.enableVertexAttribArray(0)
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
        gl.drawArrays(gl.POINTS, 3, count)
        gl.disable(gl.DEPTH_TEST)
        gl.bindFramebuffer(gl.FRAMEBUFFER, null)
        gl.viewport(0, 0, 384, 288)
        gl.generateMipmap(gl.TEXTURE_2D)
        gl.useProgram(display)
        gl.uniform1f(gauge, pressure)
        gl.drawArrays(gl.TRIANGLES, 0, 3)
        gl.disableVertexAttribArray(0)
      },
    }
  }
  catch (error) {
    dispose()
    throw error
  }
}

// 释放后只用默认缓冲的裁剪清屏画一块空电池，不保留着色器或离屏附件。
function empty(gl: WebGLRenderingContext) {
  gl.clearColor(16 / 255, 25 / 255, 47 / 255, 1)
  gl.clear(gl.COLOR_BUFFER_BIT)
  gl.enable(gl.SCISSOR_TEST)
  gl.clearColor(0.27, 0.93, 0.83, 1)
  for (const [x, y, w, h] of [[114, 107, 146, 5], [114, 176, 146, 5], [114, 112, 5, 64], [255, 112, 5, 64], [264, 131, 7, 26]] as const) {
    gl.scissor(x, y, w, h)
    gl.clear(gl.COLOR_BUFFER_BIT)
  }
  gl.clearColor(1, 0.67, 0.28, 1)
  gl.scissor(153, 141, 68, 6)
  gl.clear(gl.COLOR_BUFFER_BIT)
  gl.disable(gl.SCISSOR_TEST)
}

// 各字号共用同一张距离场图集。坐标为字形单位，基准字高为 7。
const lettering = {
  W: { advance: 9, strokes: [[0, 0, 1.5, 7, 3.5, 3.2, 5.5, 7, 7, 0]] },
  E: { advance: 7, strokes: [[5, 0, 0, 0, 0, 7, 5, 7], [0, 3.4, 4.2, 3.4]] },
  V: { advance: 8, strokes: [[0, 0, 3, 7, 6, 0]] },
  U: { advance: 7, strokes: [[0, 0, 0, 5.5, 1, 6.7, 2.5, 7, 4, 6.7, 5, 5.5, 5, 0]] },
}

function showType(gl: WebGLRenderingContext, text: SdfText2D, time: number) {
  gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight)
  gl.disable(gl.SCISSOR_TEST)
  gl.clearColor(16 / 255, 25 / 255, 47 / 255, 1)
  gl.clear(gl.COLOR_BUFFER_BIT)
  const zoom = 8 + 2.7 * Math.sin(time * 1.4)
  const scale = gl.drawingBufferWidth / 384
  const left = (size: number) => (192 - text.measure('WEVU', size) / 2 + size) * scale
  text.draw('WEVU', left(2), 31 * scale, { scale: 2 * scale, color: 0xFFCC80 })
  const width = text.draw('WEVU', left(zoom), (140 - 3.5 * zoom) * scale, {
    scale: zoom * scale,
    color: 0xC9FFF7,
    outline: 0.29,
    outlineColor: 0x1DB4AE,
  })
  text.draw('WEVU', left(3.5), 226 * scale, { scale: 3.5 * scale, alpha: 0.72, color: 0x8CB0FF })
  return `SDF · 图集 ${text.atlasWidth}×${text.atlasHeight} · 主行 ${Math.round(width)} px`
}

export const monitor: Showcase = {
  title: '星环资源仪',
  kind: 'webgl',
  actions: ['生成星环', '收紧预算', '扩容提质', '释放资源', 'SDF 字体'],
  create(canvas) {
    const context = canvas.getContext('webgl') as unknown as WebGLRenderingContext | null
    if (!context) {
      throw new Error('星环需要 WebGL')
    }
    const meter = createGpuMonitor(context, { budgetBytes: 1024 * 1024, downFrames: 1, upFrames: 1 })
    const gl = meter.gl
    let scene: StarScene | undefined
    let text: SdfText2D | undefined
    let previous = -1
    let generation = 0
    return {
      render(time, action) {
        let state = meter.stats()
        if (generation !== state.generation) {
          scene = undefined
          text = undefined
          generation = state.generation
          previous = -1
        }
        if (state.lost) {
          return '等待 WebGL 恢复'
        }
        if (action === 4) {
          if (!text) {
            scene?.dispose()
            scene = undefined
            meter.setBudget(1024 * 1024)
            text = createSdfText2D(gl, lettering, { radius: 0.46, capacity: 4 })
            previous = action
          }
          return showType(gl, text, time)
        }
        if (text) {
          text.dispose()
          text = undefined
        }
        if (action === 3) {
          scene?.dispose()
          scene = undefined
          previous = action
          empty(gl)
          return `已释放 · 逻辑占用 ${meter.stats().bytes} B`
        }
        const side = action === 2 ? 512 : 256
        if (action !== previous) {
          meter.setBudget((action === 1 ? 56 : action === 2 ? 3072 : 1024) * 1024)
          scene ??= createScene(gl)
          try {
            // 每次重新分配后按真实压力复评，三档至多移动两次，不注入虚拟帧耗时。
            for (let i = 0; i < 3; i++) {
              const scale = meter.scale
              scene.resize(side * scale)
              if (i === 2 || meter.sample() === scale) {
                break
              }
            }
          }
          catch (error) {
            scene.dispose()
            scene = undefined
            previous = -1
            throw error
          }
          state = meter.stats()
          previous = action
        }
        scene!.draw(time, state.pressure)
        const resolution = side * state.scale
        return `${resolution}² · ${resolution * 32} 点 · 估算 ${Math.round(state.bytes / 1024)}/${state.budgetBytes / 1024} KiB`
      },
      dispose() {
        try {
          text?.dispose()
          scene?.dispose()
        }
        finally {
          scene = undefined
          meter.dispose()
        }
      },
    }
  },
}
