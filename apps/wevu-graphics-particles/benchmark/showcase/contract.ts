export interface StudioFrame {
  /** 已换算为 384×288 的画布逻辑坐标。 */
  pick?: (x: number, y: number) => void
  /** 指定可连续拖动的模式，其他模式保留页面滚动。 */
  dragAction?: number
  reset?: () => void
  render: (time: number, action: number) => string
  dispose: () => void
}

/** 由页面统一管理时钟与画布，示例只负责一帧的更新与绘制。 */
export interface Showcase {
  title: string
  kind: 'webgl' | '2d'
  actions: readonly string[]
  create: (canvas: WechatMiniprogram.Canvas) => StudioFrame | Promise<StudioFrame>
}
