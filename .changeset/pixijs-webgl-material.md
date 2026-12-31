---
'@wevu/pixijs': minor
---

feat(pixijs): 增加按需 WebGL 合批、骨骼动画、材质光照与物理模拟

2D 场景树可复用到 WebGL，支持静态缓存、增量提交、自定义滤镜和粒子实例化。3D 支持 glTF / GLB、骨骼动画、PBR、双灯阴影、几何 LOD 与后处理。新增图形工作台、素材优化命令和物理诊断工具。

保留原有 Canvas 2D、无光照渲染与 TypeScript 物理路径。WASM 由应用显式加载，依赖宿主提供的能力；运行时不引入 PixiJS 或 Three.js。
