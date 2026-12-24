# Changeset 编写说明

用户可见的功能、运行时修复、构建行为或公开 API 变化需要 changeset；纯测试、文档和内部维护通常不需要。

每个 changeset 使用 `.changeset/*.md` 文件，文件开头直接写成对的 `---` 分隔线。frontmatter 中使用 `packages-runtime/*` 或 `apps/*` 中对应 `package.json` 的真实 `name`，不要使用目录路径或自行缩写。版本变更填写 `patch`、`minor` 或 `major`。

版本级别按当前包对用户的影响选择：兼容修复和兼容依赖更新使用 `patch`，向后兼容的新增能力使用 `minor`，破坏性变更通常使用 `major`。依赖自身升级 major 不自动意味着当前包也要 major；应检查公开 API、运行环境和可观察行为是否受影响。

```md
---
"@wevu/a2ui": patch
---

fix(a2ui): 修复组件首次挂载时的样式更新。
```

frontmatter 后的**首个非空行**必须是 Conventional 格式的中文摘要，描述用户能感知的结果：

```text
type(scope)!: 中文摘要
```

- `type` 允许 `feat`、`fix`、`perf`、`chore`、`docs`、`refactor`、`test`、`build`、`ci`、`style`、`revert`。
- `(scope)` 可省略；填写时不能为空，也不能包含空白或括号。
- `!` 可省略，用于标记破坏性变更，放在类型或 scope 后、冒号前。
- 冒号后至少保留一个空白，并填写非空摘要；不要把 Markdown 标题或列表标记放在摘要前。

提交前可用 `pnpm exec repo release plan --json` 预览版本计划。此 README 不作为待发布的 changeset 校验。
