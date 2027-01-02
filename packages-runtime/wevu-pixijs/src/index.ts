import type { CanvasTarget, OffscreenCanvasOptions } from './canvas'
import type { WeappCanvasQuery } from './canvasQuery'
import { sizeOffscreenCanvas, validBackingSize } from './canvas'
import { queryCanvas } from './canvasQuery'

// 运行时只使用静态 ESM 转发；构建工具和 WASM 文件不是运行时命名导出。
export * from './2d/index'
export * from './3d/index'
export * from './ai'
export { createAnimationSlot } from './animationSlot'

export type { AnimationSlot } from './animationSlot'
export type { AssetBundleOptions, LoadAssetBundle } from './assetBundles'
export * from './audio'
export type { CanvasTarget, OffscreenCanvasOptions } from './canvas'
export type { WeappCanvasQuery } from './canvasQuery'
export * from './codecs'
export * from './combat'
export { createCubicBezierEasing } from './cubicBezierEasing'
export * from './decoders'
export * from './devtools'
export * from './effects'
export * from './gameEntry'
export type { ImageCacheOptions } from './gameImages'
export { createSwipeGesture } from './gameSwipe'
export type { SwipeDirection, SwipeGesture, SwipeGestureOptions } from './gameSwipe'
export * from './gltf'
export type { PbrPointLight } from './gltf'
export { createKeyframeTrack, createVectorKeyframeTrack } from './keyframeTrack'

export interface WeappCanvasImage {
  width: number
  height: number
  src: string
  onload?: () => void
  onerror?: (error: unknown) => void
}

export interface WeappCanvasNode extends CanvasTarget {
  createImage: () => WeappCanvasImage
}

export interface WeappOffscreenCanvasOptions extends OffscreenCanvasOptions {
  /** 在自定义组件中传入当前组件实例，由微信关联该实例。 */
  compInst?: object
}

declare const wx: {
  createOffscreenCanvas?: (options: WeappOffscreenCanvasOptions) => WeappCanvasNode | undefined
  canIUse?: (schema: string) => boolean
} | undefined

/** 使用普通微信小程序的专用工厂（默认 2D）；不可用时不创建屏幕画布或探测上下文。 */
export function createWeappOffscreenCanvas(options?: WeappOffscreenCanvasOptions): WeappCanvasNode | undefined {
  const width = options?.width
  const height = options?.height
  if (!validBackingSize(width, height) || typeof wx === 'undefined' || !wx.createOffscreenCanvas) {
    return
  }
  try {
    // 旧基础库的同名方法只接受位置参数，并且只能创建 WebGL。
    if (wx.canIUse?.('createOffscreenCanvas.object.type') === false) {
      return
    }
    const canvas = wx.createOffscreenCanvas(options?.type === undefined ? { ...options, type: '2d' } : options)
    return canvas ? sizeOffscreenCanvas(canvas, width, height) : undefined
  }
  catch {
    return undefined
  }
}

export interface WeappCanvasSurface {
  node: WeappCanvasNode
  width: number
  height: number
}

/** 在页面 ready 后查询带有微信图片接口的画布；组件应传入已限定作用域的查询。 */
export async function getWeappCanvas(query: WeappCanvasQuery, selector: string): Promise<WeappCanvasSurface> {
  const { node, width, height } = await queryCanvas(query, selector)
  if (!('createImage' in node && typeof node.createImage === 'function')) {
    throw new Error(`Canvas ${selector} does not provide WeChat image creation`)
  }
  return { node: node as WeappCanvasNode, width, height }
}

export type { NumberKeyframe, VectorKeyframe } from './keyframeTrack'
export * from './landscape'
export * from './net'
export { createGraphicsPage, createGraphicsPageLite } from './page'
export type { GraphicsCanvasMeasurement, GraphicsPageHooks, GraphicsPageLiteOptions, GraphicsPageOptions, GraphicsSceneClock, PageRenderer, PageSceneLifecycle, SceneSize } from './page'
export type { GraphicsSceneAssets } from './pageAssets'
export type { CanvasPointerPosition, GraphicsCanvasTouch, GraphicsTouchBinding, GraphicsTouchEvent, GraphicsTouchOptions } from './pageInput'
export * from './physics'
export { createCharacterWorld3D } from './physics-ext/character'
export type { FollowCamera3D, FollowCameraOptions3D } from './physics-ext/followCamera'
export type { Walker3D, WalkerOptions3D } from './physics-ext/walk'
export * from './physicsAdvanced'
export * from './physicsExt'
export * from './physicsSpace'
export type { SpatialMaterial } from './physicsSpace'
export * from './physicsVehicle'
// 同名配置按用途区分，避免两个星号导出让该符号消失。
export type { WheelOptions3D } from './physicsVehicle'
export * from './physicsWasm'
export { animateProgress, loopProgress } from './progressAnimation'
export type { ProgressAnimationCue, ProgressAnimationOptions, ProgressLoopOptions } from './progressAnimation'
export * from './progression'
export * from './resources'
export * from './save'
export { createStepsEasing } from './stepsEasing'
export type { StepsPosition } from './stepsEasing'
export * from './story'
export * from './studio'
export type { CharacterOptions3D } from './studio'
export * from './studio/character'
export type { CharacterOptions3D as GltfCharacterOptions3D } from './studio/character'
export * from './studio/dragon'
export * from './studio/graphics'
export type { PbrPointLight as StudioPbrPointLight } from './studio/graphics'
export * from './studio/monitor'
export * from './studio/replay'
export * from './studio/rig'
export * from './studio/runtimeRig'

export * from './studio/simulation'
export type { WheelOptions3D as RaycastWheelOptions3D } from './studio/simulation'
export * from './studio/spatial'
export type { SpatialMaterial as SceneSpatialMaterial } from './studio/spatial'
export * from './studio/svg'
export * from './ui'
export * from './vfx'
export { getViewportContent } from './viewportContent'

export type { ViewportContentRect, ViewportContentSource } from './viewportContent'
export { useGraphicsPage, useGraphicsPageLite } from './wevu'
export * from './world'
