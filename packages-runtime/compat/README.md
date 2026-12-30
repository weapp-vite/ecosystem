# @weapp-vite/compat

面向 `weapp-vite` 的统一多生态兼容层，支持按 `target` 接入不同小程序框架生态：

- `target: 'taro'`（React 19 + `@weapp-vite/react`）：提供 `@tarojs/components`、`@tarojs/taro` 兼容层与 NutUI 按需导入重写；
- `target: 'uni'`（Vue / Wevu，Phase 0 实验骨架）：提供 `@dcloudio/uni-app` 别名映射与基于 `@weapp-core/api` 的多端 API 代理。

各生态运行时严格按子路径隔离：根入口 `@weapp-vite/compat` 仅导出 Vite 插件与公共类型，不会引入 React 或 Vue/Wevu 运行时。

## 安装

```sh
pnpm add @weapp-vite/compat
```

## Vite 插件配置

### Taro 生态

```ts
import { weappCompat } from '@weapp-vite/compat/vite'
import { defineConfig } from 'weapp-vite/config'

export default defineConfig({
  plugins: [
    weappCompat({
      target: 'taro',
      designWidth: 375, // NutUI React Taro 使用 375，默认 750
      nutui: true, // 自动将 @nutui/nutui-react-taro 具名导入改写为按需组件 + CSS
      strict: false,
    }),
  ],
})
```

> 同时保留 `taroCompat(options?)` 作为 `weappCompat({ target: 'taro', ...options })` 的便捷封装。

### uni-app 生态（Phase 0 实验骨架）

```ts
import { weappCompat } from '@weapp-vite/compat/vite'
import { defineConfig } from 'weapp-vite/config'

export default defineConfig({
  plugins: [
    weappCompat({
      target: 'uni',
      strict: false,
    }),
  ],
})
```

## 子路径导出

| 子路径 | 说明 |
| --- | --- |
| `@weapp-vite/compat` | 仅导出 `weappCompat`、`taroCompat`、`transformNutuiImports` 与公共类型（零运行时依赖） |
| `@weapp-vite/compat/vite` | Vite 插件入口（alias、define、NutUI 按需改写与不兼容依赖中文诊断） |
| `@weapp-vite/compat/taro` | `@tarojs/taro` 兼容运行时（基于 `@weapp-core/api`） |
| `@weapp-vite/compat/taro/components` | `@tarojs/components` 兼容组件与事件适配 |
| `@weapp-vite/compat/uni` | `@dcloudio/uni-app` 兼容层（生命周期转发至 `wevu` + 基于 `@weapp-core/api` 的 `uni` API 与 `installUniGlobal`） |

## 不兼容依赖诊断

- Taro 模式：
  - `@tarojs/runtime`、`@tarojs/react`：始终报错，提示直接使用 `react` 与 `@weapp-vite/react`；
  - `@tarojs/plugin-*`、`react-dom`：`strict: false` 时输出中文迁移警告，`strict: true` 时阻断构建。
- uni-app 模式：
  - `@dcloudio/uni-*`（除 `@dcloudio/uni-app` 外）：`strict: false` 时输出中文迁移警告，`strict: true` 时阻断构建。
