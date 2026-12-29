# @weapp-vite/taro-compat

面向 `weapp-vite` 的 Taro 生态兼容层，提供 `@tarojs/components`、`@tarojs/taro` 与 Vite 插件映射，帮助 React 小程序项目与 Taro 生态组件库（如 `@nutui/nutui-react-taro`）平滑接入 `weapp-vite`。

## 安装

```sh
pnpm add @weapp-vite/taro-compat
```

## Vite 插件配置

在 `vite.config.ts` 中启用 `taroCompat()`：

```ts
import { taroCompat } from '@weapp-vite/taro-compat/vite'
import { defineConfig } from 'weapp-vite/config'

export default defineConfig({
  plugins: [
    taroCompat({
      designWidth: 750, // 使用 NutUI React Taro 时可设为 375
      strict: false,
    }),
  ],
})
```

### 插件选项

| 选项 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `designWidth` | `number` | `750` | 设计稿宽度，注入 `__WEAPP_TARO_DESIGN_WIDTH__` 供 `pxTransform` 使用 |
| `deviceRatio` | `Record<number, number>` | - | 可选设备像素换算比例映射 |
| `strict` | `boolean` | `false` | 严格模式：`true` 时对 `@tarojs/plugin-*` 与 `react-dom` 导入直接报错 |
| `platform` | `string` | - | 可选平台覆盖值，注入 `__WEAPP_TARO_PLATFORM__` 供 `getEnv()` 读取 |
| `nutui` | `boolean \| { style?: 'css' \| 'scss' \| false }` | `false` | 开启 `@nutui/nutui-react-taro` 按需组件与样式重写，避免根桶文件遍历并显著减小 WXSS 体积 |

## 子路径导出

- `@weapp-vite/taro-compat`：聚合导出组件、Taro API 与 Vite 插件
- `@weapp-vite/taro-compat/components`：`@tarojs/components` 兼容组件与事件适配
- `@weapp-vite/taro-compat/taro`：`@tarojs/taro` 兼容运行时（基于 `@weapp-core/api`）
- `@weapp-vite/taro-compat/vite`：Vite alias、define 与不兼容依赖诊断插件

## 不兼容依赖诊断

- `@tarojs/runtime`、`@tarojs/react`：始终报错，提示直接使用 `react` 与 `@weapp-vite/react`
- `@tarojs/plugin-*`、`react-dom`：`strict: false` 时发出中文迁移警告，`strict: true` 时阻断构建
