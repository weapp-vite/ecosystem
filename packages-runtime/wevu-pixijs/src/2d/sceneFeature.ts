import type { Image2D, Node2D } from './index'

/** 每次同步接收一个局部凸多边形。顶点排列为 x、y、u、v；偏移和长度按元素计。 */
export type SceneEmit2D = (source: Image2D | string, vertices: ArrayLike<number>, offset?: number, length?: number) => void

// 仅在收集阶段使用；图集已放弃旧页，需在提交 GPU 前重建所有引用这些页的几何。
export class RepackScene extends RangeError {}

/** 实例归单个场景所有。节点内容改变时重建局部几何，世界变换和混合由渲染队列处理。 */
export interface SceneFeature2D {
  build: (node: Node2D, emit: SceneEmit2D) => boolean
  /** 收集开始时提供源图字节上限。分配受阻时可查询其它节点是否仍持有该图；返回 false 允许回收其存储。 */
  begin?: (retained?: (image: Image2D) => boolean, textureBytes?: number) => void
  /** 成功提交后检查仍在使用的源图，包括被裁剪的缓存几何。 */
  end?: (used: (image: Image2D) => boolean) => void
  /** 帧间内存告警；只回收闲置数据。 */
  memoryPressure?: () => void
  reset?: () => void
  dispose?: () => void
}
