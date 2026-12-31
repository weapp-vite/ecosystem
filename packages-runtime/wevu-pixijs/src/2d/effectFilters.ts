import type { Texture2D } from '../effects'
import type { ShaderCache, ShaderFilter2D } from './customFilter'
import type { Bounds, FilterOptions2D } from './effectRegion'
import type { createSurfaces, Surface } from './effectSurface'
import { link, varying } from './effectProgram'

type BuiltinFilter = { type: 'mask', texture: Texture2D, invert?: boolean }
  | { type: 'colorMatrix', matrix: ArrayLike<number> }
  | { type: 'blur', radius: number }
  | { type: 'glow' | 'outline', radius: number, color: readonly [number, number, number, number] }

/** 内置滤镜色值使用 0–1 的直通 RGBA；半径以输入纹理像素为单位。 */
export type Filter2D = BuiltinFilter | ShaderFilter2D

type Pass = BuiltinFilter['type'] | 'copy' | 'merge' | 'reduce'
const vertex = `
attribute vec2 aPosition;
${varying('vec2 vUV')}
uniform float uY;
void main(){
  vUV = aPosition * 0.5 + 0.5;
  gl_Position = vec4(aPosition.x, aPosition.y * uY, 0.0, 1.0);
}`
const sampling = `
${varying('vec2 vUV')}
uniform sampler2D uSource;
vec4 tap(vec2 uv){
  if(uv.x<0.0 || uv.x>1.0 || uv.y<0.0 || uv.y>1.0) return vec4(0.0);
  return texture2D(uSource, uv);
}`
const header = `${sampling}
uniform sampler2D uOther;
uniform vec2 uStep;
uniform vec4 uColor;
uniform mat4 uMatrix;
vec4 taps(vec2 d){ return tap(vUV+d)+tap(vUV-d); }
float edge(vec2 d){ return max(tap(vUV+d).a,tap(vUV-d).a); }
void main(){
  vec4 src = texture2D(uSource, vUV);
`
const blur = `
  vec4 sum = src * 0.227027;
  sum += taps(uStep) * 0.1945946;
  sum += taps(2.0*uStep) * 0.1216216;
  sum += taps(3.0*uStep) * 0.054054;
  sum += taps(4.0*uStep) * 0.016216;
`
const over = `
  float a = coverage * uColor.a * (1.0 - src.a);
  gl_FragColor = src + vec4(uColor.rgb * a, a);`
const fragments = {
  copy: 'gl_FragColor = src;',
  reduce: 'gl_FragColor = (taps(uStep) + taps(vec2(uStep.x, -uStep.y))) * 0.25;',
  merge: `float coverage = src.a;
    src = texture2D(uOther, vUV);${over}`,
  mask: `float a = texture2D(uOther, vUV).a;
    gl_FragColor = src * mix(a, 1.0 - a, uColor.x);`,
  colorMatrix: `if (src.a > 0.0) src.rgb /= src.a;
    vec4 c = clamp(uMatrix * src + uColor, 0.0, 1.0);
    gl_FragColor = vec4(c.rgb * c.a, c.a);`,
  blur: `${blur}gl_FragColor = sum;`,
  glow: `${blur}float coverage = sum.a;
    src = texture2D(uOther, vUV);${over}`,
  outline: `vec2 dx = vec2(uStep.x, 0.0);
    vec2 dy = vec2(0.0, uStep.y);
    float coverage = max(edge(dx), edge(dy));
    dx *= 0.707107;
    dy *= 0.707107;
    coverage = max(coverage, max(edge(dx+dy), edge(dx-dy)));${over}`,
}

function createPass(gl: WebGLRenderingContext, kind: Pass) {
  const program = link(gl, vertex, `${header}${fragments[kind]}\n}`)
  gl.useProgram(program)
  const location = (key: string) => gl.getUniformLocation(program, key)
  gl.uniform1i(location('uSource'), 0)
  if (kind === 'mask' || kind === 'glow' || kind === 'merge') {
    gl.uniform1i(location('uOther'), 1)
  }
  return { program, y: location('uY'), step: location('uStep'), color: location('uColor'), matrix: location('uMatrix') }
}

