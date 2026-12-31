import type { CinemaTarget } from './cinema'
import type { PbrVector } from './light'
import type { LightProgram } from './light/resources'
import type { SkyScene } from './sky'
import { FAR, FOCAL_LENGTH, writeViewProjection } from '../3d/matrices'
import { createCinemaTarget } from './cinema'
import { screenVertex } from './cinema/shaders'
import { link } from './light/resources'
import { ambientSamples, reflectionSteps, screenSpaceFragment, volumeSteps } from './screenSpaceShaders'

/** 各项独立启用；长度均为场景单位，采样数为正整数。只利用当前相机可见的实体深度，混合层不遮挡。 */
export interface ScreenSpaceEffects {
  /** 镜面反射。混合强度 0–1，最大追踪距离与表面厚度须为正，默认 24 步，最多 48 步。 */
  ssr?: { strength: number, distance: number, thickness: number, steps?: number }
  /** 半球环境遮蔽。半径为正，强度非负，默认 12 个样本，最多 24 个。 */
  ssao?: { radius: number, strength: number, samples?: number }
  /** 球形介质中的点光。世界坐标、非负显示空间 RGB、正半径和非负消光系数，默认 12 步，最多 24 步。 */
  volumetric?: { position: PbrVector, color: PbrVector, radius: number, density: number, steps?: number }
}

export interface ScreenSpaceRenderer {
  readonly width: number
  readonly height: number
  /** 捕获同一相机的颜色和深度，在当前视口一次合成遮蔽、反射与散射。 */
  render: (scene: SkyScene, effects?: ScreenSpaceEffects) => void
  /** 只改变内部采样分辨率；分配失败时保留原目标。 */
  resize: (width: number, height: number) => void
  /** 几何或贴图内容改变后释放对应缓存。 */
  release: CinemaTarget['release']
  /** 释放所有内部资源，不销毁外部上下文。 */
  dispose: () => void
}

function steps(value: number, limit: number) {
  if (!Number.isInteger(value) || value < 1 || value > limit) {
    throw new RangeError(`Expected 1 to ${limit} screen space samples`)
  }
  return value
}

function validDistance(value: number) {
  return Number.isFinite(value) && Math.fround(value) > 0 && value <= FAR
}

function nonnegative(value: number) {
  return Number.isFinite(value) && value >= 0 && Number.isFinite(Math.fround(value))
}

type ScreenUniform = 'uColor' | 'uDepth' | 'uPixel' | 'uLens' | 'uReflection' | 'uOcclusion' | 'uVolume' | 'uMedium'

interface ScreenPass extends LightProgram<ScreenUniform> {
  triangle: WebGLBuffer
}

function createPass(gl: WebGLRenderingContext): ScreenPass {
  const { program, uniforms } = link(gl, screenVertex, screenSpaceFragment(), [
    'uColor',
    'uDepth',
    'uPixel',
    'uLens',
    'uReflection',
    'uOcclusion',
    'uVolume',
    'uMedium',
  ])
  let triangle: WebGLBuffer | null = null
  try {
    triangle = gl.createBuffer()
    if (!triangle) {
      throw new Error('Cannot allocate screen space triangle')
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, triangle)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
    gl.useProgram(program)
    gl.uniform1i(uniforms.uColor, 0)
    gl.uniform1i(uniforms.uDepth, 1)
    return { program, uniforms, triangle }
  }
  catch (error) {
    gl.deleteBuffer(triangle)
    gl.deleteProgram(program)
    throw error
  }
}

