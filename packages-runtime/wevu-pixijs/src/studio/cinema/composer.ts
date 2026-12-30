import type { CinemaPass } from '../cinema'
import type { Surface } from './surfaces'
import { FOCAL_LENGTH } from '../../3d/matrices'
import { link } from '../light/resources'
import { fragments, screenVertex } from './shaders'
import { createSurface } from './surfaces'

type Stage = keyof typeof fragments

function check(value: number, name: string, allowZero = false) {
  if (!Number.isFinite(value) || (allowZero ? value < 0 : value <= 0)) {
    throw new RangeError(`Invalid cinema ${name}`)
  }
  return value
}

export function createComposer(gl: WebGLRenderingContext, width: number, height: number, depth: WebGLTexture) {
  const programs = new Map<Stage, { program: WebGLProgram, params: WebGLUniformLocation | null }>()
  const scratch: Surface[] = []
  const halfWidth = Math.ceil(width / 2)
  const halfHeight = Math.ceil(height / 2)
  let glow: Surface | undefined
  let triangle: WebGLBuffer | null = null

  function use(stage: Stage, source: WebGLTexture, aux?: WebGLTexture) {
    let entry = programs.get(stage)
    if (!entry) {
      const { program, uniforms } = link(gl, screenVertex, fragments[stage], ['uColor'])
      entry = { program, params: gl.getUniformLocation(program, 'uParams') }
      programs.set(stage, entry)
      gl.useProgram(program)
      gl.uniform1i(uniforms.uColor, 0)
      if (aux) {
        gl.uniform1i(gl.getUniformLocation(program, 'uAux'), 1)
      }
      if (stage !== 'copy') {
        gl.uniform2f(gl.getUniformLocation(program, 'uPixel'), 1 / width, 1 / height)
      }
    }
    else {
      gl.useProgram(entry.program)
    }
    if (aux) {
      gl.activeTexture(gl.TEXTURE0 + 1)
      gl.bindTexture(gl.TEXTURE_2D, aux)
    }
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, source)
    return entry.params
  }

  function apply(source: WebGLTexture, pass?: CinemaPass) {
    if (!pass || pass.type === 'fxaa') {
      use(pass ? 'fxaa' : 'copy', source)
    }
    else if (pass.type === 'ssao') {
      const radius = check(pass.radius, 'SSAO radius')
      const strength = check(pass.strength, 'SSAO strength', true)
      gl.uniform3f(use('ssao', source, depth), radius, strength, 2 / FOCAL_LENGTH)
    }
    else if (pass.type === 'dof') {
      const focus = check(pass.focus, 'DOF focus')
      const range = check(pass.range, 'DOF range')
      const radius = check(pass.radius, 'DOF radius')
      gl.uniform3f(use('dof', source, depth), focus, range, radius)
    }
    else {
      gl.uniform3f(use('bloom', source, glow!.texture), pass.radius, pass.strength, 0)
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  function extract(source: WebGLTexture, pass: Extract<CinemaPass, { type: 'bloom' }>) {
    check(pass.radius, 'bloom radius')
    check(pass.strength, 'bloom strength', true)
    if (!(pass.threshold >= 0 && pass.threshold <= 1)) {
      throw new RangeError('Invalid cinema bloom threshold')
    }
    glow ??= createSurface(gl, halfWidth, halfHeight, gl.LINEAR)
    gl.bindFramebuffer(gl.FRAMEBUFFER, glow.framebuffer)
    gl.viewport(0, 0, halfWidth, halfHeight)
    gl.uniform3f(use('bright', source), pass.radius, pass.threshold, 0)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  function present(source: WebGLTexture, passes: readonly CinemaPass[], output: WebGLFramebuffer | null, viewport: Int32Array) {
    gl.disable(gl.DEPTH_TEST)
    gl.disable(gl.CULL_FACE)
    gl.disable(gl.SCISSOR_TEST)
    gl.disable(gl.BLEND)
    if (!triangle) {
      triangle = gl.createBuffer()
      if (!triangle) {
        throw new Error('Cannot allocate cinema triangle')
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, triangle)
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
    }
    else {
      gl.bindBuffer(gl.ARRAY_BUFFER, triangle)
    }
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    // 空栈仍需一次原图拷贝。仅中间通道分配乒乓缓冲，末尾直接落到调用方视口。
    const last = Math.max(0, passes.length - 1)
    for (let i = 0; i <= last; i++) {
      const pass = passes[i]
      if (pass?.type === 'bloom') {
        extract(source, pass)
      }
      if (i === last) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, output)
        gl.viewport(viewport[0]!, viewport[1]!, viewport[2]!, viewport[3]!)
        apply(source, pass)
      }
      else {
        const target = scratch[i % 2] ??= createSurface(gl, width, height, gl.LINEAR)
        gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer)
        gl.viewport(0, 0, width, height)
        apply(source, pass)
        source = target.texture
      }
    }
  }

  function dispose() {
    for (const surface of scratch) {
      surface.dispose()
    }
    glow?.dispose()
    gl.deleteBuffer(triangle)
    for (const { program } of programs.values()) {
      gl.deleteProgram(program)
    }
  }
  return { present, dispose }
}