export function createFilters(gl: WebGLRenderingContext, surfaces: ReturnType<typeof createSurfaces>) {
  const programs = new Map<Pass, ReturnType<typeof createPass>>()
  const matrix = new Float32Array(16)
  const triangle = gl.createBuffer()
  if (!triangle) {
    throw new Error('Cannot allocate filter triangle')
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, triangle)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)

  let width = 0
  let height = 0
  let shaders: ShaderCache | undefined
  function bind(effect: BuiltinFilter | undefined, kind: Pass, y: number, horizontal: boolean, target?: Surface) {
    let pass = programs.get(kind)
    if (!pass) {
      pass = createPass(gl, kind)
      programs.set(kind, pass)
    }
    gl.useProgram(pass.program)
    gl.uniform1f(pass.y, y)
    if (kind === 'reduce') {
      gl.uniform2f(pass.step, 0.25 / target!.width, 0.25 / target!.height)
    }
    else if (effect?.type === 'mask') {
      gl.uniform4f(pass.color, effect.invert ? 1 : 0, 0, 0, 0)
    }
    else if (effect?.type === 'colorMatrix') {
      const m = effect.matrix
      if (m.length !== 20) {
        throw new RangeError('Expected a row-major 4×5 color matrix')
      }
      for (let i = 0; i < 20; i++) {
        if (!Number.isFinite(m[i])) {
          throw new RangeError('Expected finite color matrix components')
        }
        if (i % 5 < 4) {
          matrix[i % 5 * 4 + Math.floor(i / 5)] = m[i]!
        }
      }
      gl.uniformMatrix4fv(pass.matrix, false, matrix)
      gl.uniform4f(pass.color, m[4]!, m[9]!, m[14]!, m[19]!)
    }
    else if (effect) {
      const outline = effect.type === 'outline'
      const radius = outline ? effect.radius : effect.radius / 4
      if (kind !== 'merge') {
        gl.uniform2f(pass.step, horizontal || outline ? radius / width : 0, horizontal ? 0 : radius / height)
      }
      if (kind !== 'blur' && effect.type !== 'blur') {
        const [r, g, b, a] = effect.color
        gl.uniform4f(pass.color, r, g, b, a)
      }
    }
  }

  function draw(source: Surface, target?: Surface, effect?: Filter2D, other?: Surface, clip?: Bounds, kind?: Pass, horizontal = false, restore = false) {
    const y = target || restore ? 1 : -1
    if (effect?.type === 'shader') {
      effect.prepare?.(source.width, source.height, other!.width, other!.height)
      shaders ??= effect.setup(gl, fragment => link(gl, vertex, sampling + fragment))
      shaders.bind(effect, source.width, source.height, y)
    }
    else {
      bind(effect, kind ?? effect?.type ?? 'copy', y, horizontal, target)
    }
    surfaces.bind(target)
    surfaces.clip(target, clip, width, height)
    gl.disable(gl.BLEND)
    gl.bindBuffer(gl.ARRAY_BUFFER, triangle)
    gl.enableVertexAttribArray(0)
    gl.disableVertexAttribArray(1)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, source.texture!)
    if (other) {
      gl.activeTexture(gl.TEXTURE0 + 1)
      gl.bindTexture(gl.TEXTURE_2D, other.texture!)
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    if (other) {
      gl.bindTexture(gl.TEXTURE_2D, null)
      gl.activeTexture(gl.TEXTURE0)
    }
    surfaces.finish(target)
  }
  return {
    restore: (backup: Surface) => draw(backup, undefined, undefined, undefined, undefined, 'copy', false, true),
    apply(source: Surface, effects: readonly Filter2D[], target: Surface | undefined, resolve: (texture: Texture2D) => Surface, options?: FilterOptions2D, dirty?: FilterOptions2D['dirty']) {
      const original = source
      width = source.width
      height = source.height
      const scale = options?.scale ?? 1
      if (scale !== 1 && scale !== 0.5 && scale !== 0.25) {
        throw new RangeError('Expected a filter scale of 1, 0.5 or 0.25')
      }
      // 变化先向输出扩散，再为中间链保留采样边。所有区域共用输入图坐标，降采样不改变半径。
      let pad = 0
      for (const effect of effects) {
        if (effect.type === 'shader') {
          pad += effect.padding
        }
        else if ('radius' in effect) {
          if (!(effect.radius > 0 && Number.isFinite(effect.radius))) {
            throw new RangeError('Expected a positive finite filter radius')
          }
          pad += Math.ceil(effect.radius) + (scale === 1 || effect.type === 'outline' ? 1 : 3 / scale)
        }
      }
      const change = dirty?.changed(width, height, pad + 1)
      if (change?.empty) {
        return 0
      }
      // 读回后端在默认缓冲上借位，不能依赖上帧内容。
      const region = options?.area?.bounds(width, height)
      if (!effects.length || region?.empty) {
        draw(original, target, undefined, undefined, change)
        return 1
      }
      if (change) {
        region?.intersect(change)
      }
      const output = region ?? change
      if (output?.empty) {
        draw(original, target, undefined, undefined, change)
        return 1
      }
      const work = output && (options?.area ?? dirty)!.work(output, pad + 1, width, height)
      let passes = 0
      const w = Math.ceil(width * scale)
      const h = Math.ceil(height * scale)
      for (let i = 0; i < effects.length; i++) {
        const effect = effects[i]!
        let kind: Pass | undefined
        let second: Surface | undefined
        if ('texture' in effect) {
          second = resolve(effect.texture!)
        }
        else if (effect.type === 'blur' || effect.type === 'glow') {
          const base = source
          if (scale === 0.25) {
            const low = surfaces.temporary(w, h, source)
            draw(source, low, undefined, undefined, work, 'reduce')
            source = low
            passes++
          }
          const horizontal = surfaces.temporary(w, h, source, base)
          draw(source, horizontal, effect, undefined, work, 'blur', true)
          passes++
          source = horizontal
          if (effect.type === 'glow') {
            second = base
          }
          if (scale !== 1) {
            const vertical = surfaces.temporary(w, h, horizontal, second)
            draw(horizontal, vertical, effect, undefined, work, 'blur')
            passes++
            source = vertical
            kind = second ? 'merge' : 'copy'
          }
        }
        const last = i + 1 === effects.length
        const out = last ? target : surfaces.temporary(width, height, source, second)
        if (last && region && (!change || change.x < region.x || change.y < region.y || change.right > region.right || change.bottom > region.bottom)) {
          draw(original, target, undefined, undefined, change)
          passes++
        }
        draw(source, out, kind === 'copy' ? undefined : effect, second, last ? output : work, kind)
        passes++
        if (out) {
          source = out
        }
      }
      return passes
    },
    dispose() {
      gl.deleteBuffer(triangle)
      shaders?.dispose()
      programs.forEach(pass => gl.deleteProgram(pass.program))
      programs.clear()
    },
  }
}
