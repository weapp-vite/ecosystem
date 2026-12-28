# Contributing

## 开发环境

本地 Node.js 使用 [`.node-version`](.node-version)；支持的 Node.js 范围和所用 pnpm 版本以根 [`package.json`](package.json) 为准。

CI 的 Node.js 支持线登记在 [`.github/ci-toolchain.json`](.github/ci-toolchain.json) 的 `node.support` 单表中，`minimum` 与 `preferred` 成对声明，最高一条的 `preferred` 必须与 `.node-version` 一致。两条支持线必须是相邻的偶数 LTS 主版本；Node.js 进入新的 LTS 时，同轮更新支持线表和 `.node-version`，否则 node-support 计划会因浮动主版本不符而失败。

### Node 版本选择器

`.github/actions/setup-node/selector.mjs` 是版本解析的唯一出口，只接受三类输入，其余一律抛错（避免拼写错误静默透传给 `actions/setup-node`）：

| 写法 | 解析结果 | 语义 |
| --- | --- | --- |
| `default` | `.node-version` 精确值 | 钉版本，仅用于需要与仓库声明基线严格一致的步骤 |
| `lts` / `lts/*` | `lts/*` | **浮动**，最新支持线 |
| `lts-1` / `lts/-1` | `lts/-1` | **浮动**，上一支持线 |
| 精确 semver | 原样 | 策略 minimum，或跨作业冻结的当轮解析结果 |

空串一律拒绝：三个调用方 action 的 `node-version` 都是必填、没有默认值。此前空串等价于 `default`，一旦某个表达式展开为空（矩阵缺键、output 未产出）就会静默钉到仓库基线，把配置错误伪装成一次正常的基线运行。

裸 major（`24` / `26`）与任何未知写法都会被拒绝：仓库没有调用点传裸 major，且钉 preferred 会让 `check-latest` 恒真，破坏「别名浮动、精确版本钉死」的分层。精确版本还必须落在已登记支持线内且不低于该线 `minimum`，否则同样拒绝（`lts`/`lts-1` 当轮解析出的主版本若不在表内，说明 LTS 已换代，应先更新 `node.support`）。

两条别名必须保持浮动：node-support 计划靠 `lts`/`lts-1` 当轮解析出的实际主版本与策略表比对来发现 LTS 换代，若在选择器里把别名钉回策略表，漂移探测会失效。

写法按调用点分类，由 `scripts/ci-node-minimum.test.ts` 双向守卫（两侧都必须真的被覆盖，避免守卫被悄悄架空）：

- **仓库 composite 与 reusable workflow**（`./.github/actions/setup-node`、`setup-node-pnpm`、`setup-frozen-job`，以及跨 checkout 的 `./driver/`、`./candidate/`、`.tmp/pr-driver/` 副本）统一写 `lts` / `lts-1`。
- **官方 `actions/setup-node@`** 不认 `lts-1`，只能用原生 `lts/*` / `lts/-1`（checkout 之前或上游自有的边界）。

`setup-node-pnpm` 用 `$GITHUB_ACTION_PATH/../setup-node/selector.mjs` 引用选择器，而不是 `uses: ./.github/actions/setup-node`：跨 checkout 的 driver 副本必须运行**该 action 自己所属 ref** 的选择器与策略表，而 `uses:` 解析的是运行时 workspace，会指到被测 ref 的实现，破坏可信 driver 边界。调整 `.github/actions` 目录结构时必须同步这条引用。

`declaredOnlyMajors` 只参与策略自检（`validateCiToolchain` 把它与根 `engines.node` 声明的 major 双向绑定，防止「声明兼容」与「CI 验证」静默漂移），选择器并不读它 —— 未登记 major 的精确版本被拒绝是支持线表的直接结果，与 `declaredOnlyMajors` 无关。低于策略 `minimum` 的精确版本同样拒绝。仓库内不存在历史基线豁免清单：需要固定版本时，要么用 `default`，要么在 `ci-toolchain.json` 里登记一条支持线。

## 核心仓子模块