/** WebGL 1/2，独占绘制状态，保留调用方的帧缓冲与视口。半径、距离与厚度不超过相机远面 1000。 */
export function createScreenSpaceRenderer(gl: WebGLRenderingContext, width: number, height: number, shadowSize?: number): ScreenSpaceRenderer {
  let target = createCinemaTarget(gl, width, height, shadowSize)
  let pass: ScreenPass | undefined
  let disposed = false
  const view = new Float64Array(16)

  function ensureLive() {
    if (disposed) {
      throw new Error('Screen space renderer is disposed')
    }
  }

  function render(scene: SkyScene, effects?: ScreenSpaceEffects) {
    ensureLive()
    const ssr = effects?.ssr
    const ao = effects?.ssao
    const volume = effects?.volumetric
    const march = ssr?.steps === undefined ? 24 : steps(ssr.steps, reflectionSteps)
    const samples = ao?.samples === undefined ? 12 : steps(ao.samples, ambientSamples)
    const count = volume?.steps === undefined ? 12 : steps(volume.steps, volumeSteps)
    if (ssr && !(validDistance(ssr.distance) && validDistance(ssr.thickness) && nonnegative(ssr.strength) && ssr.strength <= 1)) {
      throw new RangeError('Invalid SSR distance, thickness or strength')
    }
    if (ao && !(validDistance(ao.radius) && nonnegative(ao.strength))) {
      throw new RangeError('Invalid SSAO radius or strength')
    }
    if (volume) {
      if (!(validDistance(volume.radius) && nonnegative(volume.density) && volume.color.length === 3 && volume.color.every(nonnegative)
        && volume.position.length === 3 && volume.position.every(value => Number.isFinite(value) && Number.isFinite(Math.fround(value))))) {
        throw new RangeError('Invalid volumetric light')
      }
      // 宽高比取 1，去除投影的焦距后得到右、上、前三个相机轴。
      writeViewProjection(view, 1, scene.camera)
    }
    target.capture(scene)
    const { program, triangle, uniforms: u } = pass ??= createPass(gl)
    gl.useProgram(program)
    gl.uniform2f(u.uPixel, 1 / target.width, 1 / target.height)
    gl.uniform3f(u.uLens, 2 * target.width / target.height / FOCAL_LENGTH, 2 / FOCAL_LENGTH, count)
    gl.uniform4f(u.uReflection, ssr?.strength ?? 0, ssr?.distance ?? 0, ssr?.thickness ?? 0, march)
    gl.uniform3f(u.uOcclusion, ao?.radius ?? 0, ao?.strength ?? 0, samples)
    if (volume) {
      const eye = scene.camera.position
      const x = volume.position[0] - eye[0]
      const y = volume.position[1] - eye[1]
      const z = volume.position[2] - eye[2]
      gl.uniform4f(u.uVolume, (view[0]! * x + view[8]! * z) / FOCAL_LENGTH, (view[1]! * x + view[5]! * y + view[9]! * z) / FOCAL_LENGTH, view[3]! * x + view[7]! * y + view[11]! * z, volume.radius)
      gl.uniform4f(u.uMedium, volume.color[0], volume.color[1], volume.color[2], volume.density)
    }
    else {
      gl.uniform4f(u.uMedium, 0, 0, 0, 0)
    }
    gl.activeTexture(gl.TEXTURE0 + 1)
    gl.bindTexture(gl.TEXTURE_2D, target.depth)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, target.color)
    gl.disable(gl.DEPTH_TEST)
    gl.disable(gl.CULL_FACE)
    gl.disable(gl.SCISSOR_TEST)
    gl.disable(gl.BLEND)
    gl.bindBuffer(gl.ARRAY_BUFFER, triangle)
    gl.enableVertexAttribArray(0)
    try {
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    }
    finally {
      gl.disableVertexAttribArray(0)
    }
  }

  return {
    get width() { return target.width },
    get height() { return target.height },
    render,
    resize(w, h) {
      ensureLive()
      if (target.width !== w || target.height !== h) {
        const replacement = createCinemaTarget(gl, w, h, shadowSize)
        target.dispose()
        target = replacement
      }
    },
    release(source) {
      ensureLive()
      target.release(source)
    },
    dispose() {
      if (disposed) {
        return
      }
      disposed = true
      target.dispose()
      if (pass) {
        gl.deleteBuffer(pass.triangle)
        gl.deleteProgram(pass.program)
      }
    },
  }
}
