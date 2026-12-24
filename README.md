# weapp-vite ecosystem

本仓库维护 [weapp-vite](https://github.com/weapp-vite/weapp-vite) 的可选周边包和配套示例。核心构建器、编译器、基础运行时及文档站点仍由主仓维护。

## 仓库内容

### 周边包

| 包 | 目录 | 说明 |
| --- | --- | --- |
| `@wevu/a2ui` | [`packages-runtime/a2ui`](./packages-runtime/a2ui) | A2UI v1.0 小程序渲染适配层 |
| `@wevu/bloub` | [`packages-runtime/bloub`](./packages-runtime/bloub) | Bloub 动态头像组件 |
| `@wevu/echarts` | [`packages-runtime/echarts`](./packages-runtime/echarts) | Apache ECharts 小程序与 Web 组件 |
| `@wevu/json-render` | [`packages-runtime/json-render`](./packages-runtime/json-render) | json-render 小程序适配层 |
| `@wevu/json-render-components` | [`packages-runtime/json-render-components`](./packages-runtime/json-render-components) | json-render 预编译组件资源包 |
| `@wevu/hooks` | [`packages-runtime/wevu-hooks`](./packages-runtime/wevu-hooks) | Wevu 响应式状态 hooks |
| `@wevu/pixijs` | [`packages-runtime/wevu-pixijs`](./packages-runtime/wevu-pixijs) | 小游戏与交互图形库 |

`apps/` 下保留对应示例应用，`e2e/` 下保留这些包和应用的集成测试。

### 核心仓子模块

`weapp-vite/` 是核心仓的 git submodule。根 workspace 同时纳入子模块包，周边包直接使用子模块中的 `wevu`、`weapp-vite` 等源码完成构建、类型检查和联调；子模块内的完整测试由核心仓 CI 负责。

## 开发

环境要求见根 `package.json` 的 `engines`，包管理器使用仓库声明的 pnpm 版本。

```sh
git clone --recurse-submodules https://github.com/weapp-vite/ecosystem.git
# 已有工作区时
git submodule update --init

pnpm install
pnpm build
```

常用验证命令：

```sh
pnpm typecheck
pnpm lint
pnpm test
pnpm test:types
pnpm e2e:ci
pnpm check:packages
```

部分示例应用需要先生成小程序类型配置，例如：

```sh
pnpm --filter wevu-a2ui-demo --filter wevu-comprehensive-demo --filter wevu-json-render-demo --filter wevu-vue-demo exec wv prepare
```

### 更新核心子模块

生态包依赖核心仓 API，更新子模块指针后需要重新安装依赖并执行完整验证：

```sh
git submodule update --remote weapp-vite
pnpm install --no-frozen-lockfile
pnpm typecheck && pnpm lint && pnpm test
```

## 发布

周边包通过各自 `package.json` 的 `publishConfig` 发布到 npm。发布前必须确认子模块指针已更新、`pnpm check:packages` 通过，并完成上述完整验证及打包检查。

## 相关链接

- 核心仓：[weapp-vite/weapp-vite](https://github.com/weapp-vite/weapp-vite)
- 文档：[vite.weapp.dev](https://vite.weapp.dev)
- Issue：[weapp-vite/ecosystem issues](https://github.com/weapp-vite/ecosystem/issues)