`weapp-vite/` 是核心仓 [weapp-vite/weapp-vite](https://github.com/weapp-vite/weapp-vite) 的 git submodule，核心构建器、编译器、基础运行时与文档站点仍由核心仓维护。生态仓只维护可选周边包与配套示例，因此核心仓专项流程——TLA 并发模型验证、`verify:edit-sequence` 增量与完整处理等价校验、原生 watch 首轮边界、CI 报告上传范围与 Release CI 六阶段——以核心仓的 [CONTRIBUTING.md](weapp-vite/CONTRIBUTING.md) 为准，不在本仓重复维护。

更新子模块指针后需重新安装依赖并执行完整验证（见 [README](README.md#更新核心子模块)）：

```sh
git submodule update --remote weapp-vite
pnpm install --no-frozen-lockfile
pnpm typecheck && pnpm lint && pnpm test
```

## PR 合并

所有 PR（包括发布和依赖升级 PR）统一使用 Squash merge，在目标分支形成一个提交。仓库仅允许 Squash merge；PR 内可保留开发过程中的多个提交，合并提交信息沿用仓库当前默认设置。

通过 GitHub CLI 合并时显式指定 `--squash`：

```bash
gh pr merge <编号> --squash
```

## PR 验证

本地 `pnpm verify --mode quick` 检查当前工作区，包含暂存、未暂存及未跟踪文件。Git `pre-push` 使用原生引用输入执行 `verify:push`，按实际待推 SHA 和远端旧 SHA 选择 quick 检查；新分支使用主线共同祖先，基线对象缺失时保守扩大范围。存在未提交改动或推送其他提交时，在独立工作树中按候选锁文件安装依赖后验证，不借用当前工作区的依赖链接或改动。

提 PR 前若修改了 `.github/`、工作流或 CI 验证脚本，先依次运行 `pnpm check:pr-admission`、`pnpm test:pr-actions` 和 `pnpm verify --mode quick`。前两项核对线上准入结构与工作流契约，quick 验证候选提交自身；`pre-push` 仍会按实际引用再次执行适用检查。

macOS PR 检查由 [macOS runner 配置](.github/macos-runners.json) 与 [PR 准入审批](.github/pr-admission.json) 管理。PR CI 根据冻结 diff 的 macOS 路径策略按需调度，涉及 Darwin 原生扩展、macOS 专属运行时代码、平台依赖或 runner 配置时才启动 macOS lane。命中后，专用一次性 VM runner 只服务 allowlist 维护者从本仓库发起的 PR，其他 PR 使用 GitHub-hosted macOS 15，均作为必需 lane，离线时不自动切换或静默跳过。主线定时任务、Release 和手动平台验证继续保留 macOS 覆盖。

quick 运行本地静态检查、适用配置与生成契约、直接变更和相邻单测、包级源码类型检查；缺少可证明直接相关的存续单测时，将完整包测试明确留给 review / CI。`test:pure` 也遵守相同筛选，不因工具或 E2E 文件变更启动整包测试或 runtime suite。review 保留完整包测试、消费者、公开类型及受管 E2E 入口，CI 继续承担全部适用矩阵与汇总。

根贡献指南、README、许可证和代理约定运行适用的静态检查；生成的 `AGENTS.md` 及其规则输入继续运行 `agents:check`，public skill 合约文件与规则输入继续运行 `skills:check`。包文档、显式构建输入、锁文件、全局配置及未知输入保留各自验证归属。删除和重命名仍检查受影响路径，不按新文件名忽略原有影响。

PR CI 将仅含上述根政策文档或 skill 专属文件的改动路由到轻量任务：包内 `skills/`、`skills/` 正文（不含被生成器和单测引用的 `skills/scripts/` 代码）、skill 校验输入、发布说明和官网 skill 文档，以及同轮 `skills/` 变更所属包的 `package.json`。轻量任务只 lint 冻结路径并运行适用的 `agents:check`、`skills:check`、发布说明门禁和 `seo:quality:strict`，其余矩阵全部跳过。混入其他源码、变更清单被截断或基准 PR 仍走完整选择；skill 专属 PR 因此不会验证官网构建和部署。

### 新增或调整 Skill

按 [Skills 指南](website/guide/skills.md) 补齐技能正文、触发回归用例、`maintainers/skillValidation/cases.json`、changeset 与速查表；随后运行 `pnpm agents:generate` 刷新随依赖安装表，再运行 `pnpm skills:check`。仅含 skill 内容与相关文档的 PR 会走轻量检查。

同一候选提交、比较基线、工具链、环境和验证策略的推送重试，可以复用本地全部适用 quick 任务成功的精确回执。回执不替代 CI、公开类型、消费者或 runtime 验收。每轮 PR 提交仍须通过原生 CI 审批，完成本轮全部适用检查及其后置汇总；本地 quick 的 `partial` 表示仍有后续验收，不能宣称 PR 已完成验证。不要使用 `--no-verify` 或通用跳过开关作为提速方式。

### 文档与测试审查

- 文档改动先确定正文归属。根 README 保留项目入口和最小示例，官网负责完整公开操作说明；若包 README 已承载某项能力的完整契约，以包 README 为准，官网维护公开入口、集成示例与摘要；随包文档覆盖对应版本的离线用法，仓库规则和技能分别维护必读约束与操作流程。已有正文直接更新，其他入口按需要更新摘要或链接。
- 新增或改写用例时，在 PR 中说明它保护的可观察行为、哪种回归会让它失败，以及现有哪条用例可以扩展或为何需要新增。优先验证生产调用边界，避免为测试单独扩展生产接口。Bug 修复应核对同一用例能否在修复前按预期失败、修复后通过，无法验证时记录缺口。
- 合并或移除用例时，在 PR 中指明保留下来的测试及其覆盖的失败场景。单测、类型契约、headless 与真实 IDE 各自需要的证据继续由对应入口验证。

## 依赖升级

工作区依赖升级统一使用：

```bash
pnpm deps:up
```

该命令会完成依赖更新、锁文件整理、catalog/模板同步和 changeset 生成。普通安装只恢复依赖，不会改写受 Git 跟踪的 manifest 或生成 catalog：

```bash
pnpm i
```

如果直接执行 `pnpm up` 后看到 catalog 同步提示，请改用 `pnpm deps:up` 或显式运行 `pnpm run catalog:sync:workspace`。

## 发布变更说明

每份 `.changeset/*.md` 只记录一个变更类别，frontmatter 保留受影响包的真实名称及所需 bump。正文首个非空行必须使用 Conventional 类型并包含中文摘要，例如 `feat(vite): 增加标准插件入口`、`fix(runtime): 修复首次挂载`、`perf(compiler): 减少重复分析` 或 `chore(deps): 更新构建依赖`；允许 scope 和破坏性标记 `!`，也支持 `docs`、`refactor`、`test`、`build`、`ci`、`style`、`revert`。后续段落保留具体行为、边界及迁移说明。

整理待发布 intent 时按主题与类别合并，功能、修复、性能和维护分别记录；保留每项原有的包归属，同一包合并后使用最高 bump。明确的正文类型是 Release 分类依据，优先于整理提交的类型与正文关键字，避免一次 `chore` 整理提交把功能、修复或性能说明改归维护。自动 catalog 和依赖升级记录使用 `chore(deps)`。提交前运行 `pnpm check:changeset:frontmatter` 检查首行格式与包名。

## 发布周边包

周边包通过各自 `package.json` 的 `publishConfig` 发布到 npm。发布前必须确认 `weapp-vite/` 子模块指针已更新、`pnpm check:packages` 通过，并完成上述完整验证及打包检查。自动化发布配置见 [`repoctl.config.ts`](repoctl.config.ts) 与 [`.github/workflows/release.yml`](.github/workflows/release.yml)；`repoctl` 六阶段与质量门禁的细则以核心仓的 [CONTRIBUTING.md](weapp-vite/CONTRIBUTING.md) 为准。

## Git 索引锁

提交时报 `.git/index.lock` 时，先检查是否仍有 Git 进程：

```bash
pnpm git:index-lock:doctor
```

只有确认没有活动 Git 进程且锁文件已超过安全时间阈值后，才使用：

```bash
pnpm git:index-lock:clean
```

工具不会自动删除活动中的索引锁。
