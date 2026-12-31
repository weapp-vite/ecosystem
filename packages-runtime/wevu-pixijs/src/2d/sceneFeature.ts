import type { Image2D, Node2D } from './index'

/** 每次同步接收一个局部凸多边形。顶点排列为 x、y、u、v；偏移和长度按元素计。 */
export type SceneEmit2D = (source: Image2D | string, vertices: ArrayLike<number>, offset?: number, length?: number) => void

/** 实例归单个场景所有。节点内容改变时重建局部几何，世界变换和混合由渲染队列处理。 */
export interface SceneFeature2D {
  build: (node: Node2D, emit: SceneEmit2D) => boolean
  begin?: () => void
  reset?: () => void
  dispose?: () => void
}
