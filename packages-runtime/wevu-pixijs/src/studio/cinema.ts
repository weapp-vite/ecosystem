import type { DepthPass } from './light/resources'
import type { SkyRenderer, SkyScene } from './sky'
import { writeViewProjection } from '../3d/matrices'
import { createComposer } from './cinema/composer'
import { linearDepth } from './cinema/shaders'
import { createSurfaces, restoreBuffers, savedReadBuffer } from './cinema/surfaces'
import { checkShadowSize } from './light/pass'
import { createLightResources } from './light/resources'
import { createSkyRenderer } from './sky'

/** 半径与距离均为正数；强度可为零。按数组顺序执行，可重复组合。 */
export type CinemaPass
  /** 辉光：显示空间亮度阈值 0–1，半径单位为目标像素。 */
  = | { type: 'bloom', threshold: number, radius: number, strength: number }
    /** 屏幕空间快速近似抗锯齿。 */
    | { type: 'fxaa' }
    /** 景深：沿视线的焦距和达到最大模糊的离焦距离用场景单位，模糊半径用目标像素。 */
    | { type: 'dof', focus: number, range: number, radius: number }
    /** 屏幕空间环境遮蔽：邻域半径用场景单位。 */
    | { type: 'ssao', radius: number, strength: number }

/** 固定尺寸的场景目标，纹理由目标持有，原点在左下角，重建目标即可改变分辨率。 */
export interface CinemaTarget {
  readonly width: number
  readonly height: number
  /** 未加后处理的显示空间 RGBA8 颜色，双线性采样。 */
  readonly color: WebGLTexture
  /** 最近点采样 RGBA8，裁切后的实体写入深度，混合层不写入；眼空间距离为 1000 * (r + (g + b / 255) / 255)，背景为 1000。 */
  readonly depth: WebGLTexture
  /** 解析或全景环境均可搭配多灯，用同一相机生成颜色和线性深度。天空不写深度。 */
  capture: (scene: SkyScene) => void
  /** 向当前视口输出，目标不得与源纹理重叠；空数组输出原图，可重复处理同一帧。 */
  present: (passes: readonly CinemaPass[]) => void
  /** 几何或贴图内容改变后释放对应缓存，下一次采集时重新上传。 */
  release: SkyRenderer['release']
  /** 释放目标、渲染器、材质缓存和中间资源；不销毁上下文。 */
  dispose: () => void
}

/** 适用于 WebGL 1/2。独占绘制状态；采集和输出均归还帧缓冲与视口，包括异常路径。 */
export function createCinemaTarget(gl: WebGLRenderingContext, width: number, height: number, shadowSize?: number): CinemaTarget {
  if (shadowSize !== undefined) {
    checkShadowSize(gl, shadowSize)
  }
  const surfaces = createSurfaces(gl, width, height)
  let sky: SkyRenderer | undefined
  const resources = createLightResources(gl)
  const composer = createComposer(gl, width, height, surfaces.depth.texture)
  const view = new Float32Array(16)
  let depth: DepthPass | undefined
  let captured = false
  let disposed = false

  function drawDepth(scene: SkyScene) {
    depth ??= resources.createDepth(linearDepth)
    gl.bindFramebuffer(gl.FRAMEBUFFER, surfaces.depth.framebuffer)
    gl.clearColor(1, 0, 0, 1)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
    writeViewProjection(view, width / height, scene.camera)
    depth.draw(scene.meshes, view, false)
  }

  function draw(input: SkyScene | readonly CinemaPass[]) {
    if (disposed) {
      throw new Error('Cinema target is disposed')
    }
    const capture = 'meshes' in input
    if (!capture && !captured) {
      throw new Error('Capture a cinema scene before presenting')
    }
    const output = gl.getParameter(gl.FRAMEBUFFER_BINDING)
    const read = savedReadBuffer(gl)
    const viewport = gl.getParameter(gl.VIEWPORT) as Int32Array
    try {
      gl.disable(gl.STENCIL_TEST)
      gl.disable(gl.DITHER)
      gl.colorMask(true, true, true, true)
      if (capture) {
        captured = false
        gl.bindFramebuffer(gl.FRAMEBUFFER, surfaces.color.framebuffer)
        gl.viewport(0, 0, width, height)
        sky ??= createSkyRenderer(gl, { shadowSize })
        sky.render(input)
        drawDepth(input)
        captured = true
      }
      else {
        composer.present(surfaces.color.texture, input, output, viewport)
      }
    }
    finally {
      if (capture) {
        resources.endPass()
      }
      else {
        gl.disableVertexAttribArray(0)
      }
      restoreBuffers(gl, output, read)
      gl.viewport(viewport[0]!, viewport[1]!, viewport[2]!, viewport[3]!)
    }
  }

  function dispose() {
    if (disposed) {
      return
    }
    disposed = true
    sky?.dispose()
    resources.dispose()
    if (depth) {
      gl.deleteProgram(depth.program)
    }
    composer.dispose()
    surfaces.dispose()
  }

  return {
    width,
    height,
    color: surfaces.color.texture,
    depth: surfaces.depth.texture,
    capture: draw,
    present: draw,
    release(source) {
      sky?.release(source)
      resources.release(source)
    },
    dispose,
  }
}
