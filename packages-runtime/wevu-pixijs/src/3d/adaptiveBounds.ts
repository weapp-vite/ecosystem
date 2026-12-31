import type { PbrMesh } from '../studio/light'

// 纯平移挂件没有调色板或动态顶点，仍须在 LOD 查询前同步节点位置。
export const animatedTranslations = new WeakSet<PbrMesh>()
