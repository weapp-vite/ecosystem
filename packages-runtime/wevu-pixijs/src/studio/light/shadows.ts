import type { PbrScene, PbrShadow, PbrVector } from '../light'
import type { AdvancedPbrRenderer, ShadowAtlas } from './advanced'
import type { ShadowTarget } from './resources'
import { FAR, FOCAL_LENGTH, NEAR } from '../../3d/matrices'
import { restoreBuffers, savedReadBuffer } from '../cinema/surfaces'
import { checkShadowSettings, createAdvancedPass } from './advanced'
import { invalidPbr, writeShadowProjection } from './geometry'
import { createShadowTarget } from './resources'
import { shadowLighting } from './shaders'

/** 主平行光的相机视锥分段。与该灯的普通正交阴影互斥。 */
export interface PbrCascades extends Pick<PbrShadow, 'bias' | 'filter'> {
  /** 2–4 段严格递增的眼空间终点，范围 (0.1, 1000]。 */
  splits: readonly number[]
  /** 每段末尾向下一段过渡的比例，范围 (0, 0.5]，默认 0.1；末段向无阴影过渡。 */
  blend?: number
  /** 沿光轴额外覆盖的世界距离，容纳视野外的遮挡物；默认每段包围球的半径。 */
  padding?: number
}

/** 全向点光源，辐射强度按距离平方反比衰减。 */
export interface PbrPointLight {
  position: PbrVector
  color: PbrVector
  /** 启用六面阴影。每面的光轴近平面和远平面默认 0.1、100，偏移量使用归一化投影深度。 */
  shadow?: Omit<Extract<PbrShadow, { light: 'spot' }>, 'light'>
}

export interface ShadowPbrScene extends PbrScene {
  cascades?: PbrCascades
  point?: PbrPointLight
}

export interface ShadowPbrRenderer extends AdvancedPbrRenderer {
  render: (scene: ShadowPbrScene) => void
}

// 按 ±X、±Y、±Z 排列，两个横向坐标循环置换。片元着色器用同一约定选面并还原透视深度。
function writeFace(out: Float32Array, face: number, position: PbrVector, near: number, far: number, scale: number) {
  const axis = face >> 1
  const sign = face % 2 ? -1 : 1
  const u = (axis + 1) % 3
  const v = (axis + 2) % 3
  const depth = (far + near) / (far - near)
  out.fill(0)
  out[4 * u] = scale
  out[4 * v + 1] = scale
  out[4 * axis + 2] = sign * depth
  out[4 * axis + 3] = sign
  out[12] = -position[u]! * scale
  out[13] = -position[v]! * scale
  out[15] = -position[axis]! * sign
  out[14] = out[15]! * depth - 2 * near * far / (far - near)
}

/** WebGL1 阴影图集。每格至少 8 像素，最多 4×3 格；无投影时释放附件。 */
export function createShadowPbrRenderer(gl: WebGLRenderingContext, shadowSize = 256): ShadowPbrRenderer {
  if (!Number.isInteger(shadowSize) || shadowSize < 8) {
    invalidPbr('Expected a PBR shadow tile of at least 8 pixels')
  }
  const limit = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), gl.getParameter(gl.MAX_RENDERBUFFER_SIZE))
  const ends = new Float32Array(4)
  const starts = new Float32Array(4)
  const clips = new Float32Array(64)
  const views = Array.from({ length: 4 }, (_, i) => clips.subarray(i * 16, i * 16 + 16))
  const face = new Float32Array(16)
  const center: [number, number, number] = [0, 0, 0]
  const slice = { light: 'directional' as const, center, radius: 1 }
  // 边缘外扩两像素，留给级联对齐和 3×3 PCF；点光每面也能采到邻面的真实遮挡物。
  const scale = 1 - 4 / shadowSize
  let columns = 0
  let rows = 0
  let target: ShadowTarget | undefined

  function dispose() {
    target?.dispose()
    target = undefined
  }

  function fit(scene: ShadowPbrScene, cascades: PbrCascades, view: Float32Array, aspect: number) {
    if (!scene.directional || scene.shadow?.light === 'directional' || scene.shadows?.some(s => s.light === 'directional')) {
      invalidPbr('Cascades require a directional light without a second directional shadow')
    }
    const { splits, blend = 0.1, padding } = cascades
    checkShadowSettings(cascades)
    if (splits.length < 2 || splits.length > 4 || !(blend > 0 && blend <= 0.5)
      || (padding !== undefined && !(padding >= 0 && Number.isFinite(Math.fround(padding))))) {
      invalidPbr('Invalid PBR cascade count, blend or padding')
    }
    const eye = scene.camera.position
    const tangent = Math.hypot(1, aspect) / FOCAL_LENGTH
    let previous = Math.fround(NEAR)
    for (let i = 0; i < splits.length; i++) {
      const far = splits[i]!
      ends[i] = far
      starts[i] = far - (far - previous) * blend
      if (!(far <= FAR && starts[i]! > previous && starts[i]! < ends[i]!)) {
        invalidPbr('Expected increasing cascade splits with distinct float32 transitions')
      }
      // 下一段从前一段的过渡起点开始，不在分界处裁掉另一半阴影。
      const near = i ? starts[i - 1]! : NEAR
      const middle = (near + far) / 2
      for (let j = 0; j < 3; j++) {
        center[j] = eye[j]! + view[4 * j + 3]! * middle
      }
      const radius = Math.hypot(far * tangent, far - middle) / scale
      slice.radius = radius
      const clip = views[i]!
      writeShadowProjection(clip, scene, slice)
      const depthScale = radius / (radius + (padding ?? radius))
      for (let j = 2; j < 16; j += 4) {
        clip[j] *= depthScale
      }
      for (let j = 12; j < 14; j++) {
        clip[j] = Math.round(clip[j]! * shadowSize / 2) * 2 / shadowSize
      }
      previous = ends[i]!
    }
  }

  const atlas: ShadowAtlas = {
    uniforms: ['uAtlasMap', 'uAtlas', 'uReceiveAtlas', 'uCascadeClip[0]', 'uSplitStart', 'uSplitEnd', 'uCascadeShadow', 'uPoint', 'uPointColor', 'uPointShadow'],
    shader: shadowLighting(),
    project(scene: ShadowPbrScene, viewport, view, depth, unit) {
      const { cascades, point } = scene
      const shadow = point?.shadow
      if (point) {
        for (let i = 0; i < 3; i++) {
          if (!Number.isFinite(point.position[i]) || !Number.isFinite(point.color[i]) || point.color[i]! < 0) {
            invalidPbr('Invalid PBR point light')
          }
        }
      }
      const near = shadow?.near ?? 0.1
      const far = shadow?.far ?? 100
      if (shadow) {
        checkShadowSettings(shadow)
        if (!(Math.fround(near) > 0 && Math.fround(near) < Math.fround(far) && Number.isFinite(Math.fround(far)))) {
          invalidPbr('Invalid point shadow near/far planes')
        }
      }
      ends.fill(0)
      if (cascades) {
        fit(scene, cascades, view, viewport[2]! / viewport[3]!)
      }
      const count = cascades?.splits.length ?? 0
      const tiles = count + (shadow ? 6 : 0)
      if (!tiles && !target) {
        return
      }
      const framebuffer = gl.getParameter(gl.FRAMEBUFFER_BINDING)
      if (target && framebuffer && (framebuffer === target.framebuffer
        || gl.getFramebufferAttachmentParameter(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.FRAMEBUFFER_ATTACHMENT_OBJECT_NAME) === target.map)) {
        invalidPbr('PBR shadow atlas feedback')
      }
      if (!tiles) {
        dispose()
        return
      }
      const width = Math.ceil(Math.sqrt(tiles))
      const height = Math.ceil(tiles / width)
      if (width * shadowSize > limit) {
        invalidPbr('PBR shadow atlas exceeds texture or renderbuffer size limit')
      }
      const read = savedReadBuffer(gl)
      try {
        if (columns !== width || rows !== height) {
          dispose()
          columns = width
          rows = height
        }
        if (!target) {
          gl.activeTexture(gl.TEXTURE0 + unit)
          target = createShadowTarget(gl, width * shadowSize, height * shadowSize)
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer)
        gl.clearColor(1, 1, 1, 1)
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
        const pass = depth()
        for (let i = 0; i < tiles; i++) {
          if (i >= count) {
            writeFace(face, i - count, point!.position, near, far, scale)
          }
          gl.viewport((i % width) * shadowSize, Math.floor(i / width) * shadowSize, shadowSize, shadowSize)
          pass.draw(scene.meshes, i < count ? views[i]! : face, true, target.map)
        }
      }
      finally {
        restoreBuffers(gl, framebuffer, read)
        gl.viewport(viewport[0]!, viewport[1]!, viewport[2]!, viewport[3]!)
      }
      gl.activeTexture(gl.TEXTURE0 + unit)
      gl.bindTexture(gl.TEXTURE_2D, target.map)
    },
    lights({ cascades, point }: ShadowPbrScene, u, unit) {
      gl.uniform1i(u.uAtlasMap!, target ? unit : 0)
      if (target) {
        gl.uniform4f(u.uAtlas!, columns, rows, 1 / shadowSize, cascades?.splits.length ?? 0)
      }
      gl.uniform4fv(u.uSplitEnd!, ends)
      if (cascades) {
        gl.uniform4fv(u.uSplitStart!, starts)
        gl.uniformMatrix4fv(u['uCascadeClip[0]']!, false, clips)
        gl.uniform2f(u.uCascadeShadow!, cascades.bias ?? 0.0015, cascades.filter === 'hard' ? -1 : 1)
      }
      if (point) {
        const { shadow } = point
        gl.uniform4f(u.uPoint!, ...point.position, shadow ? 2 : 1)
        gl.uniform3f(u.uPointColor!, ...point.color)
        if (shadow) {
          gl.uniform4f(u.uPointShadow!, shadow.near ?? 0.1, shadow.far ?? 100, shadow.bias ?? 0.0015, shadow.filter === 'hard' ? -1 : 1)
        }
      }
      else {
        gl.uniform4f(u.uPoint!, 0, 0, 0, 0)
      }
    },
    dispose,
  }
  return createAdvancedPass(gl, shadowSize, atlas)
}
