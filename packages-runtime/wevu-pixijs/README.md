# @wevu/pixijs

用于制作小游戏和交互图形的独立库。玩法代码对接画布、输入、帧循环和素材服务；启动入口连接小游戏原生宿主或 H5。场景组织参考 [PixiJS](https://pixijs.com/8.x/examples)，不是 PixiJS 的移植或 API 兼容层。

游戏运行时统一从 **`@wevu/pixijs`** 命名导入，无需记忆功能子路径。只需要用到的函数和类型，不要用 `import *` 保留整个命名空间。

```ts
import type { WheelOptions3D } from '@wevu/pixijs'
import { createCharacterWorld3D, createRenderer2D, createVehicleWorld3D } from '@wevu/pixijs'
```

| 领域 | 常用 API |
| --- | --- |
| 小程序页面 | `useGraphicsPage`、`createGraphicsPage` |
| 2D 与特效 | `createRenderer2D`、`createSpritePipeline2D` |
| 3D 与物理 | `createScene3D`、`createExtendedWorld3D`、`createAdvancedWorld3D`、`createVehicleWorld3D` |
| 场景与玩法 | `createGameLevel`、`createSceneManager`、`createGameUI` |
| 小游戏启动 | `startMiniGame`、`startDouyinGame`、`startAlipayGame`、`startBaiduGame`、`startJdGame`、`startXiaohongshuGame`、`startWebGame` |

根入口使用项目的 `wevu` 运行时。ESM 构建支持按需裁剪；无 `wevu` 的独立宿主和 Worker 仍可选择已有的专用入口。`.wasm?init` 等资源和构建期 CLI 仍按原路径加载。同名类型中，`WheelOptions3D` 用于车辆，`RaycastWheelOptions3D` 用于独立射线轮；`CharacterOptions3D` 用于运动控制，`GltfCharacterOptions3D` 用于模型动画；`SpatialMaterial` 与 `SceneSpatialMaterial` 分别为物理和场景材质，`PbrPointLight` 与 `StudioPbrPointLight` 分别用于 glTF 和工作台。

## 关卡工坊、场景栈与地图寻路

从 `@wevu/pixijs` 按需导入，不要求使用编辑器或 WebGL。构建 `@wevu/pixijs` 后，在 `apps/wevu-graphics-particles` 执行 `pnpm build:world`，用微信开发者工具打开 `dist/benchmark`。完整工作台的「关卡工坊」也可以进入。

在画布上拖动模型，松手吸附到格心。用「模型 → 存为预制件」保存当前实例的模型、碰撞、动画和事件默认值，再点模板、点地图放置副本。编辑实例不会同步修改其他副本。「项目」可以导入关卡 JSON、导入地图的可走区域、或把三维场景编辑器导出的 `SpatialScene` 作为模型，替换选中项。模型的 Y 轴朝上，原点是格心地面，1 单位等于 1 格。地形画笔的一次连续笔划可以整笔撤销。

点「试玩」会加载独立副本。在示例中，点木闸开路，点右上角驿站自动寻路，途经星晶会触发收集。试完返回，地图和物件不变。点「项目 → 导出 JSON」，将复制的内容保存为 `level.json`，使用和 `benchmark/world/play.vue` 相同的入口：

```ts
import { createGameLevel, createLevelView, createPbrRenderer, createSceneManager } from '@wevu/pixijs'
import level from './level.json'

const scenes = createSceneManager()
const game = createGameLevel(level, ({ name, id }) => console.log(name, id))
const view = createLevelView(gl.drawingBufferWidth, gl.drawingBufferHeight)
const renderer = createPbrRenderer(gl)
scenes.push(game)
game.tap('lock') // 示例关卡中的闸门
game.moveTo({ x: 9, y: 1 })
// 放在项目已有帧循环内，deltaSeconds 的单位是秒。
scenes.update(deltaSeconds)
renderer.render(view.sample(game))
// 离开页面时依次调用 scenes.dispose()、renderer.dispose()。
```

- 场景栈只更新栈顶；`push` 暂停下层，`pop` 退出销毁顶层并恢复下层，`replace` 切换当前场景。`createEntityWorld<C>()` 可单独用于任意组件表；`createPrefab<C>(() => ({ ... }))` 每次生成新组件，覆盖按组件整项替换，需共享的只读资源可以放在工厂外。用 `world.addSystem((world, seconds) => { ... })` 注册系统，`world.query('position', 'speed')` 只遍历含指定组件的实体。
- `readTiledMap(json)` 支持未翻转的有限正交或等距 JSON 数组瓦片层，`collision` / `碰撞` 层用于阻挡；`readLdtkMap(json, levelId)` 读取内嵌关卡，IntGrid 非零格为阻挡。不读取外部图集、外置关卡或压缩块。`layers` 保留绘制顺序，空格索引为 -1；`projectTile` / `unprojectTile` 转换格坐标与像素。工坊保留图层顺序、格子、图集标识、显隐、透明度和通行代价，外部贴图需要项目自行提供。
- 在「项目」切换 Tiled 港湾或 LDtk 礁岛。粘贴地图后默认保留原场景的实例；地图太小时可选「仅保留主角」，主角将放到首个可走格。「地图」用上一层、下一层切换通行和可见层。画笔、擦除、显隐、新建图层和视图切换都支持撤销。红叉标记通行层中的障碍，隐藏美术不会移除障碍。导出后试玩沿用相同的投影与图层。未包含 `map` 的旧关卡保留原透视视图。
- `editor.importMap(readTiledMap(data))` 或 `editor.importMap(readLdtkMap(data, 'Reef'))` 导入地图，`editor.paintTiles(index, cells, id)` 修改指定层（-1 为擦除），`editor.paint(cells, cost)` 单独设置通行。`editor.setLayerVisible(index, false)` 隐藏图层。工坊最多 16 个可见层，图层网格与关卡同尺寸。示例图集按编号循环显示八款瓦片，不会下载外部图片。
- 可给 `createLevelView(width, height, resolveTile)` 传 `(id, layer, index) => ({ material, uv })`，`material` 是 PBR 材质，`uv` 是归一化的 `[左, 上, 右, 下]`。Tiled 使用 `gid - 1`，LDtk 使用 `layer.tilesetUid` 和 `t`。等距图取贴图区域四边中点组成的菱形。图集由项目持有，使用示例见 `benchmark/world/islands.ts`。`view.sample(game)` 后，`view.ground(x, y)` 返回以格心为整数的连续坐标，两个轴分别取整后检查边界。
- `createNavigationGrid(columns, rows, costs)` 使用行优先代价，0 阻挡，正数为进入代价。`grid.findPath(start, goal, { diagonal: true })` 允许斜行但不穿墙角。`createPathAgent(grid, start, speed)` 按每秒格数四向移动，`moveTo` 选目标，`advance(seconds)` 推进；`grid.setCost` 后下次推进重算，包括不可达的目标。代价只影响选路，不改变速度。
- `wevu-level` v1 工坊关卡每轴最多 64 格，最多 64 个预制件、256 个实例，JSON 最多 1 Mi 个 UTF-16 码元。角色按格心判定，盒体用奇数格宽高，圆形按半径覆盖格心；这是导航阻挡与触发区，不是连续刚体模拟。事件为点击、进入或抵达，可通知项目、播放所选动画、收集实例或打开障碍。`name` 只是业务标识，不执行代码。

## 游戏 UI 与虚拟背包

`@wevu/pixijs/ui` 复用 `@wevu/pixijs/2d` 的容器、裁剪和拾取，不需要 DOM 或独立 npm 包。构建本包后，在 `apps/wevu-graphics-particles` 执行 `pnpm build:ui`，微信开发者工具导入 `dist/benchmark`，也可以从工作台点「游戏背包」。

```ts
import { createGameUI, createVirtualList } from '@wevu/pixijs'

const ui = createGameUI({ width: 360, height: 560 })
renderer.stage.addChild(ui.root)
const list = createVirtualList(ui.content, { x: 0, y: 64, width: 360, height: 360 }, {
  count: 10000,
  rowHeight: 48,
  create(parent, scroll) {
    let current = 0
    const row = ui.button(parent, { x: 0, y: 0, width: 360, height: 44 }, {
      scroll,
      onPress: () => console.log('选择', current),
    })
    return {
      bind(index, width) {
        current = index
        row.label.text = `道具 ${index + 1}`
        row.setFrame({ x: 0, y: 0, width, height: 44 })
      },
      dispose: row.dispose,
    }
  },
})
const detach = ui.attachScroll(list.scroll)
// 将触摸序列转为画布逻辑坐标，不要乘 DPR。处理后调用 renderer.render()。
ui.pointer('start', 80, 90, 1)
ui.pointer('end', 80, 90, 1)
// 场景卸载时依次调用 detach()、list.dispose()、ui.dispose()，再移除 ui.root。
```

- `layoutUI(frame, tree)` 按行列、间距、内边距、对齐和 `grow` 分配空间。`apply` 回调收到同一图层的绝对逻辑坐标，可直接传控件的 `setFrame`。调整窗口时重新布局并调用 `ui.resize`。`ui.button` 可修改 `label`，通过 `setDisabled` 禁止点击。
- `createScrollView` 创建纵向裁剪容器。使用 `ui.attachScroll(scroll)` 注册空白区域，子按钮传入 `scroll`。滑动越过阈值会取消点击；`ui.cancel()` 释放捕获。`ui.wheel` 支持滚轮。定高列表用 `list.scrollToIndex(i, 'center')` 定位；数据变化时用 `setCount` 更新数量、`refresh()` 重新绑定。`bind` 应覆盖旧内容和操作目标，不能把首次索引捕获进回调。
- `ui.input` 提供单行输入；`input.focus()` 打开 `createGameUI({ width, height, keyboard })` 传入的宿主。微信小游戏使用 `createWeChatKeyboard(wx)`；普通小程序用原生 `<input>` 将整段文本转给 `session.change`、`confirm` 和 `close`，例见 `benchmark/ui/index.vue`。不接宿主可用 `input.field.insert`、`backspace` 和 `submit` 自建键盘。按 Unicode 码点计数，光标选区与输入法由宿主处理。
- `ui.modal(frame, { dismissOnBackdrop: true })` 返回带遮罩的栈顶弹窗，内容挂到 `dialog.content`。仅顶层响应交互，关闭时恢复仍可用的上一输入焦点。暂停或隐藏页面时调用 `ui.cancel()` 和 `ui.blur()`，避免后台继续接收手势和输入。

## 行为树、导航网格与巡逻守卫
在 `apps/wevu-graphics-particles` 执行 `pnpm build:patrol`，用开发者工具导入 `dist/benchmark`。或在关卡工坊点「AI 巡逻」。灯塔夜巡中，点地面行走，点驿站自动前往。点「现身」让附近守卫追击，隐身后它们只会前往最后目击点，然后回到离队位置继续巡逻。「投放信标」后点可走格，可吸引视线内尚未锁定目标的守卫 4 秒。点「导航网格」查看可走区域，再开闸观察变化。

```ts
import { createNavMesh, createPatrolSystem } from '@wevu/pixijs'

const mesh = createNavMesh(8, 6) // 格心用整数表示，角色可以停在连续坐标
const guards = createPatrolSystem(mesh, [{
  id: 'A',
  team: 'watch',
  speed: 1,
  chaseSpeed: 2,
  sight: 3,
  waypoints: [{ x: 1, y: 1 }, { x: 6, y: 1 }],
}])
const player = { id: 'hero', team: 'courier', position: { x: 2, y: 3 }, active: true }
mesh.setBlocked(3, 1, true) // 切换通行状态后自动重算路线
// 每次更新传入当前目标；用 guards.units 读取位置、速度、状态和锁定目标。
guards.update(1 / 30, [player])
// 页面卸载时调用 guards.dispose()。
```

- `createNavMesh(columns, rows, costs)` 将可走格合并为矩形，通过共享边连接区域。`findPath(from, to, radius)` 按区域跳数寻找通路并简化可直达线段，不保证几何最短路。`lineClear` 检测整段扫掠圆盘，接触墙角或边界也视为阻挡。0 表示墙，正数都可通行；要优先走低代价地形，继续用 `createNavigationGrid`。这是网格生成的平面导航网格，不是任意三维模型烘焙。
- `createBehaviorTree<C>(definition)` 支持条件、动作、等待、带进度的顺序、优先选择和逐帧守卫。动作返回 `running`、`success` 或 `failure`。每个角色创建独立树，可共享定义；守卫失效、上层抢占或 `reset()` 时会中断仍在运行的动作，调用其 `abort`。
- `selectTarget(self, candidates, { range, visible, currentId, retainRange })` 排除自身、队友和非活跃对象。先保留仍在视野内且未超过保持半径的目标，否则取最近可见目标，等距按 ID 排序。`createPatrolSystem` 使用全向视线和障碍遮挡，移动速度单位为格/秒，守卫半径应大于 0 且不超过 0.4。每次更新接收 0–1 秒；请在切后台时暂停时钟。动态关门前先确保门内无人。
- `createCrowd({ lineClear: mesh.lineClear })` 可单独使用。每步填写每个角色的 `preferred` 期望速度，`step(agents, seconds)` 同步更新 `position` 和 `velocity`，单步最多 0.1 秒。固定障碍设 `maxSpeed: 0`。局部避让不会传送或穿墙，狭窄通道拥堵可能停下，不保证任意人群都能解堵。

## 可选的 WASM 刚体世界

在微信独立分包内引入初始化器和物理入口。普通 JS 入口不会加载二进制，使用预编译包无需安装 Rust。
```ts
import { createPhysicsWasmLoader, createWasmRigidWorld2D } from '@wevu/pixijs'
import init from '@wevu/pixijs/physics.wasm?init'

// 将 .wasm.br 复制到独立分包的实际路径；没有压缩包时仅传 () => init({})。
const load = createPhysicsWasmLoader(
  () => WXWebAssembly.instantiate('/kernel/generated/physics.wasm.br', {}),
  () => init({}),
)
const world = await createWasmRigidWorld2D({ load, solver: 'sequential', gravityY: 90, cellSize: 9 })
const ball = world.add({ shape: 'circle', radius: 3, x: 60, y: 30 })
world.advance(1 / 60)
console.log(world.backend, ball.y)
```

每个世界需要新实例，线性内存 1920 KiB。加载器在首选源抛错或超时后尝试备用源，第三个参数是每次尝试的超时毫秒数（默认 5000）。超时不会取消宿主正在执行的加载。`load` 加载失败或接口不兼容时使用 TS Grid，原因见 `fallbackReason`；严格测试传 `fallback: false`。使用 Brotli 时把 `@wevu/pixijs/physics.wasm.br` 复制到分包，通过 `WXWebAssembly.instantiate` 加载实际路径。每个世界最多 5004 个物体和 5004 个关节。订阅事件后每步最多记录 65536 次接触（含重复求解），回调在求解后派发。步进失败不会切换后端或迁移现场，需 `clear()` 后重建场景。

可选用同入口的 `const budget = createPhysicsFrameBudget(1 / 60, 0.25)`，在每帧调用 `world.advance(budget.take(elapsedSeconds))`。此设置每帧最多交给世界 1/60 秒，最多积压 250 ms。`budget.debtSeconds` 是待补时间，`budget.droppedSeconds` 是累计丢弃时间，重新开始时调用 `budget.reset()`。持续过载会减慢模拟，不能只用显示帧率判断物理是否实时。不使用预算时仍沿用原固定步策略。

`solver` 默认使用 `'classic'`。实验选项 `'sequential'` 首轮建立接触约束，迭代求解速度和位置，最后重新检测新增接触。两种算法的轨迹可能不同。有关节、连续碰撞弹体、休眠、接触监听或单步超过 5004 条实体接触约束时，当前步改用 WASM 常规求解。若初始化时回退到 TS Grid，则整个世界都不执行 SI。`world.sequentialSteps` 表示最近一次 `advance()` 真正使用顺序冲量的步数，TS 后端始终为 0。

顺序冲量模式对恒定重力使用首末平均速度计算位移，读取速度时仍是整步末值。仅当回弹阈值为零、接触完全弹性且无摩擦时，静态面的位置修正会按局部重力做功调整法向速度，偏心盒接触还可能消耗部分转动能。不缩放全场速度，不保证任意场景严格守恒。

### 微信物理耐久测试
使用预编译资源，在仓库根目录运行（无需 Rust）：

```sh
pnpm --filter @wevu/pixijs build
pnpm --filter wevu-graphics-particles build:wasm
```

把微信开发者工具的 `miniprogramRoot` 指向示例的 `dist/wasm-lab/`。扫码后保持前台约 5 分 18 秒，结束点「复制结果」。先核验堆叠、摩擦、弹性、挤压和四类回退，再跑 2000 体前测、3000 体连续五分钟、2000 体回落。每段预热两秒，中途切后台则重测当前段。两档物体尺寸分别为 6px 和 4px，不能直接按数量推算同密度性能。

每分钟记录实际 Hz、慢帧、丢时、接触数、相对建场的机械能变化和内存告警。首末分钟耗时变化不能单独证明热降频；线性内存不是进程总内存。CI 交错比较 Node 上的单步中位耗时，不能替代真机测试。

## 旋转刚体、触发区与约束
需要碰撞事件或旋转时从 `@wevu/pixijs/physics` 按需导入。这个入口不要求画布；只需平移和高密度批绘时仍可使用 `/2d` 的轻量世界。

同尺寸旋转刚体较多时，可换用同入口的 `createGridRigidWorld2D({ cellSize: 9 })`。格宽按常见物体的对角线选择，例如 6 × 6 方块用 9。旋转后的包围盒跨越超过两行或两列时单独检测；长墙很多或尺寸差异很大时优先保留 `createRigidWorld2D`。网格也用于 `raycast`，同距离命中按添加顺序选择。两种索引的多体求解顺序和候选对统计可能不同。

数量经常变化时可用 `createAdaptiveRigidWorld2D({ cellSize: 9, gridThreshold: 256 })`。包含静态体在内的数量达到阈值才切换到网格，`strategy()` 返回当前碰撞策略 `scan` 或 `grid`，射线始终走网格。全部物体休眠且接触稳定后，复用已有接触关系；移动、删除、过滤变化和唤醒会重新计算。

`createCachedRigidWorld2D({ cellSize: 9, padding: 1.35 })` 适合在同一物理步中多次求解的场景。每侧扩张距离默认是格宽的 15%。物体移出扩张范围时会补检邻居；过小的边距会增加补检，过大的边距会增加候选。存在关节或候选存储达到上限时回退到逐轮网格。不同求解顺序可能产生不同多体轨迹，建议按实际负载对照，不默认替换原网格。

`world.cache` 从创建或 `clear()` 开始累计 `builds`（建表次数）、`reuses`（复用轮数）、`skipped`（已收敛的物体对）、`manifolds`（复用接触面次数）、`repairs`（补检物体次数）、`fallbacks`（回退轮数）。后续位置或速度变化会让受影响的物体对重新参与求解。

诊断时单独使用 `createProfiledRigidWorld2D({ cellSize: 9, now: Date.now })`。普通 `advance()` 不采样；每次 `profileStep()` **会推进一个固定步**，随后用副本回放各轮离散接触。`passes` 按轮次累计执行次数、候选、接触、位置修正、冲量和大物体数。`gridMs` 含候选遍历与修正重放，`narrowMs` 是加入窄阶段后的耗时差，`responseMs` 是接触响应回放耗时。用各轮 `runs` 求平均；毫秒时钟下差分可能为负，三项不能直接相加当作实际帧耗时。`clear()` 清空统计和场景。

```ts
import { createRigidWorld2D } from '@wevu/pixijs'

const world = createRigidWorld2D({
  gravityY: 460,
  sleep: true,
  onContact(phase, a, b) {
    if (phase === 'begin' && (a.sensor || b.sensor)) {
      console.log('进入触发区')
    }
  },
})
world.add({ shape: 'box', x: 160, y: 160, width: 320, height: 4, mass: 0, sensor: true })
world.add({ shape: 'box', x: 160, y: 310, width: 320, height: 20, mass: 0 })
const ball = world.add({ shape: 'circle', x: 80, y: 20, radius: 6, bullet: true })
world.impulse(ball, 20, 0, { x: 80, y: 23 })
world.advance(1 / 60)
```

- 坐标以质心为原点，`angle` 用弧度，`angularVelocity` 用弧度/秒。`fixedRotation` 锁定旋转；`impulse` 的可选施力点用世界坐标。`mass: 0` 为静态物体。
- `category` 默认 `1`，`mask` 默认所有位。双方掩码都接受对方类别才检测，`setFilter` 可动态修改。静态对静态不产生事件。`sensor` 只报告接触，不推开物体。每对每固定步最多报告一次 `begin`、`stay` 或 `end`，按添加顺序传入两个物体。回调在求解后执行，可移除物体；`remove` 和 `clear` 静默解除关系，不补发 `end`。
- `sleep` 默认关闭；开启后可配置 `speed`、`angularSpeed`、`delay`（秒）。撞击、移动、外力、支撑移除会唤醒，亦可调用 `wake`。传感器不参与休眠。
- `query` 使用左上角与宽高，`intersects` 只判断几何。`raycast(x1, y1, x2, y2, { mask, includeSensors })` 返回线段最近命中物体、坐标、外法线和比例 `fraction`；未命中返回 `undefined`。
- `bullet` 对高速物体做相对平移扫掠，反弹后继续推进余下时间。默认按固定朝向扫掠。高速转动的盒体可从 `/physics` 导入 `rotatingCcd2D`，传给 `createRigidWorld2D({ rotatingCcd: rotatingCcd2D })`。仅作用于含 `bullet` 的碰撞对；单对最多 128 次保守推进，极端速度建议缩短步长。此选项在 `createWasmRigidWorld2D` 中选择 TS 求解器，`fallback: false` 时拒绝。每个固定步的全局撞击轮数上限为 `32 × bullet 物体数`，同时命中算一轮，达到上限停在最后安全位置。只为需要的物体启用。
- `addJoint(a, b, options)` 支持 `{ type: 'hinge' }`、`{ type: 'rope', length }`、`{ type: 'spring', length, stiffness, damping }`。可选 `anchorA`、`anchorB` 是随各自刚体旋转的局部坐标。`removeJoint` 或删除任一端点即可解除。

## 进阶实验与按需加载

运行 `pnpm --filter wevu-graphics-particles build:studio`，从「进阶实验」进入 `field/index`。压缩资源放在独立 `codecs` 分包；旧 `studio?unit=formats` 和 `studio?unit=ribbons` 继续保留初始采样时间、模式与播放参数。构建检查解码器归属、主包 1.5 MiB 和每个分包 2 MiB 上限。

| 路由参数 | 使用方式与边界 |
| --- | --- |
| `unit=cache` | 轮换字形并动态调整纹理预算，查看淘汰、重排和实际滤镜比例。 |
| `unit=contact` | 对照旋杆单步扫掠和跨组粒子的出射速度。显示单步起末姿态的插值，不把演示播放速度当作仿真速度。 |
| `unit=actor` | `/gltf` 的 `loadAdaptiveGltfPbrCharacter(source, renderer, options)` 按图元选择 GPU 或 CPU，`cpuMeshes` 为 CPU 数量。每次 `sample` 后再查询 LOD；动态顶点通过 `dynamicVersion` 只更新已驻留的位置、法线及切线，拓扑改变要先释放。 |
| `unit=sun` | `/gltf` 的 `createShadowPbrRenderer(gl, 256)` 支持 2–4 级平行光阴影和单个六面点光源。`cascades.splits` 是递增的相机深度终点，不能同时提供同一平行光的普通阴影。至少需要 9 个片元纹理槽和 46 个片元 uniform 向量，清漆贴图另需总计 12 槽。 |
| `unit=screen` | `/gltf` 的 `createScreenSpaceRenderer(gl, width, height)` 使用实际颜色、线性深度与相机投影，`render(scene, { ssr, ssao, volumetric })` 可独立开关各效果。屏幕外物体不能产生倒影，混合层不写深度。 |
| `unit=rig` | `/studio/character` 的 `createFullBodyIK3D`、`createRetarget3D`、`createGarment3D` 按绑定姿态创建，依次采样、`solve(goals)`、`apply()` 与 `advance(seconds)`。骨架要求单位缩放 TRS；服装与身体胶囊碰撞，不含自碰撞。 |

```ts
import { createShadowPbrRenderer } from '@wevu/pixijs'

const renderer = createShadowPbrRenderer(gl, 256)
renderer.render({
  meshes,
  camera,
  directional: { direction: [1, -2, -1], color: [3, 3, 3] },
  cascades: { splits: [4, 10, 30], blend: 0.15, padding: 5 },
  point: { position: [2, 3, 1], color: [25, 15, 8], shadow: { near: 0.1, far: 30 } },
})
renderer.dispose()
```

## 场景、动画与资源工作台

同一包的 `@wevu/pixijs/studio` 是可选 ESM 入口。按名称导入所需模块。运行 `pnpm --filter wevu-graphics-particles build:studio`，在开发者工具中预览该应用的 `dist/benchmark`。`studio` 为示例库，可播放、单步、回到起点；`director` 和 `spatial` 分别为二维和三维编辑器。直接进入 `studio?unit=light&action=0&time=1` 可在固定秒数比较不同材质，`play=1` 自动播放。以下各项均通过这一入口导入。

| 场景参数 | 接口与使用边界 |
| --- | --- |
| `light` | `createPbrRenderer(gl, shadowSize)` 绘制 WebGL 1 不透明、镂空及半透明三角网格。`createPbrMesh` 接受位置、法线、可选 UV、切线与 Uint16 索引。基色贴图为 sRGB，法线、金属度和粗糙度贴图为线性数据；环境采用天空、地面与地平线解析反射。平行光和聚光灯可同时存在，每帧选一盏投射实时阴影。阴影需 RGBA8 和深度附件，采用 3×3 PCF。几何与贴图按对象复用，内容改变后 `release(source)`，卸载时 `dispose()`。 |
| `assets` | 用 `readStudioGltfMesh` 从 glTF/GLB 提取一个局部三角图元，`packStudioAsset` 编码为 WVA1，加载时 `unpackStudioAsset` 解码。位置、UV 分轴 16 位量化，法线八面体编码。`encodeStudioTexture` 支持不透明 BC1、带透明度 BC3；存储的是原始块而非 DDS 或 KTX 文件。无压缩纹理扩展时用 `decodeStudioTexture` 解到 RGBA8。`createStudioAssetLoader(read)` 合并同键加载，`unload(key)` 或 `dispose()` 使迟到结果失效，不终止宿主 I/O。 |
| `motion` | `createTwoBoneIK3D` 根据目标与极向量求解双骨链，返回实际末端与误差。`createMotionMachine` 对数值通道做条件切换、事件与交叉过渡。`createMorphTargets3D` 叠加多个位置和法线差量。采样结果会复用，保存快照前需复制。 |
| `dynamics` | `createConvexHull3D`、`createCapsule3D` 定义凸体；`collideConvex3D` 做重叠检测，`sweepConvex3D(a, b, delta)` 对固定朝向做相对平移连续检测，时间为 0–1。`createCharacterController3D` 在静态障碍物之间处理行走、贴地、斜坡、滑动和跳跃，Y 向上，步长单位秒。 |
| `tiles` | `createTileMap2D` 按视口显示图集或矢量瓦片，`set` 修改单格。`createSkeleton2D` 按时间采样层级骨节点，可刚性挂接精灵。`createSdfFont2D` 以自定义线段字形的有符号距离生成并缓存目标字号的覆盖区间。 |
| `runtime` | `createRuntimeQuality` 根据耗时、预算压力与 `memoryWarning()` 调档。`createRuntimeCache` 按调用者提供的字节预算管理作用域与租约，使用后 `release()`，空闲资源由 `trim()` 淘汰。`createRuntimeProfiler` 支持分段计时、异常帧和有限滚动记录，`importRuntimeTrace` 回放帧数据，不自动恢复世界。`createRuntimeSnapshotQueue` 和 `createRuntimeSnapshotHandler` 为调用者持有的 Worker 提供在途限制、超时、会话隔离与有序交付。 |

### 选择渲染与动画能力

运行 `pnpm --filter wevu-graphics-particles build:studio`，在工作台下方切换场景；也可以用 `studio?unit=cinema&time=1&action=0` 指定场景、秒数和选项。默认暂停，支持播放、单步和复位。「滤镜」可直接打开行星暗房，切换多纹理合批、局部滤镜、脏区和质量档，返回后继续原场景；`build:effects` 仍可生成独立包。示例不要求安装官方图形引擎。

- `@wevu/pixijs/studio/graphics`：`createCinemaTarget(gl, w, h)` 捕获 PBR 场景后，用 `present` 依次应用 `bloom`、`fxaa`、`dof` 或 `ssao`。`createSkyMap` 从全景图生成预滤波环境，`createSkyRenderer` 按网格选取可用灯光。见 `cinema`、`sky`。 `capture` 也直接接受 `SkyScene`，可把点光、聚光灯列表和全景贴图一起送入后处理；天空不遮挡景深。多光源列表可搭配全景、解析天空或不指定环境。「极光镜结」的「柔光」和「影棚」使用相同灯表和后处理，切换时可直接对比反射和背景。
- 用 `@wevu/pixijs/gltf` 的 `await loadGltfPbrScene(source, options)` 导入静态 glTF 2.0 或 GLB，将返回的 `meshes` 直接传给 PBR、天空或电影渲染器。支持节点层级、镜像、基色、金属度、粗糙度、切线空间法线、`TEXCOORD_0` 和线性 `COLOR_0`（RGB 或 RGBA）。缺法线按面生成，缺切线在需要法线贴图时按 UV 生成。蒙皮用 `loadGltfAnimation`。 纹理保留 glTF 的平铺与过滤设置，同源不同采样器共享解码像素。WebGL1 仅在重复或多级缩小时将非二次幂贴图重采样。手动创建的无采样器贴图仍默认夹取、双线性过滤。见「压缩格式 → 织染」。
- 自发光贴图按 sRGB 解码后乘以线性 `emissive`，默认为黑色。`occlusionMap` 只用线性 R 通道调制间接光，`occlusionStrength` 在 0 到 1 之间，默认 1。与金属度/粗糙度共用 ORM 图时使用同一贴图即可。工作台「星环光影」可切换「自发光」和「遮蔽」。
- `PbrMaterial.alphaMode` 默认为 `OPAQUE`，忽略透明度。`MASK` 将基色贴图的 A 与 `opacity` 相乘，小于 `alphaCutoff`（默认 0.5）才丢弃，颜色、阴影和景深一致。`BLEND` 在实体之后按网格包围盒中心从远到近绘制，保留深度测试，不写入深度或投射实心阴影；相互穿插的透明三角形需拆成独立图元。加载时 `opacity` 来自 `baseColorFactor[3]`。工作台「压缩格式 → 镂空 / 叠色」可切换效果。
- `resolveBuffer(uri)` 提供外部二进制，`resolveImage(source, index)` 将 URI 或内嵌 PNG/JPEG 文件解码成 `{ width, height, pixels }`（非预乘 RGBA8）。不自动联网。可叠加 `withDracoGltf`、`withMeshoptGltf`、`withKtx2Gltf`。贴图按现有 PBR 策略双线性过滤、边缘夹取。`metallicRoughnessMap` 按 glTF 的 G 通道粗糙度、B 通道金属度读取，优先于独立红通道贴图。见「压缩资源 → 材质合图 / 刻纹法线」。不再使用时调用 `scene.release(renderer)` 释放该渲染器中导入的几何与贴图缓存。
- `createMeshSurface3D(canvas, { positions, normals, indices }, backend)` 为独占画布创建索引网格，`await` 后调用 `render(camera)`，离开时 `dispose()`。默认按 WebGPU、WebGL2、WebGL1 的顺序尝试；显式指定 `webgpu`、`webgl2` 或 `webgl` 时不静默替换。WebGPU 需要提供适配器的安全浏览器上下文。支持页面画布，也支持在专用 Worker 中接收已转移的 `OffscreenCanvas` 后创建网格；设备与缓冲归该线程，不跨线程共享。微信小程序仍使用宿主提供的 WebGL。见 `surface`。
- `@wevu/pixijs/studio/svg`：`compileSvg2D(xml).draw(ctx, x, y, w, h)` 支持静态路径、基础图形、分组变换、填充、描边和文档内渐变。用独占、可读回的 2D 上下文调用 `rasterizeSvg2D(ctx, xml)` 提取 RGBA8。不是网页 SVG 渲染器，不加载脚本、外部图片、CSS 或字体。见 `vector`。
- `createBitmapFont2D` 支持多页 BMFont JSON。`illustration` 演示图块、换装和文字，`rig`、`rig2d` 用同一对翼鳍演示 WebGL 合批与 Canvas 三角裁切，覆盖加权网格、双骨 IK、灯尾、形变和凹多边形遮罩。
### 三维离屏目标与材质复用

从 `@wevu/pixijs/studio/3d` 导入 `createRenderTarget3D`。同一 WebGL 上下文中，目标可直接作为 PBR 材质贴图使用；不需要将 GPU 像素读回 JS 再上传。默认开启 16 位深度附件，纯后处理可指定 `{ depth: false }`。工作台「镜头 → 取景屏」把后处理结果贴到另一台相机拍摄的屏幕上，点屏幕读取原画面的颜色。

```ts
const target = createRenderTarget3D(gl, 256, 192)
const screen = createPbrMesh(panelGeometry, { baseColorMap: target })
const capture = () => renderer.render(sourceScene)
target.render(capture)
renderer.render({ ...displayScene, meshes: [screen] })
```

`render` 同步执行并恢复外部帧缓冲与视口，包括 WebGL 2 的分离读写绑定；回调自己管理清屏和其他绘制状态。不能一边写目标一边采样它。`resize(w, h)` 成功改变尺寸后需重新绘制，缓存原生 `texture` 句柄的代码必须重新获取。`readPixels(x, y, w, h, out?)` 从左下角起算，输出紧密排列的 RGBA8；它会同步 GPU，只建议在取色、导出等显式操作时调用。业务结束时单独调用 `target.dispose()`。

### Spine 和 DragonBones 动画

从 `@wevu/pixijs/studio/graphics` 引入 `createSpine2D` 和 `createDragonBones2D`，图集解析和 WebGL 合批从 `@wevu/pixijs/studio/rig` 按需引入。解析器接收导出的骨骼 JSON，不读取二进制私有工程，也不依赖其他引擎。`createSpineAtlas2D(atlasText, page)` 或 `createDragonBonesAtlas2D(atlasJson, page)` 返回区域解析器；`page(name)` 返回已解码图片，已有图集也可以直接传 `frameSource`。

```ts
const regions = createSpineAtlas2D(atlasText, page)
const rig = createSpine2D(skeletonJson, regions, { animation: 'sail', loop: true })
const batch = createRigRenderer2D(gl)
const actors = [rig]
function render(seconds: number) {
  rig.advance(seconds, event => console.log(event.name))
  batch.render(actors, 384, 288)
}
// 离开场景调用 batch.dispose()；单独更换图页可先 batch.release(image)。
```

- 两种格式共用继承变换、加权或刚性三角网格、稀疏 FFD、IK、附件切换、透明度、顺序和命名事件。`rig.sample(t)` 静默定位；`advance(dt, emit)` 只派发前进区间跨过的键，循环边界不重复触发。声音只传元数据。`rig.bone(name)` 返回实时世界矩阵，`rig.slots` 顺序与绘制一致。
- Spine 还支持链接网格与换肤、变换约束、开闭三次贝塞尔路径、至多 256 点的简单裁剪轮廓，以及随时间演进的物理约束。物理约束回退或跨复位键后从当前姿态重新起算，长停顿单次最多补 32 步，并非离线倒放模拟。
- 普通 2D 舞台用 `stage.addChild(rig.root)`，拾取按变形后的三角形与当前遮罩计算。需要双色、颜色通道偏移或避免相邻三角形出现抗锯齿细缝时用 WebGL 批绘。透明合成保持插槽顺序，只合并相邻同图页、同混合模式的图元。
- `@wevu/pixijs/studio/character` 的 `createGltfCharacter3D` 支持遮罩、覆盖与叠加动画、跨循环根位移和形变目标；`character` 演示组合动作。`ribbons` 使用 `/gltf` 的双组权重和半透明实例。

### 二进制骨架与外部运行时

`@wevu/pixijs/studio/runtime-rig` 提供两条按需路径，不在基础包内分发第三方运行时或资产。

- DragonBones 5.x：`createDragonBones2D(decodeDragonBonesBinary2D(bytes), regions)` 读取 DBDT 段、网格权重、变形和关键帧，支持骨骼和插槽的独立变速与偏移、骨骼透明度。混合轨需要按需从 `/studio/runtime-rig` 引入 `dragonBonesBlend2D`，传入 `createDragonBones2D(data, regions, { animation: 'tide', blend: dragonBonesBlend2D })`。工作台「翼鳐 / 混合」和「裁切 / 混合」分别演示 WebGL、Canvas 播放。曲面与双轴参数可组合使用，见下文。
- Spine 4.2：由业务按 [Spine 许可](https://esotericsoftware.com/spine-editor-license) 准备匹配版本的 `spine-core`，通过 `SkeletonBinary` 或 `SkeletonJson` 和已配置的图集创建骨架。队列、混合、皮肤和事件使用原运行时 API，不把二进制当 JSON 解析。

```ts
const data = new spine.SkeletonBinary(new spine.AtlasAttachmentLoader(atlas)).readSkeletonData(bytes)
const skeleton = new spine.Skeleton(data)
skeleton.updateWorldTransform(spine.Physics.reset)
const state = new spine.AnimationState(new spine.AnimationStateData(data))
const actor = createSpineRuntime2D(spine, skeleton, state, pageName => pages.get(pageName)!)
state.setAnimation(0, 'sail', true)
const actors = [actor]
// 每帧传入增量秒数；如果已经在外部完成求值，改为 actor.sync()。
actor.advance(dt)
batch.render(actors, 384, 288)
```

图页由调用方持有，停用时从舞台移除 `actor.root`，按需 `batch.release(image)` 或销毁批绘器。默认将向上的 Y 翻转为画布坐标，已使用向下的 Y 时传入第五个参数 `true`。在包目录执行 `node scripts/checkSpineRuntime.mjs <spine-core 的 ESM 入口>` 可验证本地版本。

### DragonBones 曲面骨骼与双轴混合

`@wevu/pixijs/studio/dragon` 提供两个可独立启用的插件。`dragonBonesSurface2D` 支持 JSON 与 DBDT 中的 Surface 骨骼、50 号变形轨、子骨、嵌套曲面和网格蒙皮。控制点为父骨空间坐标，按行排列，数量为 `(segmentX + 1) × (segmentY + 1)`。采样先叠加当前帧形变，再从当前格的三角形求局部变换；不要对整张网格只应用一次 `rig.bone(name)` 返回的整体矩阵。

`dragonBonesBlendSpace2D` 可播放普通、一维混合和 **wevu 扩展** `blendType: '2d'`（或 `2`）。二维片段用 40 号进度轨的 `x`、`y` 定位，用 41 号轨调整权重，42 号轨控制嵌套片段的双轴参数。平面按三角形重心插值，超出凸包投影到最近边；共线片段沿线插值，重复位置会报错。二维权重规则是本库扩展，不是官方编辑器兼容性承诺。

```ts
import { createDragonBones2D, dragonBonesBlendSpace2D, dragonBonesSurface2D } from '@wevu/pixijs'

const axes: [number, number] = [0, 0]
const rig = createDragonBones2D(data, regions, {
  surface: dragonBonesSurface2D,
  blend: dragonBonesBlendSpace2D,
  parameters: () => axes,
})
// 触控后只更新输入坐标，静默重取当前姿态；不重复派发事件。
axes[0] = 0.25
axes[1] = -0.5
rig.sample(rig.time)
```

没有动态输入时可以传固定 `parameterX`、`parameterY`。工作台「翼鳐」与「裁切」的「曲面」共用同一控制网。拖动控制侧倾和展幅，「回到起点」恢复自动运动。

### 物理录制与跨会话复现

从 `@wevu/pixijs/studio/replay` 引入 `createPhysicsReplay` 和 `importPhysicsReplay`。在固定步边界开始录制；传入的内存须覆盖所有影响下一步的可变物理状态，录制期间不增删外部句柄、不扩容。`scene` 应包含内核版本、初始场景、种子和步长。所有影响物理的外部输入都通过 `step` 传入，不能只恢复画面。
```ts
const tape = createPhysicsReplay<number>({
  scene: 'pendulum-v1/60',
  memory: bob.position.buffer,
  keyInterval: 30,
  maxSteps: 120,
  validate: value => value === 1 || value === -1,
  step(direction) {
    if (direction) {
      world.impulse(bob, [direction, 0, 0])
    }
    world.advance(1 / 60)
  },
})
for (let i = 0; i < 120; i++) {
  tape.step(i === 24 ? 1 : undefined)
}
tape.finish()
tape.seek(60)
const text = tape.export()
tape.leave() // 恢复末帧，传 'start' 恢复初始状态
```

回放跨度较大时，可在每帧或每次 Worker 消息中调用 `tape.seekSlice(target, 4)`，每次最多重演 4 个物理步，返回 `true` 才表示到达目标。每段末尾都是可观察的有效状态，途中可以改变目标；步数上限不代表毫秒数。`tape.seek(target)` 仍可用于同步定位。

重新建立相同初态的独立世界，`importPhysicsReplay(text, nextOptions)` 校验并回到导出时的游标。归档只保存指令、标记和逐步摘要；摘要检测意外损坏，不验证来源。大内存可传入只读的 `checksum()`，一致性保证仅限摘要覆盖的状态。已有自定义指令格式时可用 `createReplayTape` 管理稀疏检查点和滚动预录。工作台「关节 / 倒放」用同一个 WASM 世界恢复双摆位置、速度和休眠状态。

### 独立线程的三维位姿与接触热点

`@wevu/pixijs/studio/simulation` 和工作台共用同一套传输实现。每个世界使用独立的编码器、解码器和热点窗口。示例使用 `dense3d-large.wasm`，先添加全部刚体，再跳过前 `skip` 个静态体。每个动态体使用七个 Float32。

```ts
// Worker：world.advance 后编码，postMessage 使用结构化克隆，不转移复用缓冲。
const count = world.size - skip
const stream = world.instanceStream(skip, 'pose')
const hits = world.contactCounts(true)?.subarray(skip)
if (!stream || !hits) {
  throw new Error('当前内核不支持位姿或接触统计')
}
const encoder = createPoseStreamEncoder3D(stream)
const heat = createContactHeat3D({ count, axis: 'z', min: 0, max: 100 })
function step() {
  world.advance(1 / 60)
  const { data, delta } = encoder.encode()
  worker.postMessage({ data, delta, heat: heat.collect(hits, stream) })
}

// 页面：按序接收后上传；在下一步完成前不要改写返回的位姿。
const decoder = createPoseStreamDecoder3D(count)
function show({ data, delta }: { data: ArrayBuffer, delta: boolean }) {
  batch.pack(camera, decoder.decode(data, delta))
  batch.draw(1)
}
```

- 首包与差分溢出时发送完整帧，不量化坐标或四元数。如需附加诊断数据，分配独立的 `const packet = new ArrayBuffer(stream.byteLength + tailBytes)`。第二个参数只传位姿前缀：`createPoseStreamEncoder3D(stream, new Float32Array(packet, 0, stream.length))`，不要传覆盖整个包的视图。每次编码前写入后缀，接收端用 `decoder.decode(data, delta, tailBytes)` 校验长度。切换世界、丢包或重启时两端均需 `reset()`，从完整帧重新开始。
- `createRuntimeSnapshotQueue` 的 `bytes` 也接受允许长度列表。无后缀时传 `[count * 28, poseDeltaBytes3D(count)]`，在 `take()` 后按长度区分完整帧和差分帧，再顺序解码。`bufferedBytes` 按实际已到达但未消费的数据统计。`createPoseTransferPolicy3D()` 用单在途往返耗时减去线程内部耗时来判定是否值得开启差分。
- `createContactHeat3D` 默认每 30 个物理步返回前三个接触热点和最密集的分区；未满窗口返回 `undefined`。`hotId` 为当前步的单个最热端点，从 1 开始，无接触为 0。`reset()` 清空当前窗口。

### 拾取、资源监控和性能对照
- `@wevu/pixijs/studio/3d` 的 `createMeshPicker3D(geometry, mesh)` 借用静态位置、可选的索引和 UV。`pick(x, y, width, height, camera, frame)` 使用与画面一致的逻辑像素，`raycast(origin, direction)` 使用世界坐标。变形后将当前帧的局部顶点通过 `frame.positions` 传入。点击工作台「后端」的星环可查看命中面与 UV，点背景清空。
- `@wevu/pixijs/studio/character` 的 `withSparseGltf(source)` 为现有 glTF 加载器启用稀疏属性，包括无基底的变形目标。索引必须严格递增，不能用稀疏数据覆盖 Draco 自身编码的字段。
- `@wevu/pixijs/studio/monitor` 的 `const meter = createGpuMonitor(gl, { budgetBytes })` 按纹理能力与可选的 `initialFrameMs` 选档。将 `meter.gl` 交给渲染器，`meter.sample(frameMs)` 返回建议分辨率倍率，`meter.stats()` 按逻辑存储统计缓冲、纹理和渲染缓冲。它不是驱动显存读数，无法统计绕过包装的调用、未知格式和只通过错误标志报告的分配失败。结束时仍须先释放业务资源再 `meter.dispose()`。
- 万体 `phone` 页默认用一个 Worker 串行求解，最多两步在途。实时测试为抖动预留四个快照槽（包含在途快照，万体原始位姿最多 1,120,000 字节），只在收到新位姿时绘制。每次提交后才释放一个槽位；预热与正式计时之间排空，收尾不丢最后一帧。默认按 60 Hz 墙钟节拍提供绘制机会，到期后定时器或新消息先到者负责提交队首快照，长停顿后重新计时，不补画、不跳步。`?pace=free` 和 `?mode=compare` 用双槽与画布 RAF 衡量不限速吞吐，不能把它当作匀速运行。`?inflight=1` 可对照原来的单请求预取，`?baseline=1` 保留调试分段计时与逐步提交。所有路径均为 1/60 秒固定步、四轮求解和持续施力；`?mode=short` 仅验收五段短测，不能代替五分钟耐久。只把新快照实际提交计入 Hz，不把 RAF 或复绘当成物理进度。 对间隔 ≥20 ms 的帧，按快照是否在上次提交后 1/60 秒内收到分别计数。收包及时不代表屏幕已经刷新。
- `phone?mode=compare` 从同一初态分别运行基线和预取，校验第 1、6、12 步解码后的位姿摘要、候选数和接触数。任一检查点不一致时不输出对照结论。每段报告列出 Worker 整步的 P50、P95、P99、峰值和超过 60 Hz 单步预算的次数，并将最长帧的步号、Worker 耗时、往返、收包等待绘制和提交耗时列在一起。预取会重叠执行，不能把这些耗时相加。每条请求分别统计往返时间；两步在途时，往返扣除本步 Worker 耗时还包含等待前一步执行的时间。

### 扩展物理

`@wevu/pixijs/studio/simulation` 的 `createCoupledWorld3D()` 让刚体、关节、布料、软体及流体共用固定步，粒子命中旋转盒或球后也会反推动态刚体。用 `addFluid`、`addCloth` 或 `addSoftBody` 添加粒子组，传入接触半径 `radius`，只用世界的 `advance(seconds)` 推进。`removeParticles(group)` 移除整组，`reset()` 恢复当前成员初态，`clear()` 清空世界。传入 `{ particleCollisions: true }` 开启跨组离散顶点球碰撞，`particlePairStats` 单独统计跨组候选与接触。默认关闭，不求解布料面和组内自碰撞；高速运动请减小步长。

从 `@wevu/pixijs/studio/simulation` 选择以下能力。各求解器独立创建，不改变原有刚体世界的步长和默认后端。
- `collideConvex2D` 求凸多边形接触；`createCylinder3D` 创建有限圆柱，`createTriangleMesh3D`、`createHeightfield3D` 为静态三角网格建立查询加速结构，`createRaycastWheel3D` 计算车轮的悬挂、驱动、制动和摩擦。见 `surfaces`。
- `createCloth3D`、`createSoftBody3D` 和 `createFluid3D` 提供固定步长粒子求解。`advance(seconds)` 推进，`impulse(delta, index?)` 施加冲量，`reset()` 恢复初始状态。见 `particles`。
- `createWasmJointWorld3D` 使用 `@wevu/pixijs/dense3d-joints.wasm?init` 返回的独立实例，支持距离、铰链、弹簧、绳索、休眠与唤醒。上限 2048 体、4096 关节，固定 4 MiB。这个内核与万体压测用的密集内核不同，不会给后者增加常驻开销。见 `constraints`。未提供 WASM 的宿主可以使用 `@wevu/pixijs/physics` 的 `createJointWorld3D`。

### 离线处理模型、贴图和图集

安装后在 Node 中执行，目标目录需已存在，不覆盖同名文件。仅处理本地输入；模型引用的资源必须位于模型所在目录之内。纹理和图集使用非交错 PNG，最大 4096 × 4096。

```sh
wevu-assets model scene.gltf packed.glb
wevu-assets model scene.glb mesh.wva --mesh 0 --primitive 0
wevu-assets texture color.png color.ktx2 --format bc3
wevu-assets atlas icons.json sun.png moon.png --padding 1
```

`@wevu/pixijs/optimize-assets` 也提供 `optimizeModel`、`optimizeTexture`、`packAtlas`。模型默认输出带 Meshopt 压缩的 glTF / GLB；`.wva` 只包含指定图元。KTX2 包含完整 mip 链，非颜色贴图可指定 `--linear`。PNG 与 Meshopt 编码器仅进入 Node 工具。

### 标准压缩资源

点击「压缩格式」或进入 `codecs/index?unit=formats&time=1`。示例网格仅有 `KHR_draco_mesh_compression` 数据，贴图仅有 `KHR_texture_basisu` 指向的 UASTC + Zstd KTX2；可切换原始贴图、缩略层和无贴图素模。

`@wevu/pixijs/codecs` 负责格式读写，不带第三方解码器。微信端在需要解码的页面引入 `@wevu/pixijs/decoders` 和用到的 WASM 文件，建议放在资源分包。代码只读取调用者提供的数据和包内 WASM，不会自动下载外部 URI。示例中 `model` 为已读取的 glTF 对象或 GLB ArrayBuffer：

```ts
import { loadBasisTranscoder, loadDracoDecoder, readDracoGltfMesh, readGltfKtx2 } from '@wevu/pixijs'
import basis from '@wevu/pixijs/basis.wasm?init'
import draco from '@wevu/pixijs/draco.wasm?init'

const decoder = await loadDracoDecoder(draco)
const mesh = readDracoGltfMesh(model, decoder, { mesh: 0, primitive: 0 })
const image = readGltfKtx2(model, { texture: 0, level: 0, basis: await loadBasisTranscoder(basis) })
```

- `decodeDracoMesh(bytes, decoder)` 读取独立三角网格。离线使用 Google `draco3d` 的 `createEncoderModule()`，传给 `encodeDracoMesh(mesh, encoder, { positionBits: 14, normalBits: 10, uvBits: 12 })` 得到压缩字节和属性 ID。省略量化项会保留浮点精度。glTF 外部缓冲通过 `resolveBuffer` 提供。
- `readMeshoptGltfMesh(model, MeshoptDecoder)` 接受 `meshoptimizer/decoder` 的解码器，按访问的图元解压 EXT/KHR Meshopt 视图。共享视图解压一次，单次调用的解压总量限制为 64 MiB。
- `decodeKtx2` 支持 2D 单图的 RGBA8、BC1、BC3、Basis ETC1S 和 UASTC（含 Zstd）。`level` 从 0 起，`srgb` 描述色彩空间。`encodeKtx2` 将一个图像或从大到小的 mip 序列写为 RGBA8、BC1 或 BC3；制作 Basis 资产使用 Basis Universal 编码器。外部纹理通过 `resolveImage` 提供。
- WASM 初始化器接收导入对象，可以返回实例或标准的 `{ instance, module }`。同一页面可共用 Draco 实例。Basis 会合并并发初始化；每次转码都会释放临时资源。分发解码器时请保留包内 `THIRD_PARTY_NOTICES`。

### 直接播放压缩模型

`withMeshoptGltf` 和 `withDracoGltf` 返回供 `loadGltfScene`、`loadGltfAnimation`、`loadGltfCrowd`、`createGltfCharacter3D` 等加载器使用的模型来源。无需先另存未压缩模型。`withSparseGltf` 可以包在两者的内层或外层。外部缓冲仍由最终加载器的 `resolveBuffer` 提供，纹理与材质仍由各加载器按其支持范围处理。

```ts
import { loadGltfAnimation, loadMeshoptDecoder, withMeshoptGltf } from '@wevu/pixijs'
import initMeshopt from '@wevu/pixijs/meshopt.wasm?init'

const decoder = await loadMeshoptDecoder(initMeshopt)
const source = await withMeshoptGltf(glb, decoder)
const actor = await loadGltfAnimation(renderer, source)
actor.play(0)
```

- 小程序按包路径实例化 `meshopt.wasm`，无需浏览器的 `WebAssembly.compile` 或 SIMD。也可把已有的 `MeshoptDecoder` 直接传给 `withMeshoptGltf`。一次加载可解压的视图合计最多 64 MiB；独立加载之间不共享可变解压结果。
- Draco 模型可用 `withDracoGltf(glb, await loadDracoDecoder(initDraco))`。压缩的几何和关节属性按解码顶点顺序读取，其余访问器须与该顺序对应。
- `withKtx2Gltf(source, { basis, level, resolveImage })` 给模型挂接可选的基础色纹理解码器。优先使用 `KHR_texture_basisu`，也识别 `image/ktx2`。`resolveImage` 在这里返回外部 KTX2 的字节，普通 PNG/JPEG 仍由场景选项中的 `resolveImage` 返回已加载的图片。同图多材质只解码一次。
- 工作台「蒙皮」使用 `wevu-assets` 压缩的八权重缎带，包含共享蒙皮、动画曲线和两层共用 KTX2 纹理的透明材质。可在示例目录执行 `node scripts/packRibbons.ts > benchmark/showcase/tide.gltf.json` 重新生成。工作台「压缩格式」使用 Draco 和 Basis 纹理。

### 接触、冲量和地形运动

- `@wevu/pixijs/studio/simulation` 的 `sweepCylinder3D(cylinder, other, delta)` 检测有限实心圆柱相对圆柱、胶囊或凸包的连续平移。`sweepCylinderMotion3D(cylinder, other, motionA, motionB?)` 支持双方绕移动支点转动。`mesh.sweep(cylinder, delta, blockingOnly?)` 和 `mesh.sweepMotion(cylinder, motion)` 对三角网格和高度场返回首撞面。命中时 `time` 是步长比例，`normal` 指向圆柱，`depth` 只计初始穿透；分离返回 `null`，无法收敛或精度不足会抛错。见「越野 → 旋筒拦截」，点按改变挡板位置。
- `@wevu/pixijs/studio/simulation` 的 `penetration3D(a, b)` 对凸包、有限圆柱和胶囊做 GJK/EPA 接触检测，分离时返回 `null`。命中时 `pointA`、`pointB` 为两体的世界接触点，`normal * depth` 是第一体的分离位移。见「越野 → 穿透解算」。
- `createPolygonBody2D(vertices, mass)` 接收世界坐标凸多边形，质量为 0 的刚体固定。`sweepConvex2D(a.vertices, b.vertices, deltaA, deltaB)` 返回首次撞击的 `fraction`，不改变位置。将刚体移到碰撞时刻再调用 `resolvePolygonContact2D(a, b, hit, restitution, friction)` 处理单点线性与角冲量。扫掠期间朝向固定，转动时需分小步更新，见「柔体 → 晶石碰撞」。
- `createTriangleMesh3D` 和 `createHeightfield3D` 返回的表面支持 `sweepMotion(body, motion)`，返回首次命中的原始三角面编号。`createCharacterController3D` 的 `move` 可混用静态网格、高度场和凸体，见「碰撞 → 地形飞跃」。

### 旋转连续检测与三维编辑

`@wevu/pixijs/studio` 的 `sweepConvexMotion3D(a, b, motionA, motionB?)` 同时处理两体的匀速平移和绕固定方向的匀速旋转。`delta` 为本步总位移，`rotation` 提供非零 `axis`、带符号的弧度 `angle` 和可选世界空间起始支点 `pivot`。不折叠整圈；支点随物体平移。无转动时复用平移检测；精度不足或超过 4096 次迭代时抛出 `RangeError`，不会把失败当成无碰撞。示例选择「碰撞 → 旋转拦截」。
`/spatial` 是三维场景与动画编辑器。拖动物体在当前帧记录变换，拖动空白处环绕相机；可通过滑杆定位时间，按 XYZ 轴移动、旋转、缩放。支持扩选、图元增删、颜色和金属度、粗糙度、光照阴影、镜头、关键帧插值、撤销重做和本机存档。导出的三维项目与二维项目分开，最多 32 个物体，每个物体 64 个关键帧。

「动画」面板按选中物体的全部轨道查找上一帧和下一帧关键帧。「提前一帧」「推迟一帧」只移动当前帧有键的选中轨道，对应 `editor.moveKey(at)`。任一移动目标已占用、超界或涉及第 0 帧时整体拒绝；成功后播放头跟随，一次撤销即可还原。两个编辑器在面板切换后保留可见的 JSON 草稿。

`@wevu/pixijs/studio/3d` 导出 `createSpatialEditor`、`createSpatialView` 和 `sampleSpatialObject`。`view.pick(x, y)` 对当前视口中的三角形求最近命中；`view.begin/move/end` 将一次拖动作为一个编辑，`end(false)` 取消。`renderer.render(view.sample())` 使用同一视口比例的 PBR 渲染器。`editor.exportScene()` 与 `editor.importScene(json)` 可用于跨会话加载。

### 保存与重用关键帧场景
编辑器中点选或拖动图形，拖动底部时间尺定位；变换只写入当前帧。图层支持新增、隐藏、置顶、置底、删除；关键帧可改变缓动、移动或删除。第 0 帧保留作起始姿态。项目支持本机存档和 JSON 交换；新建或导入后仍可撤销。绘制坐标使用 384×240 场景像素，时间尺不写入项目。最多 64 层，每层最多 64 个关键帧，撤销保留 40 次编辑。

```ts
import { createSceneEditor, drawStudioLayer, sampleStudioLayer } from '@wevu/pixijs'

const editor = createSceneEditor()
editor.add('星光', 'star', '#ffcc80', [48, 96, 0, 1, 1])
editor.seek(60)
editor.setKey([320, 120, Math.PI, 1.3, 1], 'smooth')
const json = editor.exportScene()
const player = createSceneEditor()
player.importScene(json)
const layer = player.selected!
drawStudioLayer(ctx, layer, sampleStudioLayer(layer, 30, [0, 0, 0, 1, 1]))
```

## WebGL 距离场文字

`createSdfText2D` 从折线字形生成一次距离场图集，不同字号共用。可叠绘到当前帧缓冲，包括离屏目标；位置以当前视口左上角为原点，`scale` 为每字形单位的像素数。`radius`、`spread` 和 `outline` 用字形单位，描边宽度必须小于 `spread`。见工作台「星环资源仪 → SDF 字体」。

```ts
import { createSdfText2D } from '@wevu/pixijs'

const font = createSdfText2D(gl, {
  V: { advance: 8, strokes: [[0, 0, 3, 7, 6, 0]] },
}, { radius: 0.45 })
font.draw('VV', 16, 16, { scale: 8, color: 0xFFF7E0, outline: 0.2, outlineColor: 0x008888 })
font.draw('VV', 16, 100, { scale: 3, alpha: 0.75 })
font.dispose()
```

`measure(text, scale)` 返回水平总步进，不包括首尾外扩的描边。缺字在绘制前报错。绘制不会切换帧缓冲、视口或清屏；会设置混合、深度、程序和纹理等状态，后续自定义绘制须重新绑定。上下文恢复后重建字体；需要 Canvas 2D 时继续用 `createSdfFont2D`。

## 从 2D 场景树切换到 WebGL

`/effects` 的 `createWebGLRenderer2D` 接受已有 `Container2D`，保留父子变换、锚点、透明度、同级排序、旋转矩形裁剪和 `stage.hitTest()` 的逻辑坐标。传入单独的 WebGL 画布；已经取得 2D 上下文的画布不能改用 WebGL。工作台 `studio?unit=swarm` 可切换轨道、冻结、偏色和裁剪；点行星放大，再点空白还原。

```ts
import { createShaderFilter2D, createWebGLRenderer2D } from '@wevu/pixijs'

const view = createWebGLRenderer2D(canvas, { capacity: 1024, maxTextures: 4 })
view.resize(384, 288, 2)
const sky = view.stage.group()
sky.rect({ width: 384, height: 288, color: '#10192f' })
view.cache(sky)
const actor = view.stage.sprite(image, { x: 192, y: 144, anchorX: 0.5, anchorY: 0.5 })
const fade = createShaderFilter2D({
  fragment: 'uniform float gain; vec4 shadeColor(vec4 src){ return src * gain; }',
  uniforms: { gain: 0.8 },
  padding: 0,
})
view.render([fade])
actor.x += 20
fade.uniforms.gain = 1
view.render([fade])
// 退出当前场景时调用 view.dispose()，可继续使用原来的树。
```

- 相邻图元按原顺序复用纹理槽，容量、混合模式或槽数超限时换批。`stats.draws` 不含后处理；`uploadedBytes` 只计本帧顶点数据。冻结后仍重放绘制，不重复上传未改变的几何。`cache(group)` 跳过子树遍历；组本身的变换、增删节点和层级排序自动失效。缓存组内的变换、显示、文字、颜色、裁剪和多边形顶点变化自动更新。原生路径、外部绘制回调等不可观测的变化用 `markDirty(node)`；原地更新图像像素后递增 `image.version` 或用 `invalidate(image)`。`cache(group, false)` 恢复逐帧遍历。
- 普通精灵和十六进制颜色矩形直接合批。未注册对应 GPU 扩展的文字、路径、九宫格、圆角与自定义绘制需要提供 `createCanvas(width, height)`，每次返回独立的离屏 2D 画布。每层使用一张与主画布同尺寸的贴图，`maxRasterPixels` 默认合计上限 4,194,304 物理像素，静态缓存也计入，超限在分配前报错。复杂静态内容优先预合成精灵。支持 source-over、lighter、destination-over、destination-out、source-atop 和 xor。其他混合模式选用 Canvas 2D。源图不用后下一次绘制回收 GPU 纹理。
- `shadeColor` 输入、输出均为预乘 RGBA；`vUV` 原点在左上，`tap(uv)` 越界透明，`uInputSize` 和 `uTexel` 分别是输入像素尺寸及倒数。uniform 接受数值、Float32Array 向量、矩阵和数组。只使用可信 GLSL；用 `padding` 声明最大采样偏移，省略时按全图处理。可混用内置滤镜，也能传入 `createSpritePipeline2D().apply` 的滤镜列表。遮罩用同一个渲染器的 `view.texture(image)`。滤镜需要帧缓冲附件或显式允许 `allowReadback`。

### 图形、文字和合成

工作台「联动实验室」位于 `lab/index`。按 `unit=ink`、`lens`、`forge`、`coupling` 选择矢量图版、遮罩与混合、角色材质或耦合物理。`time=1&action=2` 打开指定时刻和模式；点按画面后可播放或单步观察。

```ts
import { createBlendFilter2D, createGlyphAtlas2D, createMaskFilter2D, createVectorFeature2D, createVectorPath2D, createWebGLRenderer2D } from '@wevu/pixijs'

const atlas = createGlyphAtlas2D({ createCanvas, size: 512, maxPages: 2 })
const view = createWebGLRenderer2D(canvas, {
  features: [createVectorFeature2D(), atlas],
  maxTextureBytes: 16 * 1024 * 1024,
})
const panel = view.stage.group()
const path = createVectorPath2D()
path.rect(0, 0, 80, 80)
path.rect(20, 20, 40, 40)
panel.path(path, { fill: '#85d6e1', fillRule: 'evenodd' })
const score = panel.text('12', { x: 26, y: 46, font: '18px sans-serif', color: '#fff' })
view.cache(panel)
const layer = view.texture(image)
const mask = createMaskFilter2D(layer, { channel: 'luminance', invert: true })
const blend = createBlendFilter2D(layer, { mode: 'screen', opacity: 0.4 })
view.render([mask, blend])
score.text = '13'
view.render([mask, blend])
```

- 矢量扩展接收十六进制纯色、多边形、圆角、九宫格与 `createVectorPath2D()` 记录的路径，局部几何在节点移动时复用。系统 `Path2D` 不公开顶点，仍用离屏画布。复杂路径有 4096 点上限和求交、输出预算，超限抛错。
- `createCanvas(width, height)` 须提供全新的离屏 2D 画布，例如 `wx.createOffscreenCanvas({ type: '2d', width, height })`。字形缺失时按需栅格化进分页图集，不为每个标签保留全屏纹理。宿主只返回文字宽度时，若支持 `getImageData`，按实际非透明像素和一像素边距排入图集，保留原有字距和基线。达到页数上限时优先复用闲置页，必要时重排仍需的字形。`idleFrames` 默认 120，`atlas.stats.evictions`、`compactions` 分别记录淘汰和整理。当前可见内容超限时仍会报错，不要在不同场景共用同一个扩展实例。
- `maxTextureBytes` 统计此场景源图、图集、离屏层和滤镜临时目标的 RGBA8 字节，不是进程总显存；默认不限制。`setTextureBudget(bytes)` 可在运行中调整上限。内存告警时先用 `memoryPressure()` 释放闲置资源；模糊和辉光在空间不足时可降到半幅或四分之一幅，检查 `stats.filterScale` 确认实际比例。源图或最低档仍不可容纳时中止该帧。`stats.textureBytes`、`peakTextureBytes`、`bufferBytes` 分别报告当前、峰值纹理和队列缓冲字节。内存告警时调用 `view.trim()` 可保留原节点，下一帧重建资源。退出时调用 `view.dispose()`。
- 遮罩支持 alpha 或亮度，混合可选 `multiply`、`screen`、`overlay`、`darken`、`lighten`、`difference`。两者都支持目标 `rect`、源图 `frame` 和 Canvas 顺序的二维仿射 `transform`。区域单位是输入像素；第二纹理或变换改变后省略局部 `dirty` 参数，不要把输出目标用作输入。
## 多纹理与离屏特效
`@wevu/pixijs/effects` 是同一包的可选入口，独占一块 WebGL 1 画布。单图集、大量运动精灵或粒子继续用 `/2d` 的专用批绘器。要对照多张图片、遮罩和滤镜，运行 `pnpm --filter wevu-graphics-particles build:effects`，用开发者工具预览 `dist/benchmark` 的「行星暗房」。点「切换单纹理对照」只改变纹理槽数量，不改变透明物体的顺序。

点「动态测 120 帧」或打开 `effects?motion=1`，在 384×288 画布上转动行星，全量重绘时辉光半径也会改变。使用当前滤镜和纹理槽，预热 16 帧后连续采样 120 帧，最终恢复静态画面。`single=1` 切换单纹理，`fx=0` 至 `6` 依次为原图、遮罩、模糊、辉光、描边、调色和组合。切换任一选项或进入后台会停止当前采样。

用「质量」轮换全分辨率、1/2、1/4 和自动。可直接打开 `effects?fx=6&quality=4&area=1&dirty=1&motion=1`：`quality=2`、`4` 分别将离屏宽高缩至一半、四分之一，`auto` 根据帧间隔调节。局部滤镜只影响画面中央，外围显示原图。脏区模式固定光晕半径，仅更新行星运动范围。报告中的平均像素数是每帧各滤镜遍次覆盖面积之和（含预热），不含精灵绘制，不代表 GPU 耗时。

提交率、P50/P95/P99 和自动画质优先使用相邻的 RAF 时间戳（帧时钟）。宿主不提供有效时间戳时，改用相邻 WebGL 提交结束时刻（本地时钟）；两者均使用时标记为混合时钟。慢帧指间隔大于 33.3 ms。CPU 始终按本地实际耗时统计，包含更新和提交。脚本回放的帧节奏由宿主推进，不等于 GPU 耗时或实际屏幕刷新率。原始像素和帧间隔缓冲留在页面私有闭包中，采样期间不逐帧更新视图。

```ts
import { createSpritePipeline2D } from '@wevu/pixijs'

const pipeline = createSpritePipeline2D(canvas, { maxTextures: 4, capacity: 512 })
pipeline.resize(320, 240, 2)
const star = pipeline.sprite(pipeline.createTexture(starImage))
const moon = pipeline.sprite(pipeline.createTexture(moonImage))
const mask = pipeline.createTexture(maskImage)
const layer = pipeline.createRenderTexture(320, 240)
star.x = 60
moon.y = 48
pipeline.render([moon, star], layer)
pipeline.apply(layer, [
  { type: 'mask', texture: mask },
  { type: 'outline', radius: 2, color: [1, 1, 1, 1] },
  { type: 'glow', radius: 8, color: [0.3, 0.8, 1, 0.9] },
])
// 页面卸载时调用 pipeline.dispose()，连同中间纹理一起释放。
```

- `createTexture` 接受已解码图片、画布或 `{ width, height, pixels: Uint8Array }`（直通 RGBA8，左上起行）。一张图创建一次，多精灵共享句柄。原图同尺寸变化后调用 `updateTexture`。精灵可传图集帧，支持裁边、旋转、分辨率和锚点。`render` 按数组顺序覆盖目标并返回精灵批次数。达到顶点容量或用完纹理槽时才换批，不能靠纹理排序减少绘制。`maxTextures` 是实际槽数，最多 8。
- `render(sprites, target?, dirty?)` 和 `apply(source, filters, target?, options?)` 不传目标就输出到主画布。离屏使用纹理像素坐标，主画布使用逻辑坐标。`apply` 默认全图处理，最后一步缩放到输出尺寸，返回实际滤镜遍数。空数组为直接复制。`mask` 使用整张遮罩的 alpha，可指定 `invert: true`。`blur` 和 `glow` 默认各两遍；`outline` 取八方向邻域；半径是输入像素，轮廓和光晕需要预留透明边距，超出目标会裁掉。`colorMatrix` 接受行主序 4×5 的 `matrix`，作用于直通 RGBA，末列偏移为归一化值。
- `options.scale` 可取 `1`、`0.5`、`0.25`。只对模糊和辉光降采样，最后恢复输出尺寸，辉光叠加在清晰原图上。额外的缩放与合成也计入 `pipeline.filterPixels`。`createAdaptiveFilterQuality2D(预算毫秒)` 默认目标 60 Hz，给 `sample` 传入实际帧间隔，返回当前比例。每 12 次有效采样中至少 4 次超过预算的 115% 就降一档，连续 4 个窗口不超该阈值才升一档。中断后可用 `reset()` 重新开始。
- `const box = createEffectRegion2D({ x, y, width, height })` 创建可复用区域，可修改 `box.rect`。左上角为原点，单位为输入像素，向外取整并裁到图内。`options.area` 限定滤镜输出范围；`options.dirty` 表示输入变化范围，按滤镜半径向外扩展，二者可组合。`updateTexture(image, box)` 可局部上传同尺寸 RGBA8 原图。
- 增量重绘时，给 `render` 传完整精灵列表及覆盖移动前后位置的 `dirty`，再给 `apply` 传对应的 `options.dirty`。仅已初始化、保留上次结果的 FBO 可以增量更新；首次、主画布和读回路径均全量重建。切换输入句柄、移动选区或更改采样比例时会自动重建输出。更换滤镜、修改滤镜参数或遮罩、调整输入尺寸时，省略 `dirty` 重画一次。
- 同一纹理不能既读又写，也不能跨管线复用。`resizeRenderTexture` 改变尺寸后须重绘，`release(texture)` 可提前释放。上下文恢复后从原图重新上传，离屏内容须在 `onRestored` 重建。`offscreenBackend` 为 `framebuffer` 时不读回；没有附件 API 时默认 `unavailable`，仍可直接批绘。临时纹理按尺寸复用，最多保留六张。没有附件 API 或分配时发现附件不完整时，显式设置 `allowReadback: true` 可在支持透明像素读回的宿主使用 `readback`，会同步往返 CPU，目标不能大于画布物理尺寸，适合静态缓存和功能对照，不能当作 GPU 性能成绩。

## 单图集批绘
大量精灵共用一个图页时，可从 `/2d` 具名导入 `createSpriteBatch2D`，绑定单独的 WebGL 1 画布。微信示例：「重力反弹」→「体验 WebGL 图集星轨」。只用 `createRenderer2D` 的页面仍走 Canvas 2D，不会自动获取 WebGL 上下文。

```ts
import { createSpriteBatch2D, sliceSpriteSheet } from '@wevu/pixijs'

const frames = sliceSpriteSheet(sheet, 4)
const batch = createSpriteBatch2D(canvas, sheet, { capacity: 1000 })
batch.resize(width, height, pixelRatio)
for (let i = 0; i < 1000; i++) {
  const star = batch.add(frames[i % 4].frame)
  star.x = i % 40 * 8
  star.y = Math.floor(i / 40) * 8
}
batch.render()
```

- 一批一张已解码的图片或离屏画布，按添加顺序透明合成。用 `atlas.frame(name)` 或 `sliceSpriteSheet` 的只读帧，支持裁边、旋转打包、分辨率、锚点和负缩放。换帧直接赋值 `star.frame`，不要修改帧描述本身。跨图页、复杂混合、九宫格或节点拾取请用 Canvas 2D 场景树。
- 容量默认 256，上限 16384。每个槽预留 80 字节 CPU 顶点和 92 字节 GPU 顶点及索引，精灵对象按需分配。满批继续添加会抛错。`batch.release(star)` 归还单个对象并保持顺序；成批重发用 `batch.clear()`，归还后不可再使用旧引用。
- `render()` 清空整张画布，非空时只上传可见顶点并绘制一次。图页像素变化后调用 `updateTexture()`，不能改变图页尺寸。静态页面可用 `onRestored` 请求重绘。使用 `page.mount` 时由页面管理生命周期，手动使用需在结束时 `batch.dispose()`。

### 可选 GPU 实例化

从同一 `/2d` 入口导入 `createInstancedSpriteBatch2D` 替代 `createSpriteBatch2D`，其余用法不变。`batch.backend` 返回实际使用的 `'instanced'` 或 `'indexed'`。WebGL 1 需要 `ANGLE_instanced_arrays`；缺少扩展或初始化探测失败时回退到索引批绘，上下文恢复后重新检测。只导入原入口不会打包实例着色器。

实例路径在 GPU 上完成旋转、缩放与四角展开，每个可见精灵每帧提交 32 字节变换数据。UV 每槽另占 16 字节，首次或帧变化时上传；隐藏、移除导致后续可见槽前移时，同样更新变化区间。两种路径都保留添加顺序。

### 连续粒子数组

`createParticleBatch2D` 面向固定槽位、同图页、频繁移动的粒子。与对象批绘不同，它不压紧或重排槽位；`count` 指定从槽 0 开始的活跃数量，初始为 0。`alpha` 默认为 1，设为 0 隐藏。缩减 `count` 保留数据，重新启用的槽位会自动同步。

```ts
import { createParticleBatch2D } from '@wevu/pixijs'

const particles = createParticleBatch2D(canvas, sheet, { capacity: 1000 })
particles.resize(320, 320, 1.5)
particles.setFrame(0, frame, { width: 12, height: 12, anchorX: 0.5, anchorY: 0.5 })
particles.count = 1
particles.x[0] = particles.y[0] = 160
particles.rotation[0] = Math.PI / 4
// 只改变所有粒子的位置时，用 particles.commitPositions() 代替完整提交。
particles.commit(0, 1)
particles.setOrbit(0, 80, Math.PI / 2)
particles.time = 1
particles.render()
```

- `x`、`y`、`rotation`、`alpha` 是四个连续的 `Float32Array` 视图。修改后调用 `commit(start, length)`，省略参数表示全部活跃槽。一次渲染前的多次标记合并为一个范围。满容量连续更新时一次上传，每粒子 16 字节；局部更新按分量分别上传。`setFrame()`、`setOrbit()` 自动标记静态数据，每槽 40 字节。
- `rotation` 为弧度，建议先把很大的相位归约到 ±π。轨道角度为 `rotation + time × angularVelocity`，粒子朝向随角度旋转。中心为 `(x, y)`，半径与角速度默认 0。实例路径下仅更新时间不上传顶点；普通 WebGL 1 路径在 CPU 展开同样的轨道，仍需整批提交。用 `backend` 区分两条路径。结束时调用 `dispose()`。
- 在 Wevu 页面中可用 `useGraphicsPageLite({ frameClock: 'canvas' })` 让多块画布共用第一块可绘制且提供成对帧接口的节点。折叠或重挂后切换时钟，没有合适节点时回退到原调度。默认 `'auto'` 保持原有行为。

### 微信帧调度对照

`pnpm --filter wevu-graphics-particles build:benchmark` 单独生成 `dist/benchmark`，不改变常规包的页面清单。以该目录为小程序根目录，在微信开发者工具中预览扫码。手机上每组预热 2 秒、采样 6 秒；开发工具只走缩短的流程校验。切到后台会丢弃当前组数据，回前台重新预热。

默认固定 480×480 像素和同一图集，在同一时钟下分四档轮换对象实例、数组直写和 GPU 轨道。直写把数组写入计入轨道循环，「属性」仅计提交标记；GPU 轨道只更新时钟，两者都应比较总工作耗时。用 `run?mode=instancing` 比较索引与实例路径，`run?mode=scheduling` 比较定时器和可用的 RAF。「回退」不是实例化成绩。`onTiming(packMs, submitMs)` 仅在显式传入时读时钟，分别测批绘顶点打包与 WebGL 调用耗时。每个回调间隔配对上一次的工作时间，「剩余」包含调度、宿主和其他任务的时间，不等同于纯等待。FPS 是回调频率，提交耗时不等于 GPU 执行时间。

## 只加载画布与帧循环

- 普通页面按名称导入 `useGraphicsPageLite()`（手动传生命周期用 `createGraphicsPageLite()`）。`mount` 仍管理布局、折叠、重挂载、坐标换算和卸载，第二个回调参数只提供 `active`、`onFrame`、`invalidate`。需要 `bindTouch`、图片、JSON 或资源包时使用完整版。
- 轻量页面默认 `renderMode: 'scene'`：场景时钟仅刷新自己的画布。若一个回调同时改变其他画布，调用页面的 `invalidate()`，或改用 `renderMode: 'page'`。完整版默认 `'page'`，多层场景可显式选择 `'scene'`。页面级动画、`update()` 和 `invalidate()` 始终覆盖全部可绘制画布。
- 微信小游戏从 `@wevu/pixijs/game` 具名导入 `startMiniGameLite`，沿用布局、输入、生命周期和 `frameMode: 'on-demand'`。上下文只提供 `createOffscreenCanvas`、`createPath2D`、`invalidate`、`invalidateLayout`、`onFrame`；需要下载、音频、存档等服务时改用 `startMiniGame`。
- 页面优先使用宿主成对提供的全局 `requestAnimationFrame` 和 `cancelAnimationFrame`，否则从下一帧的等待时间中扣除当前帧耗时。没有订阅或重绘请求时不排帧。

## 同一份玩法，换一个入口

编写 `createGame(canvas, context)`，返回 `resize(viewport)`、`frame(seconds)`，按需实现触屏 `input(kind, x, y, pointerId)`、实体键盘 `keyInput(kind, event)` 和 `dispose()`。逻辑坐标不乘 DPR；素材用 `context.loadImage`、`context.loadJson` 和 `context.loadFont`，小型本地存档用 [`context.createSave`](#跨端小型本地存档)。不要在玩法文件里直接访问 `wx` 或 `document`。

所有启动函数都从 `@wevu/pixijs/game` 命名导入。每个目标的入口只导入自己用到的函数，交给构建器按 ESM 的命名导入裁剪其他宿主适配；不要在同一个入口导入全部启动函数再在运行时选平台。小游戏项目导入构建后的 `game.js`，例如[微信小游戏的模块化规则](https://developers.weixin.qq.com/minigame/dev/guide/base-ability/module.html)不支持直接从 `node_modules` 引入。见[七个入口的产物检查](../../apps/wevu-graphics-games/README.md#检查各宿主的入口包)。

```ts
// 微信小游戏的 game.js 入口
import { startMiniGame } from '@wevu/pixijs'
import { createGame } from './game'

startMiniGame(createGame)
```

```ts
// H5：HTML 提供 <canvas id="game">，并用 CSS 设置实际宽高。
import { startWebGame } from '@wevu/pixijs'
import { createGame } from './game'

const stop = startWebGame(createGame, { canvas: document.querySelector<HTMLCanvasElement>('#game')! })
// 所在页面或组件卸载时调用 stop()。
```

七个入口都把已创建的画布放在第二个参数的 `{ canvas }`，不传裸画布或选择器。原生小游戏可以省略选项，由宿主创建上屏画布；已有上屏画布时传入它，不再申请另一块画布。H5 和 App WebView 必须提供页面中的 `HTMLCanvasElement`。

H5 画布应已挂载、有非零 CSS 内容宽高，并设置 `touch-action: none`。库处理鼠标／触屏坐标、画布像素比、尺寸变化和文档前后台；不会创建屏幕 Canvas、改动页面布局或接管 App 外壳。素材路径相对于页面 URL 解析；部署时让文件随页面同源，或配置服务器 CORS。小游戏分包、原生转发、截图临时文件等宿主能力不是 H5 或 App WebView 契约。

已启动的画布如果被 `display: none` 收起或布局宽高变为零，库会暂停本局帧循环和音效、取消当前输入。画布恢复尺寸且页面在前台后继续，不销毁场景；只收起和展开画布不会重新应用挑战链接。启动时仍需提供非零尺寸。仅透明、滚出视口或用 CSS 变换缩小的画布不算收起。

画布有 CSS 边框或内边距时，`resize(viewport)` 和输入都以绘制内容区为准，支持 `content-box` 与 `border-box`。边框和内边距不触发游戏的按下或滚轮；从内容区开始的拖动仍可移出并正常松手。宿主用 CSS 平移或按轴正向缩放时，只改变显示尺寸，不改变玩法逻辑宽高、DPR、鼠标原始移动量或滚轮增量。画布或祖先的旋转、翻转、倾斜及透视不在此坐标契约内。

若运行中只移动内边距的位置、内容宽高不变，例如左右内边距互换，可在更新 CSS 后调用 `context.invalidateLayout()` 重新测量输入原点。

全屏 H5 或 App WebView 可在页面的 `<meta name="viewport">` 加上 [`viewport-fit=cover`](https://webkit.org/blog/7929/designing-websites-for-iphone-x/)。库读取画布所属文档的 CSS 安全区，把与画布重叠的部分交给 `resize(viewport)` 的 `topInset`、`bottomInset`、`leftInset` 和 `rightInset`。玩法与原生小游戏共用布局回调；已经由页面或 App 外壳让出的空间不会重复扣除。安全区不会改变画布尺寸、像素倍率或触点原点。未启用铺满屏幕或浏览器没有给出安全区时，不额外留白。

宿主或容器没有通知布局变化时，在新尺寸可读取后调用 `context.invalidateLayout()`。类似 [PixiJS 的 `queueResize()`](https://github.com/pixijs/pixijs/blob/v8.16.0/src/app/ResizePlugin.ts)，同一帧内的请求合并，复用游戏自己的帧调度；在绘制前重新测量，只有布局确实变化才调用 `resize(viewport)`。小游戏和 H5／App WebView 使用同一个方法。它不改变窗口大小或方向、不启动轮询；后台不请求帧，恢复时用最新布局。只需重绘而不重新测量时，用 `context.invalidate()`。

微信折叠屏（基础库 3.18.0 起）收到 [`wx.onFoldStateChange`](https://developers.weixin.qq.com/minigame/dev/api/base/system/wx.onFoldStateChange.html) 后也走这条合帧路径。折叠事件只标记布局待更新；下一前台帧重新读取窗口与安全区，不用折叠状态推测尺寸。业务仍只实现 `resize(viewport)`。宿主缺少任一注册或解绑接口时不主动监听；停局只移除本局监听，不影响应用自己的回调。

原生小游戏报告的 `safeArea.left/right` 在可确认时也通过 `resize(viewport)` 提供为 `leftInset/rightInset`：窗口须横向占满屏幕，且安全区域落在宿主报告的屏幕内。窗口较窄、缺少屏幕信息、或竖屏坐标越出当前横屏时，不猜测窗口的横向偏移；仍可通过 `layout` 单独覆盖任一边。H5／App WebView 仍从所处文档获取安全区。

用 `getViewportContent(viewport)` 计算安全区内的 `{ x, y, width, height }`。小游戏从 `@wevu/pixijs/game` 导入，在 `resize(viewport)` 中调用；普通页面从 `@wevu/pixijs` 导入，可直接传布局回调的 `size`（没有留白时得到整个画布），也可提供自己测得的逻辑留白。第二个参数可复用已有矩形。留白耗尽某一轴时该轴尺寸为 `0`；不缩小画布，不改变 DPR，也不平移输入坐标。

与 [PixiJS `ResizePlugin`](https://github.com/pixijs/pixijs/blob/v8.16.0/src/app/ResizePlugin.ts) 一样，先确定实际画布尺寸，再布局场景。这里仅使用已经由[微信](https://developers.weixin.qq.com/minigame/dev/api/base/system/wx.getWindowInfo.html)、[抖音](https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/api/javascript-api/foundation/system/system-information/tt-get-system-info-sync)、[支付宝](https://opendocs.alipay.com/mini-game/6cc95671_my.getWindowInfo)、[小红书](https://miniapp.xiaohongshu.com/doc/DC991559)或 WebView 适配层归一化的留白，不新增 SDK 调用。[《火把地牢》](../../apps/wevu-graphics-games/src/games/dungeon.ts)在内容区对齐棋盘，[《弯道冲线》](../../apps/wevu-graphics-games/src/games/kart.ts)只在内容区内开始触控，已经按住的拖动仍可移出并正常结束。

H5 和 App WebView 的挑战链接也使用 `enter(entry, reason)`：例如打开《浮阶谜径》的 `index.html?bridge=2`，`enter(entry, 'start')` 会在首帧前收到 `entry.query.bridge === '2'`。读取的是画布所属文档 URL 的查询参数；值保持字符串，同名参数取最后一个，不读取 `#` 后的片段，也不伪造原生场景值。仍在后台初始化时不会请求首帧，直到文档可见。

普通回到页面不会重放入口。URL 查询改变后，下一次回到前台才会向 `resume` 交付新的入口；清空查询时收到不含 `query` 的入口。仅改变键顺序或等价的 URL 编码，不算新的挑战。页面可见时修改地址不会立即重开游戏。App 如何打开该 URL 由 WebView 容器决定，库不注册系统深链或接管路由。

### 暂停时保存进度

在游戏对象上实现 `suspend()`，就能在宿主暂停本局时同步存档或暂停自管资源，不用在玩法里分别注册 [微信 `wx.onHide`](https://developers.weixin.qq.com/minigame/dev/api/base/app/life-cycle/wx.onHide.html)、其他小游戏的后台事件或浏览器事件。H5／App WebView 收起画布、文档隐藏或收到 [`pagehide`](https://developer.mozilla.org/en-US/docs/Web/API/Window/pagehide_event) 时按同一规则暂停。从历史缓存恢复时，收到 `pageshow`、文档可见且画布可绘制后才恢复；同时收到 `visibilitychange` 不会重复通知玩法。

库先取消待绘制的帧、释放音效、停止向玩法派发加速度采样并取消仍按住的输入，然后调用一次 `suspend()`。如果启动时宿主已在后台，顺序为 `enter(..., 'start')`、`suspend()`，不绘制首帧；恢复仍通过 `enter(..., 'resume')`。`stop()` 清理时调用 `dispose()`，不会再发送暂停通知。`suspend()` 不等待异步任务，也不会替玩法自动存档；小型进度可直接用 [`createSave()`](#跨端小型本地存档) 写入。

若一个触摸批次或一组按键取消中同步发生前后台切换，库会等该批输入完成，再通知仍在后台的玩法。如果输入回调中途抛错，库保留原异常，不用半清理的状态触发存档。

### 前台屏幕常亮

体感或很少触屏的玩法可在 `createGame()` 的返回值设置 `keepScreenOn: true`。默认不申请。库在前台申请常亮，隐藏画布、切到后台或停局时释放本局请求，回前台再申请。宿主不支持或拒绝时仍正常运行，不循环重试或改动系统设置。

接入[微信](https://developers.weixin.qq.com/minigame/dev/api/device/screen/wx.setKeepScreenOn.html)、[抖音](https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/api/device/screen-intensity/tt-set-keep-screen-on)、[支付宝](https://opendocs.alipay.com/mini-game/08ung3?pathHash=6864c6e0)和支持 [Screen Wake Lock](https://developer.mozilla.org/en-US/docs/Web/API/Screen_Wake_Lock_API) 的 H5／App WebView（需要安全上下文并受宿主权限限制）。支付宝文档要求基础库 2.1.15、客户端 10.1.8 或更高，适用主体为企业。同一原生 SDK 的多局游戏共享常亮开关，最后一局离开前台才关闭。若项目已直接管理原生常亮开关，请不要同时启用此字段；原生接口无法读取或恢复外部设置。其他小游戏宿主不会猜测同名接口。

### 查询与监听网络状态

在游戏对象上实现 `networkChange(online)`，就能用同一份玩法显示离线提示。接入 [微信](https://developers.weixin.qq.com/minigame/dev/api/device/network/wx.onNetworkStatusChange.html)、[抖音](https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/api/javascript-api/device/network/tt-on-network-status-change)、[支付宝](https://opendocs.alipay.com/mini-game/08ung1?pathHash=32a4f746)小游戏和 H5／App WebView 的浏览器 [`online` / `offline`](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/onLine) 事件。只有宿主同时支持注册和解绑时才监听；停局只移除本局监听。百度、京东、小红书不绑定未确认的接口。

进入关卡或手动刷新时，可 `await context.getNetworkStatus()` 读取一次状态。`true` 表示宿主报告有连接，`false` 表示明确离线，`undefined` 表示未知、不支持、查询失败或停局。只在结果为 `false` 时显示离线提示；这不是服务器探活。支持 [微信 `wx.getNetworkType`](https://developers.weixin.qq.com/minigame/dev/api/device/network/wx.getNetworkType.html)、[抖音 `tt.getNetworkType`](https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/api/javascript-api/device/network/tt-get-network-type)、[支付宝 `my.getNetworkType`](https://opendoc.alipay.com/mini-game/08ujw5?pathHash=613f1df1) 和 H5／App WebView 的 `navigator.onLine`。百度、京东、小红书的既有入口不会猜测查询接口。

同一局的并发查询合并，完成后不缓存。查询不会触发 `networkChange` 或自动重绘；如果玩法同时监听网络变化，应以更新的事件为准，不要用较早发出的查询覆盖它。

库不主动查询初始状态。前后台均可按宿主通知收到变化，连续相同的布尔状态只通知一次；Wi‑Fi 切到移动网络若仍保持连接，不单独通知。库不会探测、发起重试或暂停游戏；具体请求成败仍以请求结果为准。

### 支持状态

目标六端沿用 weapp-vite 的小程序平台清单。普通小程序的页面 API 不作为独立小游戏接入证据。

| 目标 | 当前入口或接入依据 | 验收范围 |
| --- | --- | --- |
| 微信小游戏 | `startMiniGame`、[原生 Canvas](https://developers.weixin.qq.com/minigame/dev/api/render/canvas/wx.createCanvas.html)：首个画布是屏幕，后续画布离屏 | [微信开发者工具验收](../../apps/wevu-graphics-games/README.md#微信开发者工具验收)：《浮阶谜径》3D 通关和重开；《火把地牢》2D 通关和重开，另测缺图时的矢量火焰与走格；手机真机未验 |
| H5 | `startWebGame`、浏览器 `HTMLCanvasElement` 和 Pointer Events | 《火把地牢》在 Chromium 验证鼠标、触屏、重开和缩放；《浮阶谜径》验证挑战链接和回前台 |
| App | [iOS 与 Android 离线示例](../../apps/wevu-graphics-games/README.md#验收-app-webview)使用同一份 H5 产物和 `startWebGame`，由 WebView 读取包内资源 | `test:app` 从源码重建后串行验收两端，覆盖离线素材、前后台、通关重开和结束 App 进程后恢复最高分；手机真机未验 |
| 抖音小游戏 | `startDouyinGame`、[原生画布与首帧](https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/guide/dev-guide/newbie-tutorial)、[窗口尺寸](https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/api/javascript-api/foundation/system/system-information/tt-get-system-info-sync) | 《火把地牢》有抖音构建产物；Chromium 以 `tt` 形态回归，抖音 IDE 和手机未验 |
| 支付宝小游戏 | `startAlipayGame`、[原生 Canvas](https://opendocs.alipay.com/mini-game/091o6p?pathHash=14a5404f)、[原生触摸](https://opendocs.alipay.com/mini-game/08urvd?pathHash=f1a08050)；不套用支付宝普通小程序或微信小游戏配置 | 《火把地牢》有支付宝构建产物；Chromium 以 `my` 形态回归，支付宝 IDE 和手机未验 |
| 小红书小游戏 | `startXiaohongshuGame`，按官方文档适配 `xhs`；[小游戏官方概述](https://miniapp.xiaohongshu.com/doc/DC102989)仍写明暂不支持接入 | 《火把地牢》《浮阶谜径》已有构建产物，通过 Chromium 的 `xhs` 模拟，未验证小红书 IDE、客户端或发布 |
| 京东小游戏 | `startJdGame`、[原生画布](https://mp-docs.jd.com/doc/minigame/gamdedev/gameapi/2992)和[小游戏工程](https://mp-docs.jd.com/doc/minigame/gamdedev/gameguide/3232) | 有《火把地牢》《榫卯营造》《弯道冲线》产物；仓库的 `test:jd` 和 `test:jd-roof` 只在 Chromium 模拟验收前两个，京东 IDE 和手机未验 |
| 百度小游戏 | `startBaiduGame`、[官方小游戏工程](https://smartprogram.baidu.com/docs/game/tutorials/howto/dev/)和[原生 Canvas](https://smartprogram.baidu.com/docs/game/api/render/createCanvas/) | 《火把地牢》《浮阶谜径》有百度构建产物；Chromium 以 `swan` 形态回归，百度 IDE 和手机未验 |

适配层借鉴 [PixiJS `DOMAdapter`](https://github.com/pixijs/pixijs/blob/v8.16.0/src/environment/adapter.ts) 将环境操作集中，以及 [PixiJS `Application`](https://github.com/pixijs/pixijs/blob/v8.16.0/src/app/Application.ts) 用单一入口组织生命周期。不同的是，每局游戏持有自己的宿主，不用 `set()` 更换全局环境，也不把浏览器 DOM、渲染后端或微信原生能力强制加给所有端。

事件层也借鉴 PixiJS [EventSystem](https://github.com/pixijs/pixijs/blob/v8.16.0/src/events/EventSystem.ts) 的做法：统一触点和坐标，再由同一场景做命中判断。不在玩法里绑定平台事件，也不引入 DOM 冒泡、全局 ticker 或平台同名 API 的兜底代理。

素材层借鉴 PixiJS [Loader](https://github.com/pixijs/pixijs/blob/v8.16.0/src/assets/loader/Loader.ts) 的加载 Promise 去重：玩法使用 `loadImage`、`loadJson` 等具体动作，不配置平台 URL 重写、全局加载器或解析器。图像缓存由游戏实例持有；失败不会变成缓存成功。

## 在 weapp-container 中使用

从 `@wevu/pixijs/game` 导入 `startContainerGame(createGame)`，也可传第二个参数 `{ canvas }`。容器只有一张屏幕画布时，`createOffscreenCanvas()` 返回 `undefined`。同步存档、按键和内存警告按宿主能力启用。

容器的同步文件系统不一定能读取清单中的图片。用 Vite 的 `?inline` 导入 PNG 后，将生成的地址传给 `startContainerGame(createGame, { imageSources: { 'assets/fleet.png': fleetUrl } })`。玩法仍按 `context.loadImage('assets/fleet.png')` 加载，清理缓存也使用原路径。未映射的路径原样交给宿主。

触点自动从 `game.event` 的 `x/y` 和 `timestampMs` 转为逻辑坐标和 `timeStamp`。需要任意方向的快划时，使用 `createFlickGesture({ threshold: 36, maxDurationMs: 250, onFlick(dx, dy, pointerId) { … } })` 作为 `input`，回调得到净位移而不是四方向枚举。取消、过慢或移回原点的手势不会触发；换场景时调用 `reset()`。

## 在抖音小游戏中使用

```ts
import { startDouyinGame } from '@wevu/pixijs'
import { createGame } from './game'

startDouyinGame(createGame)
```

入口复用窗口逻辑像素、`tt.onTouch*`、前后台和原生帧调度。宿主第一个 Canvas 上屏；如果项目已创建上屏画布，用 `startDouyinGame(createGame, { canvas })`，不要再获取一张当作屏幕。停止上一轮再复用原画布。返回的停止函数解除当前实例的监听。

基础库 3.66.0 起，支持[转屏监听](https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/api/javascript-api/device/orientation/on-device-orientation-change)且可移除监听的宿主，在转屏后会按实际窗口尺寸更新同一个 `resize(viewport)`。库不主动转屏，也不把方向值当作尺寸。较旧或不支持监听的宿主仍可在新尺寸可读取后调用 `context.invalidateLayout()`。

冷启动和回前台的 `enter` 可读取 `query` 和可用的 `referrerInfo`；抖音 `scene` 是字符串，不强转成微信的数字场景值。需要平台专属字段时留在入口层处理。

参考 [PixiJS `EventSystem`](https://github.com/pixijs/pixijs/blob/v8.16.0/src/events/EventSystem.ts) 在拾取前统一坐标：`startDouyinGame` 优先使用完整的 `clientX/clientY`，也支持官方 [Touch](https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/api/javascript-api/foundation/system/click-event/touch) 的 `screenX/screenY`。窗口全屏，或横向占满屏幕且宿主给出有效 `screenTop` 时，库把屏幕坐标换成窗口坐标，再应用游戏布局缩放。原点不明时不猜测安全区偏移，也不乘 DPR；玩法仍收到相同的逻辑坐标。

图片用 `tt.createImage`，字体用 `tt.loadFont`；文本和二进制从抖音[文件管理器](https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/api/file/file-system-manager/file-system-manager-read-file)读取，包内路径按项目根解析，读取失败的 `Error` 保留文件路径和宿主原因。`loadBytes` 读完整文件后才按需切片，因为公开的 `readFile` 契约没有读取区间选项。支持[原生下载](https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/api/network/download/tt-download-file)和[原生分包加载](#按需加载小游戏分包)，不接管分享和音频。如何构建导入见[小游戏示例](../../apps/wevu-graphics-games/README.md)。

## 在支付宝小游戏中使用

```ts
import { startAlipayGame } from '@wevu/pixijs'
import { createGame } from './game'

startAlipayGame(createGame)
```

如果项目已创建上屏画布，传入 `startAlipayGame(createGame, { canvas })`；返回的函数用于停止并解除当前游戏的监听。支付宝的 [`my.onTouchEnd`](https://opendocs.alipay.com/mini-game/08ux41?pathHash=3a6b61f2) 返回还在屏幕上的触点，入口根据触点 ID 计算变化，抬起和取消使用最后已知位置。玩法不用自行维护触点，也不依赖模拟的 `wx`。

窗口与安全区优先读取 [`my.getWindowInfo`](https://opendocs.alipay.com/mini-game/6cc95671_my.getWindowInfo?pathHash=c369f8d3)，旧宿主沿用 `my.getSystemInfoSync`。触点坐标会按窗口原点换算成游戏坐标。

`enter(entry, 'start')` 优先读取[本次进入参数](https://opendocs.alipay.com/mini-game/1fcb94b4_my.getEnterOptionsSync)（官方标注为企业主体、基础库 2.1.15 起）；没有此接口的宿主继续读取[冷启动参数](https://opendocs.alipay.com/mini-game/093j2b)。本次进入没有 `query` 时不会重放冷启动参数。

已有实例回前台时，`enter(entry, 'resume')` 接收本次前台事件的参数。两者都保留 `query` 和 `referrerInfo`，不把支付宝字符串 `scene` 当作微信数字场景。

素材继续用 `assets/...`，按小游戏包根目录解析。图片和字体走 `my.createImage`、`my.loadFont`；使用[文件管理器](https://opendocs.alipay.com/mini-game/08urvh?pathHash=b00166fe)读取包内文本或二进制时，用项目根目录的 `mini.project.json` 的 `include` 声明素材路径。原生字节区间读取要求支付宝 10.5.16 或更新版本。可以用 `downloadAsset()` 下载远程素材，也可[按需加载分包](#按需加载小游戏分包)；入口不接管分享或音频。构建与导入见[小游戏示例](../../apps/wevu-graphics-games/README.md)。

## 在百度小游戏中使用

```ts
import { startBaiduGame } from '@wevu/pixijs'
import { createGame } from './game'

startBaiduGame(createGame)
```

已有上屏画布时传入 `startBaiduGame(createGame, { canvas })`，返回的函数可停止游戏并解除当前实例的监听。入口使用 `swan.getSystemInfoSync`、[全局帧调度](https://smartprogram.baidu.com/docs/game/api/render/framerate/)和[原生触点](https://smartprogram.baidu.com/docs/game/api/system/touchEvents/)；百度直接提供 `changedTouches` 和容器内坐标，`timestamp` 被统一为玩法的 `timeStamp`。冷启动和回前台保留数字 `scene`；回前台的百度 `appKey` 不冒充 `referrerInfo.appId`。

图片和字体用 `swan.createImage`、`swan.loadFont`，包内文件使用[项目根目录路径](https://smartprogram.baidu.com/docs/game/tutorials/file_system/index/)（如 `assets/torch.json`）。百度与抖音的文件接口都不接受区间参数：`loadBytes` 仅在请求子区间时切片。支持[短音效](#跨端短音效)、[原生分包加载](#按需加载小游戏分包)和[原生菜单转发](#原生菜单转发)。构建与 IDE 导入见[小游戏示例](../../apps/wevu-graphics-games/README.md)。

## 在京东小游戏中使用

```ts
import { startJdGame } from '@wevu/pixijs'
import { createGame } from './game'

startJdGame(createGame)
```

首次调用 [`jd.createCanvas()`](https://mp-docs.jd.com/doc/minigame/gamdedev/gameapi/2992) 创建上屏画布，其余画布离屏。如果项目已创建上屏画布，传入 `startJdGame(createGame, { canvas })`；返回的停止函数只解除本局监听。入口使用[原生触点](https://mp-docs.jd.com/doc/minigame/gamdedev/gameapi/3014)和[前后台事件](https://mp-docs.jd.com/doc/minigame/gamdedev/gameapi/3202)，窗口信息优先取自 [`jd.getWindowInfo()`](https://mp-docs.jd.com/doc/minigame/gamdedev/gameapi/2988)。官方基础 API 要求京东 App 13.2.0 起；[窗口变化事件](https://mp-docs.jd.com/doc/minigame/gamdedev/gameapi/3209)从 15.7.0 起支持，且只在半屏模式触发。

用 `loadImage()` 加载图片，`loadJson()` 读取 UTF-8 JSON，`loadBytes()` 用[文件管理器](https://mp-docs.jd.com/doc/minigame/gamdedev/gameapi/3213)原生读取字节区间。支持远程下载、[分包素材](#按需加载小游戏分包)和[原生菜单转发](#原生菜单转发)。小型存档和短音效继续用 `createSave()`、`playSound()`；当前入口不接管字体。构建见[小游戏示例](../../apps/wevu-graphics-games/README.md)；京东真机预览须使用独立的小游戏 AppID 和[上传密钥](https://mp-docs.jd.com/doc/minigame/gamdedev/gamedevtools/3036#heading-1)。

## 在已有的小红书小游戏工程中试用

```ts
import { startXiaohongshuGame } from '@wevu/pixijs'
import { createGame } from './game'

const stop = startXiaohongshuGame(createGame)
```

入口使用小游戏的 [`xhs.createCanvas()`](https://miniapp.xiaohongshu.com/doc/DC587000)、[触点事件](https://miniapp.xiaohongshu.com/doc/DC025551)和 [前后台事件](https://miniapp.xiaohongshu.com/doc/DC095600)。项目已经创建上屏画布时，传入 `startXiaohongshuGame(createGame, { canvas })`；停局只移除本局绑定的监听。`enter()` 在启动和回前台时都保留 `path`、`query` 和数字 `scene`；字符串场景不透传，也不转换成数字。包内图片用 `loadImage('assets/icon.png')`，路径相对[游戏包根目录](https://miniapp.xiaohongshu.com/doc/DC553443)，不是模块目录。

入口接入窗口、画布、图片、触控、前后台、入口参数、[原生菜单转发](#原生菜单转发)、[普通分包](#按需加载小游戏分包)、[触感反馈](#跨端触感反馈)、[短音效](#跨端短音效)和[存档读写](#跨端小型本地存档)。远程图片沿用 `loadImage({ url })`；用 `downloadAsset(url)` 可取得宿主返回的路径。不接入文件读取，也不把普通小程序当作小游戏。构建、模拟命令和权限说明见[小游戏示例](../../apps/wevu-graphics-games/README.md#小红书小游戏构建与模拟)。

小型图集可将 JSON 随玩法打包，再用 `createSpriteAtlas(await context.loadImage('assets/torch.png'), atlasData)` 装配。这样不依赖宿主读取文本文件。《火把地牢》在六个小游戏、H5 和 App WebView 都用同一套写法，只有启动入口不同。

## 在 Wevu 页面中使用

在模板中声明 `<canvas id="scene-2d" type="2d" />`，用 CSS 设置展开时的宽高。只有目标宿主支持 WebGL 时才声明 `<canvas id="scene-3d" type="webgl" />` 并注册下方 3D 场景。在同步 setup 中注册：

```ts
import { createRenderer2D, createScene3D, useGraphicsPage } from '@wevu/pixijs'

const graphics = useGraphicsPage()
graphics.mount('#scene-2d', createRenderer2D, ({ stage }) => {
  const card = stage.rect({ width: 80, height: 48, color: '#4655cc' })
  return ({ width, height }) => {
    card.x = (width - card.width) / 2
    card.y = (height - card.height) / 2
  }
})

// 仅在确认提供 WebGL 的宿主上注册。
const space = graphics.mount('#scene-3d', createScene3D, (scene) => {
  const cube = scene.box({ color: 0xFFB350, rotation: [0.3, 0, 0] })
  return {
    dispose: graphics.animate(600, (progress) => {
      cube.rotation[1] = progress * Math.PI / 2
    }),
  }
})
```

| 运行环境 | 普通页面使用的 Canvas API |
| --- | --- |
| 微信小程序 | [节点式 Canvas](https://developers.weixin.qq.com/miniprogram/dev/framework/ability/canvas)：`wx.createSelectorQuery().select(...).fields({ node, size, rect })`，支持 Canvas 2D 和 WebGL。 |
| 抖音小程序 | [Canvas v2](https://developer.open-douyin.com/docs/resource/zh-CN/mini-app/develop/component/canvas/canvas)：`tt` 的 [`fields`](https://developer.open-douyin.com/docs/resource/zh-CN/mini-app/develop/api/ttml/nodesref/nodesref-filelds) 读取节点和布局，基础库 1.78.0 起有 Canvas 2D 和 WebGL。 |
| 支付宝小程序 | [`my` 的节点查询](https://opendocs.alipay.com/mini/api/021zn2)从 `exec` 的结果读取 Canvas 和布局，使用[新版 Canvas 2D](https://opendocs.alipay.com/mini/01vzqv)；不把小游戏的 WebGL 能力当作普通页面能力。 |
| H5／App WebView | Weapp-vite Web 运行时提供 DOM Canvas。作为独立浏览器游戏运行时，用 `startWebGame`。 |
| 小红书、百度、京东普通小程序 | 不把旧式 `createCanvasContext()` 和 `draw()` 当作同步渲染器，也不借用小游戏 SDK。若目标环境确实提供兼容画布，可传 `useGraphicsPage({ resolveCanvas })`。 |

`resolveCanvas(selector)` 返回 `{ node, width, height, pixelRatio, left?, top? }`，也可返回 Promise。尺寸和可选原点是逻辑像素，`node` 必须是真正支持目标上下文的画布，不是已创建的绘图上下文。把宿主差异留在这个回调；场景、动画和拾取代码仍用同一套 `mount()`。传入它时不再读取默认宿主或 `query`。

可从仓库的[粒子实验台](../../apps/wevu-graphics-particles)入手：先运行 `pnpm --filter @wevu/pixijs build`，再对 `wevu-graphics-particles` 运行 `build`、`build:tt`、`build:alipay` 或 `build:web`。抖音开发者工具请导入 `dist/tt`，不要使用指向微信产物的项目配置。支付宝普通页面只挂载 2D 画布；微信、抖音和 H5 的示例也提供 3D 效果。

页面画布的像素倍率上限默认为 `2`，可通过 `useGraphicsPage({ maxPixelRatio: 1.5 })` 调整。上限须为正有限数，否则创建页面时会抛出 `RangeError`。设备像素比低于上限时不会被放大。

页面隐藏时暂停动画，显示时恢复并重新测量，卸载时释放资源。`graphics.animate(毫秒, progress => …)` 播放一次，`graphics.loop(周期毫秒, progress => …)` 持续循环，两者共用一个页面时钟，均返回停止函数。宿主提供标准 `performance.now()` 时，系统时间调整不会改变动画进度；其他宿主沿用 `Date.now()`。`graphics.update(() => …)` 只更新一帧，不保持空闲循环。`mount` 的第四个参数可单独处理当前画布的加载错误。

页面和小游戏共用 `createSpriteAnimation(spriteOrPlane, frames, { ticker: assets })`，再调用 `play()`。页面的 `assets` 来自 `mount()` 的第二个回调参数，小游戏则用启动回调里的 `context`。页面场景在折叠或切后台时暂停，恢复首帧从 `0` 秒步进，换画布或卸载自动解绑。若只移除精灵或贴片而保留场景，仍应调用 `pause()`。

自定义步进可用 `assets.onFrame(seconds => …)`，返回 `false` 或调用返回的取消函数结束。需要同时控制多块画布时，仍用页面级 `graphics.onFrame()` 或 `graphics.invalidate()`。场景订阅和页面的 `animate()`、`loop()` 共用同一个帧调度，不调用某一张原生 Canvas 的 `requestAnimationFrame()`。

`mount()` 的 setup 回调第二个参数是当前画布的 `assets`。可按与小游戏 `context.loadImage()` 相同的字符串／候选列表写法加载图片，不需要直接访问宿主 SDK：

```ts
graphics.mount('#scene-2d', createRenderer2D, ({ stage }, assets) => {
  void assets.loadImage(['assets/torch.webp', 'assets/torch.png']).then((image) => {
    if (assets.active) {
      stage.sprite(image)
      assets.invalidate()
    }
  }).catch((error) => {
    if (assets.active) {
      console.error(error)
    }
  })
})
```

同一张已解码图片可以交给 2D 精灵或当前画布对应的 3D 贴片，例如 `scene.plane({ texture: image })`。同一场景中的重复路径共享解码结果，不跨画布缓存；替换画布或卸载页面会清理缓存并拒绝尚未完成的等待。页面隐藏不释放素材。

微信、[抖音（基础库 1.87.0 起）](https://developer.open-douyin.com/docs/resource/zh-CN/mini-app/develop/api/canvas/v2/Canvas/Canvas.createImage)和[支付宝](https://opendocs.alipay.com/mini/api/createimage)普通页面使用 Canvas 节点的 `createImage()`，H5／App WebView 使用画布所属文档解码。路径原样传给宿主。H5／App WebView 使用匿名 CORS 加载跨域图片，服务器须允许该页面来源，才能用作 WebGL 贴图；不允许时会继续尝试下一个候选。`useGraphicsPage({ loadImage(canvas, source) { … } })` 可提供自定义解码器，仍复用场景缓存。该接口不把小红书、百度或京东的旧式绘图上下文转换为 Canvas 节点，也不代替小游戏的下载接口。

普通页面也可直接把场景的 `assets` 交给 `loadSpriteAtlas()`，不用自己请求 JSON、解析 `meta.image` 或处理候选回退：

```ts
import { createRenderer2D, createSpriteAnimation, loadSpriteAtlas } from '@wevu/pixijs'

graphics.mount('#scene-2d', createRenderer2D, ({ stage }, assets) => {
  void loadSpriteAtlas(['assets/torch.webp.json', 'assets/torch.json'], assets).then((atlas) => {
    if (assets.active) {
      const sprite = stage.sprite(atlas.image)
      createSpriteAnimation(sprite, atlas.animation('step'), { ticker: assets }).play()
    }
  }).catch((error) => {
    if (assets.active) {
      console.error(error)
    }
  })
})
```

改用 `createScene3D` 并创建 `scene.plane({ texture: atlas.image })`，即可给 3D 贴片播放同一组帧。已在构建时导入 JSON 的项目也可以用 `createSpriteAtlas(image, atlasData)`，不做运行时文件请求。

替换或卸载场景会停止整套图集的加载，即使图集正在等待调用方提供的图片 Promise，也不会把旧图集交给新场景。这不会中止由业务自行启动的图片请求。

`assets.loadJson(path[, decode][, { signal }])` 也可读取关卡等 JSON；并发调用共享文本读取，各自解析和取消。场景替换或卸载会拒绝该场景的等待，不再读取旧图集的图片。微信、[抖音](https://developer.open-douyin.com/docs/resource/zh-CN/mini-app/develop/api/file/file-system-manager/file-system-manager-read-file)和[支付宝](https://opendocs.alipay.com/mini/05mied)普通页面使用宿主 `getFileSystemManager().readFile({ encoding: 'utf8' })`，路径从包根写起，具体文件仍须随产物打包且宿主允许读取。H5／App WebView 通过画布所属文档的 `fetch` 读取，相对路径以该文档为准；跨源须配置 CORS。自定义 Canvas、私有 WebView 协议、或宿主不提供包内读取时，可传 `useGraphicsPage({ readAssetText })`，由应用决定文本来源。普通页面只接受字符串路径；小游戏的 `{ url }` 下载入口不变。

页面的 `assets.loadBundle()` 和小游戏的 `context.loadBundle()` 可用同一组带名称的加载器。图集、关卡数据和贴图在一个组合内并行加载，全部成功才返回对应键的结果；可用 `onProgress({ loaded, total })` 按已完成项数更新 UI。

```ts
const { actors, level } = await assets.loadBundle({
  actors: () => loadSpriteAtlas('assets/actors.json', assets),
  level: () => assets.loadJson('assets/level.json'),
}, {
  onProgress: ({ loaded, total }) => showProgress(loaded / total),
})
```

组合参考 [PixiJS `Assets.loadBundle()`](https://github.com/pixijs/pixijs/blob/v8.16.0/src/assets/Assets.ts)，但不需要全局资源表。`signal` 仅结束本次等待和进度，不取消其他组合共享的图片或文件读取。切后台保留正在加载的资源；替换画布、卸载页面或结束游戏会拒绝旧组合。`subpackage` 和 `onPackageProgress` 只属于小游戏入口，普通页面仍使用该 Canvas 的图片解码和宿主文件 API。

如果画布节点仍在，但测得宽或高为零，`mount` 会暂缓创建，或暂停该画布的绘制和 `point(event)`，不会销毁已创建的场景。下次测到非零尺寸就继续，其他画布不受影响。页面显示或窗口尺寸变化时会自动测量；如果只切换了页面内的标签页等局部布局，可在布局更新后调用 `graphics.refresh()`。选择器找不到节点仍会报告加载错误。

如果 `v-if`、列表 `key` 等操作实际替换了同一选择器对应的 Canvas 节点，等布局提交（例如 `await nextTick()`），再调用 `space.remount()`。它先清理旧场景，再为新节点执行工厂和 setup，不修改页面模板。setup 可继续返回布局函数，也可返回 `{ layout, dispose }`，用 `dispose` 取消属于该场景的动画、订阅或其他资源。普通窗口变化和保留同一节点的折叠仍用原有测量，不会重建场景。

将 `mount` 返回的 `point(event)` 用于 `@touchend`，即可把触点交给 `stage.hitTest(x, y)` 或 `scene.pick(x, y)`。坐标都是画布逻辑像素，不乘像素比。2D 拾取按形状边界和绘制顺序，不逐像素测试图片透明度；3D 拾取只检查场景创建的可见盒子，返回射线上最近的一个。节点和网格应保留原始对象，不要放进响应式代理。

需要完整手势时，使用 `surface.bindTouch({ input, touchInput, multiTouch })`。`input` 逐指接收逻辑坐标、ID 和位移，`touchInput` 一次接收整批触点；签名与小游戏相同，可直接复用 `createDragGesture()` 或 `createPinchGesture()`。默认跟踪首指；双指手势传 `multiTouch: true`。参考 [PixiJS EventSystem](https://github.com/pixijs/pixijs/blob/v8.16.0/src/events/EventSystem.ts)，但这里由应用显式绑定宿主事件，不在 Canvas 上添加 DOM 监听器。

```ts
import { createPinchGesture } from '@wevu/pixijs'

const touch = surface.bindTouch({
  multiTouch: true,
  touchInput: createPinchGesture({ onPinch: updateZoom }),
})
```

在 Canvas 上绑定 `@touchstart="touch.start"`、`@touchmove="touch.move"`、`@touchend="touch.end"`、`@touchcancel="touch.cancel"`。画布事件有本地 `x/y` 时直接使用，否则按测得的视口原点换算 `clientX/clientY`。这对应[微信](https://developers.weixin.qq.com/miniprogram/dev/framework/component-framework/event-object.html)的 `CanvasTouch` 与[抖音](https://developer.open-douyin.com/docs/resource/zh-CN/mini-app/develop/tutorial/miniapp-framework/view/ttml-event)、[支付宝](https://opendocs.alipay.com/mini/framework/event-object)、[小红书](https://miniapp.xiaohongshu.com/doc/DC561314)和 H5 的 `changedTouches` 事件入口。

绑定需等待最新布局测量完成。若自定义滚动或布局改变了 Canvas 的视口位置，布局提交后调用 `page.refresh()` 更新测量；测量未完成时不接收新触点，若收到结束事件会取消旧手势，而不是用旧坐标触发点击。隐藏、折叠、测得的逻辑位置或尺寸变化以及替换画布也会取消当前手势。每个 Canvas 同时只有一个绑定，换画布可继续使用原绑定。卸载时自动解绑；页面内切换玩法可用 `touch.reset()`，主动解绑用 `touch.dispose()`。

自定义棋盘、拖动或碰撞时，用 `node.toLocal(x, y)` 将画布触点转成容器、精灵或矩形的局部坐标，用 `node.toGlobal(x, y)` 做反向转换。父级旋转、缩放和位移会自动参与，不需要先渲染或乘像素比；两者都可传第三个参数 `{ x, y }` 复用输出。`toLocal()` 遇到零缩放会返回 `undefined`，不修改输出点。小游戏 `input(kind, x, y)` 已提供逻辑坐标，[《火把地牢》](../../apps/wevu-graphics-games/src/games/dungeon.ts)直接用棋盘容器的局部坐标决定玩家点了哪块地砖。

设置 `pivotX` / `pivotY` 可绕指定的局部点旋转或缩放：例如 `stage.rect({ x: 120, y: 80, width: 40, height: 20, color: '#fff', pivotX: 20, pivotY: 10 })` 会把矩形中心放在 `(120, 80)`，改变 `rotation` 时无需重算 `x/y`。对容器设置会带动子树，绘制、裁剪、拾取和坐标转换使用同一个中心。轴以局部单位计算，设为 `undefined` 恢复为 `0`；非有限值同样视为 `0`。精灵的 `anchorX/anchorY` 仍定义图像相对局部原点的位置，两者可以组合。[砍价小铺](../../apps/wevu-bargain-activity/src/pages/bargain/cutEffects.ts)用它让不同宽度的切痕和光晕对齐旋转。

矩形和精灵可设置 `hitArea: { contains(x, y) { … } }`，用自己的形状替换默认边界。`contains` 接收节点局部坐标，精灵以锚点为原点；例如 `contains: (x, y) => x * x + y * y <= 24 ** 2` 是以原点为圆心的触控区。它可以超出绘制范围，也可以留空洞：返回 `false` 时会继续拾取下一层，不影响画面。设置 `node.hitArea = undefined` 可恢复默认边界。不可见的节点和未就绪的精灵仍不参与拾取；`contains` 只做几何判断，不修改场景树。

`stage.rect({ width: 80, height: 32, color: '#583a8f', cornerRadius: 8 })` 使用原生 Canvas `arc()` 绘制圆角，默认拾取也排除四角。半径按局部单位计，最多为短边的一半；未设置、非正或非有限值沿用普通矩形。负宽高和原本一样向相反方向扩展。`hitArea` 仍可独立扩大或替换命中区域。绘制有效圆角时会重置 Canvas 当前路径，不创建 `Path2D` 或额外画布。[粒子实验台](../../apps/wevu-graphics-particles/src/pages/particles/flatEffects.ts)用半宽半径绘制圆形烟雾，切到爆发时复用粒子并清除圆角。

只负责绘制的装饰可以设 `pickable: false`，例如 `stage.group({ pickable: false })` 会让整组特效不挡住下层按钮，不改变绘制顺序。默认仍拾取最上层命中的矩形或精灵。需要按玩法状态临时筛选时，用 `stage.hitTest(x, y, node => activeTargets.has(node))`：只检查几何命中的候选，拒绝后继续往下找。筛选只查询，不修改场景树。传入 [`Touch.clientX/clientY`](https://developers.weixin.qq.com/minigame/dev/api/device/touch-event/Touch.html) 时，先由小游戏 `input` 或小程序 `point(event)` 转成逻辑坐标；不需要为穿透再绑定触摸事件。

要按层级叠放地图、角色和 HUD，可用 `const world = stage.group({ sortableChildren: true })`，再为其子节点设置 `zIndex`。数值越大越靠前，同层按挂载顺序。绘制和 `hitTest()` 都读当前排序，修改层级后不需要先渲染。排序只作用于当前容器的直接子节点，不改父子关系；关闭时恢复挂载顺序。也可完全沿用 `addChild()` 自己排层。按需渲染的游戏仍由应用在层级变化后调用 `invalidate()`。

光效、阴影或像素擦除可设置节点的 `blendMode`。例如 `stage.group({ blendMode: 'lighter', pickable: false })` 让一组火花叠加增亮，[粒子实验台](../../apps/wevu-graphics-particles/src/pages/particles/flatEffects.ts)用它区分火焰和烟雾。值直接使用[原生 Canvas 合成模式](https://html.spec.whatwg.org/multipage/canvas.html#compositing)，设为 `undefined` 继承父级，设为 `'source-over'` 即使在光效组内也按普通方式绘制。容器逐个绘制子节点，不把整组先转成贴图；不跨画布混合，不调整绘制顺序或几何拾取。没有合成属性的宿主仍可绘制；如果宿主不识别某个值，沿用原生 Canvas 行为，不模拟替代效果。

地图窗口、滚动面板和特效层可用 `const map = stage.group({ clipRect: { width: 320, height: 180 } })`。矩形使用容器局部坐标（`x/y` 默认 `0`），跟随平移、旋转和缩放；嵌套裁剪取交集。从舞台或任意子容器调用 `hitTest()` 都不会命中被祖先裁掉、隐藏或禁用拾取的内容，同级 HUD 不受影响。子容器仍接收父级坐标。可原地更新矩形以响应布局变化，也可设 `map.clipRect = undefined` 关闭。零面积或非有限边界视为空；负宽高沿相反方向扩展。

小游戏复用[微信原生 Canvas 2D 上下文](https://developers.weixin.qq.com/minigame/dev/api/render/canvas/RenderingContext.html)的 `clip()`，不需要额外画布或 `Path2D`。渲染会恢复上下文的裁剪状态，但原生 Canvas 不保存当前路径：应用有效矩形裁剪时，库会重置当前路径。与手写 Canvas 绘图混用时，可持有自己的 `Path2D`，或在渲染调用之后重新开始路径。

`clipRect` 依赖宿主实现 `CanvasRenderingContext2D.clip()`；[抖音小游戏](https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/api/javascript-api/drawing/picture/canvas-get-context)的 2D 接口不提供该方法。跨端玩法若能把图层布局在目标区域内，就不用额外配置裁剪。库不会在不支持裁剪的宿主上悄悄绘制本应裁掉的内容。

Canvas HUD 可用 `const score = stage.text(0, { x: 120, y: 30, font: 'bold 20px sans-serif', align: 'right', baseline: 'middle' })`。更新 `score.text` 即可换值；文本跟随容器的坐标、旋转和透明度，不挡住下层拾取。`font` 使用宿主 Canvas 简写，也可以使用 `loadFont` 返回的字体名。`maxWidth` 由 Canvas 拟合宽度，不自动换行；不生成文字纹理或启动额外渲染循环。[小游戏画板](../../apps/wevu-graphics-games/src/board.ts)用独立的文本层绘制 HUD。

需要多行提示时，用 `stage.text('第 2 关\n躲避落石\n\n点击继续', { lineHeight: 24, maxWidth: 180 })`。`lineHeight` 是相邻基线的局部逻辑像素距离，须为正有限数。识别 LF、CRLF 和 CR，空行保留间距；每行复用同一字体、对齐、基线和 `maxWidth`。省略 `lineHeight` 仍按原有的原生单行绘制。此功能只调用 Canvas `fillText()`，不测量文字，也不自动折行。

`stage.path(path, { fill: '#f49042', stroke: '#ffdf9a', lineWidth: 2 })` 直接绘制已有的 Canvas 路径。不填 `fill` 或 `stroke` 就跳过对应操作；颜色也可用原生渐变或图案。节点继承父容器变换与透明度，不拦截拾取。几何由宿主持有，同一路径可挂到多个节点，各自控制位置和配色；要改几何可编辑共享路径，或替换单个节点的 `path`。浏览器可传 `new Path2D()`，普通小程序可传兼容的 [`Canvas.createPath2D`](https://developers.weixin.qq.com/miniprogram/dev/api/canvas/Canvas.createPath2D.html) 返回值。只接受该 Canvas 宿主能绘制的原生路径，不解析 SVG、不重建纹理。

不支持原生 `Path2D` 时，可用 `stage.polygon([0, 0, 20, 0, 10, 16], { color: '#f49042' })` 绘制实心多边形。坐标按 x、y 配对，直接修改节点的 `points` 即可在下次绘制时更新。少于三个点或坐标不成对时不绘制；多边形不拦截拾取。

`@wevu/pixijs/3d` 的 `createProjection3D(width, height, camera)` 固定一个逻辑视口和相机快照，无需 WebGL。`project()` 提供屏幕位置和每世界单位的像素数，`unprojectToPlane()` 把触点还原到世界平面。`projectBox({ position, rotation, scale }, (index, a, b, c, d) => …)` 给出面向相机的四角，回调内读取或复制即可；面序与 `faceShade` 一致。仅支持正缩放、完全在近远裁剪面内的盒体，物体间遮挡由调用方按绘制顺序处理。见[《赤沙突围》](../../apps/wevu-graphics-games/src/games/tanks/blocks.ts)的单画布用法。

完整示例：[点击 2D 和 3D 图形](../../apps/wevu-vue-demo/src/pages/api-demos/graphics/index.vue)、[砍价小铺的双画布动效与重开](../../apps/wevu-bargain-activity/src/pages/bargain/index.vue)。

粒子示例见 [粒子实验台](../../apps/wevu-graphics-particles/src/pages/particles/index.vue)：3D 次元斩、喷泉与双螺旋，2D 火焰和触点爆发。次元斩使用真实透视、带厚度的刀光网格和飞散晶片；点按舞台或「释放斩击」重播，横向拖动或按「旋转视角」观察景深，也可切换静帧。先执行 `pnpm --filter @wevu/pixijs build`，再执行 `pnpm --filter wevu-graphics-particles build`（微信）或 `pnpm --filter wevu-graphics-particles build:web`。Web 产物在 `apps/wevu-graphics-particles/dist/web`；微信开发者工具可按普通小程序导入 `apps/wevu-graphics-particles`。

### 页面与小游戏共用进度动画

`animateProgress(ticker, duration, update, options?)` 以秒为单位，在已有帧时钟上把进度推进到 `1`。普通页面从 `@wevu/pixijs` 导入，传 `mount()` 的 `assets`；小游戏从 `@wevu/pixijs/game` 导入，传 `createGame()` 的 `context`。`update` 在绘制前修改状态，可以驱动 2D 节点、3D 网格或任意数值，不需调用 `render()`。以下是一次移动：

```ts
const stop = animateProgress(assets, 0.5, (progress) => {
  sprite.x = 40 + 120 * progress
}, { ease: createCubicBezierEasing(0.22, 0.75, 0.3, 1) })
```

动画在下一次宿主帧开始，不同步绘制。原始进度达到 `1` 后结束本次订阅，再调用可选的 `onComplete`。`stop()` 可重复调用，取消后不触发完成回调。`maxStep` 可限制单帧推进秒数，避免掉帧时角色瞬移；不设置则使用时钟给出的完整帧差。时长和步长必须为正有限数。使用场景 `assets` 时，页面隐藏或画布折叠期间不推进，换画布或卸载时释放旧订阅。页面已有的 `page.animate()` 仍使用毫秒并同步首绘，适合需要立即更新整个页面的动效。

传 `ease(t)` 只改变 `update` 收到的视觉进度，可直接用 `createCubicBezierEasing()`、`createStepsEasing()` 或自定义曲线。缓动只作用于实际采到的中间进度，允许有限超调；采到原始 `0` 或 `1` 时原样传递，不额外补发首帧。非有限值按回调错误停止动画。`cues`、`onComplete` 和 `maxStep` 仍依据原始帧时间，不会被快慢变化或超调提前触发。

需要在动画里触发音效、震动或状态切换时，传 `cues: [{ at: 0.5, run: trigger }]`。`at` 为 `[0, 1]` 内的进度，按非递减顺序声明。每帧先 `update`，再依次触发所有新跨过的事件，最后才可能 `onComplete`。跳帧不会漏掉事件；取消或回调抛错会阻止之后的事件和完成回调。事件随宿主帧暂停，不另起计时器。

示例：[《靶场对抗》](../../apps/wevu-graphics-games/src/games/training.ts)在充能过半时更新提示，[《浮阶谜径》](../../apps/wevu-graphics-games/src/games/monument.ts)在开始坠落时显示预警。

需要手动暂停再继续时，保存最近的原始进度，调用 `stop()`，再以同一个总时长传入 `{ startAt: saved }`。例如总时长为 2 秒、断点在 `0.5`，还需播放 1 秒；不要另传剩余时长。`startAt` 默认为 `0`，从头播放时仍触发起点提示；大于 `0` 时跳过断点及之前的提示点。设为 `1` 时，下一帧输出 `1` 并完成，不重放提示点。若同时需要缓动和保存断点，可以在线性 `update(t)` 里保存 `t`，再用曲线计算绘制值。[粒子实验台](../../apps/wevu-graphics-particles/src/pages/particles/index.vue)用它从上一帧继续 2D 点击爆发和 3D 次元斩。

持续播放用 `loopProgress(ticker, period, update, { startAt, maxStep })`，导入入口和时钟与 `animateProgress` 相同。`period` 和可选的 `maxStep` 以秒计。每个宿主帧只采样一次 `[0, 1)`；跨过一个或多个周期时直接跳到余下进度，不补发中间帧。`startAt` 默认 `0`，设为 `1` 也从 `0` 开始；需要由界面暂停时可保存最近的进度、取消订阅，再从该进度恢复。场景或小游戏切后台时由宿主时钟暂停，不计后台时间。[粒子实验台](../../apps/wevu-graphics-particles/src/pages/particles/index.vue)用同一接口驱动 2D 篝火和 3D 喷泉、双螺旋。

需要重播或用新动画替换旧动画时，用 `createAnimationSlot()`（两个入口都可导入）。与 [PixiJS `AnimatedSprite.play()/stop()`](https://github.com/pixijs/pixijs/blob/v8.16.0/src/scene/sprite-animated/AnimatedSprite.ts) 一样，播放状态与绘制分开；播放位不限定贴图，也不创建额外时钟。

```ts
const playback = createAnimationSlot()
function pulse() {
  playback.play(finish => animateProgress(assets, 0.3, (progress) => {
    sprite.alpha = 1 - progress
  }, { onComplete: finish, onError: finish }))
}
// 页面卸载、关卡重开或改用静帧时：
playback.stop()
```

`play()` 先停止旧动画再启动新动画，启动函数同步返回取消函数。自然完成时，由驱动停止后调用 `finish()` 释放播放位；播放中的回调出错时，`onError: finish` 也会释放播放位，但不会执行成功逻辑或吞掉异常。过期的 `finish()` 返回 `false`，不会清掉新播放。对于 `loopProgress()` 不需要完成回调，切换时调用 `stop()` 即可。[粒子实验台](../../apps/wevu-graphics-particles/src/pages/particles/index.vue)共用一个播放位切换 2D/3D 效果，[《浮阶谜径》](../../apps/wevu-graphics-games/src/games/monument.ts)重开时用它清理走桥动画。

这种按帧差更新的方式参照 [PixiJS `Ticker`](https://github.com/pixijs/pixijs/blob/v8.16.0/src/ticker/Ticker.ts)。动画不直接读取浏览器、[微信](https://developers.weixin.qq.com/minigame/dev/api/render/frame/requestAnimationFrame.html)或[抖音](https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/api/javascript-api/drawing/frame-rate/request-animation-frame)的帧时间戳，也不探测支付宝、小红书或其他宿主的同名 API。可对照[粒子实验台的爆发动画](../../apps/wevu-graphics-particles/src/pages/particles/index.vue)和[《浮阶谜径》的走桥动画](../../apps/wevu-graphics-games/src/games/monument.ts)。

用 `createKeyframeTrack()` 可以把旋转、透明度或位置的变化写成独立的数值轨。普通页面从 `@wevu/pixijs` 导入，独立小游戏从 `@wevu/pixijs/game` 导入，同一条轨道可交给 `animateProgress()` 或 `graphics.animate()`：

```ts
const alphaAt = createKeyframeTrack([
  { at: 0.10, value: 0, ease: createCubicBezierEasing(0.22, 0.75, 0.3, 1) },
  { at: 0.22, value: 1 },
  { at: 0.55, value: 1 },
  { at: 0.90, value: 0 },
])
const stop = animateProgress(assets, 0.5, (progress) => {
  sprite.alpha = alphaAt(progress)
})
```

`at` 是严格递增的 `0–1` 进度，`value` 和采样进度都必须是有限数；首帧前和末帧后保持各自的端点值。在某帧设置 `ease(t)` 会改变**该帧到下一帧**的区间进度，不设置则线性插值。`ease` 可返回有限的超调值，关键帧本身仍精确返回原值。轨道创建后可正播、倒播或任意跳到某一位置，不自行启动时钟，也不修改传入的关键帧。与 [PixiJS `AnimatedSprite` 的帧更新](https://github.com/pixijs/pixijs/blob/v8.16.0/src/scene/sprite-animated/AnimatedSprite.ts)不同，这里采样的是连续数值，不切换贴图。

设计稿提供了 [CSS `cubic-bezier(x1, y1, x2, y2)`](https://www.w3.org/TR/css-easing-1/#cubic-bezier-easing-functions) 时，从相同入口导入 `createCubicBezierEasing()`，按相同顺序传入四个数即可。X 控制点必须在 `[0, 1]`；Y 控制点可超出以实现回弹。直接采样时，有限的区间外进度取端点，非有限输入报错。曲线使用双精度数值求值；幅度极大且符号相反的 Y 控制点可能抵消有效位。这是与宿主无关的进度变换，不依赖 DOM、CSS 或平台时钟；同一缓动可复用给 2D 和 3D 多条轨道。

需要像 [PixiJS `AnimatedSprite.currentFrame`](https://github.com/pixijs/pixijs/blob/v8.16.0/src/scene/sprite-animated/AnimatedSprite.ts) 一样按档位切换时，从相同入口导入 `createStepsEasing(4, 'jump-end')`。它使用 [CSS `steps()`](https://www.w3.org/TR/css-easing-1/#step-easing-functions) 的跳变规则，支持 `jump-start`、`jump-end`（默认）、`jump-none`（至少两步）、`jump-both` 与 `start`／`end` 简写。可直接采样 `animateProgress` 的进度，也可作为关键帧的 `ease`；作为 `ease` 时，轨道仍精确保留关键帧本身的值。

采样先把有限进度钳到 `[0, 1]`，再用 JavaScript 双精度乘法计算档位；极接近跳点的输入可能舍入到跳点，取跳变后的值。不读取 CSS 动画的反向填充标志或宿主时钟。《靶场对抗》的整数充能显示不会提前触发充能提示或完成事件。

位置、尺寸与透明度等多个分量需要一起变化时，从相同入口导入 `createVectorKeyframeTrack()`。一组分量只定位一次区间、只调用一次该区间的缓动，并写入调用方复用的数组：

```ts
const move = createVectorKeyframeTrack([
  { at: 0, value: [20, 64], ease: t => 1 - (1 - t) ** 2 },
  { at: 1, value: [140, 24] },
])
const position = [0, 0]
animateProgress(assets, 0.5, (progress) => {
  move(progress, position)
  sprite.x = position[0]
  sprite.y = position[1]
})
```

关键帧向量及输出数组必须等长、非空，关键帧分量必须为有限数。输出数组由调用方持有，轨道可在不同动画实例共享；每个实例用自己的输出，采样不会修改关键帧。[粒子实验台](../../apps/wevu-graphics-particles/src/pages/particles/flatEffects.ts)用它控制光晕半径和透明度，[《浮阶谜径》](../../apps/wevu-graphics-games/src/games/monument.ts)用它控制走桥的 X、Z 位置。

精灵图集从 `@wevu/pixijs/2d` 使用。`stage.sprite(image, { frame })` 只绘制原图中的指定区域。默认显示和拾取用转正后的裁剪块尺寸；帧若包含 `trim`，则使用未裁边的原始尺寸（含透明留白），只在相应偏移处绘制有效区域。

图集、整图精灵、规则分帧和 3D 纹理使用图片源尺寸。浏览器图片的 `naturalWidth/naturalHeight` 优先；微信等原生小游戏图片仍使用 `width/height`。调整网页中图片元素的 CSS 或 HTML 宽高不会改变裁剪和拾取；想缩放游戏中的精灵，显式设置精灵自身的 `width/height`。

用 `stage.sprite(image, { x, y, anchorX: 0.5, anchorY: 1 })` 把 `(x, y)` 设为精灵底部中心；两轴都为 `0.5` 时定位中心。未指定的轴跟随当前图集帧的 `anchor: { x, y }`；帧未提供有效锚点时按 `0`（左上角）。锚点按显示宽高计算，裁边帧使用裁边前尺寸；绘制、旋转、缩放和 `hitTest()` 共用同一原点。可单独修改任一轴，包括显式设为 `0`、小于 `0` 或大于 `1`；赋值 `undefined` 则恢复跟随素材。播放动画时，没有覆盖的轴会跟随各帧的素材锚点，无需在每次切帧时手工对齐。

可拉伸的按钮或面板沿用精灵：`stage.sprite(image, { width: 180, height: 56, slice: { left: 12, right: 12, top: 12, bottom: 12 } })`。与 [PixiJS `NineSliceSprite`](https://github.com/pixijs/pixijs/blob/v8.16.0/src/scene/sprite-nine-slice/NineSliceSprite.ts) 一样，拉伸只改变边条和中心；显示尺寸太小时，四角等比缩小而不互相覆盖。边宽以**转正、未裁边的源图像素**计（`@2x` 图集的 12 源图像素是 6 逻辑像素）；省略的边为 0。横向和纵向都必须给源图留出可拉伸的中段。

同一个 `slice` 可用于整张图、图集帧、旋转帧和裁边帧。锚点和 `hitTest()` 继续使用显示矩形，透明留白也在这个范围内。绘制依赖宿主 Canvas 的 [`drawImage()`](https://developer.mozilla.org/en-US/docs/Web/API/CanvasRenderingContext2D/drawImage) 源／目标矩形；各块独立合成，不依赖 `Path2D`，也不创建额外画布。

```ts
const torch = stage.sprite(image)
const flicker = createSpriteAnimation(torch, sliceSpriteSheet(image, 4), { fps: 16, loop: false })
flicker.play(0)
// 在已有的 frame(seconds) 中推进，再用原有渲染器绘制。
flicker.update(seconds)
```

`sliceSpriteSheet(image, columns, rows)` 适用于整像素的规则图集。自定义帧可以分别提供 `frame`、`image` 和以秒计的 `duration`，不需要固定图集布局。`pause()` 保留进度，`seek()` 选择帧。库不创建全局计时器，页面和小游戏都可以使用自己的时钟。

让多个贴图动画共用进度时，用 `seekProgress(t)`，其中 `t` 为 `[0, 1]` 内的有限数。每个精灵或贴片按自己的帧时长选帧，并记住已走过的帧内时间；以后调用 `play()` 可从该位置继续。`0` 和 `1` 分别是当前方向的起点、终点，倒放时从最后一个逻辑帧开始。定位不改变播放状态，也不补发循环或完成回调。通过同一段 `animateProgress()` 驱动时，让贴图控制器保持暂停，避免两套订阅同时推进：

```ts
const actorClip = createSpriteAnimation(sprite, atlas.animation('walk'))
const beaconClip = createSpriteAnimation(plane, atlas.animation('blink'))
const stop = animateProgress(assets, 0.8, (t) => {
  actorClip.seekProgress(t)
  beaconClip.seekProgress(t)
})
```

[《浮阶谜径》](../../apps/wevu-graphics-games/src/games/monument.ts)把 2D 绘制的三个计分状态放进同一张图集，过桥时让 3D 路牌定位到对应画面，不重新上传画布纹理。

参考 PixiJS 的 `animationSpeed`，可在创建时传入倍率，也可修改 `animation.animationSpeed`。`2` 是两倍速，`-1` 倒放，`0` 定格且停止续帧，保留进度和方向；恢复非零倍率且动画仍在播放时会自动续帧，首个订阅回调不会补算定格时间。变速不重置进度，倒放沿用各帧自己的时长；首次播放或播完再 `play()` 从当前方向的起点开始。一次性动画正放停在末帧，倒放停在首帧。显式 `play(index)` 或 `seek(index)` 从该帧沿当前方向完整播放。`update(seconds)` 仍接收非负秒数。

换到倒放时会检查各帧时长在倒放顺序中仍可区分；若浮点精度会让一个极短的帧时长消失，抛出 `RangeError` 并保留原播放状态，不静默跳帧。

要跟随画面切换碰撞区域或更新状态，可在 `createSpriteAnimation()` 传 `onFrameChange(index)`。回调在图片、裁剪和帧号都更新后同步执行，对 `update()`、`seek()`、`seekProgress()`、`play(index)`、`setFrames()` 和 `playFrames()` 生效，且在该轮的 `onComplete()` 之前。创建时的初始帧、未变动的帧和跨过的中间帧都不通知；它不适用要求逐帧必达的业务事件。回调内可继续暂停或跳帧，重绘请求会在回调结束后合并交付。

参考 [PixiJS `AnimatedSprite.onLoop`](https://github.com/pixijs/pixijs/blob/v8.16.0/src/scene/sprite-animated/AnimatedSprite.ts)，2D 精灵和 3D 贴片都可以传 `onLoop()` 做循环衔接，例如播放一声提示。正放、倒放都按实际播放时间判断；即使掉帧后落在同一帧，跨过多圈也只通知一次。它在新画面选好、`onFrameChange` 执行后通知；帧变更回调里如果暂停、定格、跳帧或切换序列，即使立即恢复，也不再通知旧循环。手动跳帧、启动、切换序列以及一次性动画都不会产生循环事件。

已有 2D 精灵或 3D 贴片要停在静止动作时，用 `animation.setFrames(atlas.animation('idle'))`，与 [PixiJS 替换 `AnimatedSprite.textures`](https://github.com/pixijs/pixijs/blob/v8.16.0/src/scene/sprite-animated/AnimatedSprite.ts#L916-L938) 一样显示新序列第 0 帧并停止。要换动作并立即播放，用 `animation.playFrames(atlas.animation('walk'), startFrame?)`：不先显示第 0 帧，省略帧号时正放从首帧开始、倒放从末帧开始。两种方式都复用时钟、播放倍率及原节点；新片段即使帧号不变也会通知换帧。时长或起始帧不合法、贴片无法显示选中帧时，旧播放保持不变。在末帧回调中换序列不会触发旧序列的 `onComplete()`。帧数组按只读使用；修改素材时应传新的数组。

如果自己推进 `update(seconds)`，可传 `{ invalidate: assets.invalidate }` 与按需绘制配合。传 `ticker` 则由实例时钟推进，无需手动 `update()`；动画不直接调用任一平台的帧 API。

[《火把地牢》](../../apps/wevu-graphics-games/src/games/dungeon.ts)按名称选择图集动画，不再按列数切分：

```ts
import { createSpriteAnimation, loadSpriteAtlas } from '@wevu/pixijs'

// assets 是普通页面 mount() 或小游戏启动回调的第二个参数。
const atlas = await loadSpriteAtlas('assets/torch.json', assets)
const torch = stage.sprite(atlas.image)
const flicker = createSpriteAnimation(torch, atlas.animation('idle'), { ticker: assets, loop: false })
flicker.playFrames(atlas.animation('step'))
```

把 `torch` 换成 `scene.plane({ texture: atlas.image })` 即可给 WebGL 贴片播放同一序列。参考 [PixiJS `AnimatedSprite`](https://github.com/pixijs/pixijs/blob/v8.16.0/src/scene/sprite-animated/AnimatedSprite.ts) 的播放时订阅、暂停时解绑机制；Wevu 使用页面或游戏实例的时钟，不使用全局 `Ticker.shared`。播放会唤醒按需绘制，暂停或完成后不再续帧；暂停时 `seek()` 会刷新显示帧。切后台不推进，恢复不补算后台时间。游戏仍在自己的 `frame()` 绘制，页面由 `useGraphicsPage()` 绘制；提前移除精灵或贴片时先 `pause()`。

图集帧条目的 `duration` 用毫秒（例如 Aseprite 导出的 `150`），`atlas.animation(name)` 会转换为 `SpriteAnimationFrame2D.duration` 的秒数。支持 1 到 2,147,483,647 毫秒，也可用 `62.5` 这样的数值；缺失或无效的时长沿用 `fps`（默认 12）。传 `{ fps: 24, useFrameDurations: false }` 可强制统一节奏。手写 `SpriteAnimationFrame2D` 的 `duration` 仍用秒，例如 `0.15`。

`loadSpriteAtlas()` 默认从 `meta.image` 查找图片。相对路径以 JSON 所在目录为准；URL 的 `/` 路径以同一来源为准。图片可自带查询参数，但不会从 JSON 地址复制查询参数。默认读取发布者声明的图片地址；需要限制来源或改写路径时，由业务提供自己的加载器或 `image` 选项。小游戏上下文复用微信的本地 UTF‑8 文件读取和原生图片加载，代码包路径从包根写起；其他资源系统可以自行决定虚拟路径含义。无需全局注册，也不创建额外缓存。

TexturePacker 多页图集可直接加载入口 JSON。参考 [PixiJS Spritesheet Loader](https://github.com/pixijs/pixijs/blob/v8.16.0/src/spritesheet/spritesheetAsset.ts)，库读取入口 `meta.related_multi_packs` 声明的相对路径，逐页解析各自的图片、帧坐标与 `meta.scale`。只读取入口的直接关联页，不递归跟随子页的互链；无需手工绘制大画布拼接纹理。包内、H5／App WebView 与原生小游戏 URL 素材仍走各自的 `assets` 加载接口。

```ts
const atlas = await loadSpriteAtlas('assets/actor-0.json', assets)
const { image, frame } = atlas.frameSource('walk-01')
const actor = stage.sprite(image, { frame })
createSpriteAnimation(actor, atlas.animation('walk'), { ticker: assets }).play()
```

入口的 `animations.walk` 可按顺序引用多个图页的帧；改用 `scene.plane({ texture: image, frame })` 即可播放同一序列。`atlas.frame(name)` 只读当前页，仍可与 `atlas.image` 配对；`atlas.frameSource(name)` 在已加载的所有页中查找，原图和裁剪一起返回。只在子页定义的动画从 `atlas.linkedSheets` 对应页取得；库不猜测同名动画片段的合并顺序。帧名跨页必须唯一。任一图页失败会让整套候选失败，继续尝试下一套；取消或卸载场景则停止等待，不再读取后续图页。只需要当前页时传 `{ ignoreMultiPack: true }`。

关联 JSON 的路径保留各自的查询参数，不继承入口查询参数；仅片段不同的关联地址只读取一次。函数返回的 `SpriteAtlasPack2D` 兼容原有 `SpriteAtlas2D` 接口。

同一份玩法需要走 CDN 时，可传 `await loadSpriteAtlas({ url: 'https://assets.example/level/atlas.json' }, assets)`。JSON 与图片都走现成的 HTTPS 素材加载；原生小游戏沿用宿主下载与临时文件读取，H5／App WebView 沿用浏览器请求。图片地址以 JSON 的**请求地址**为基准，不继承 JSON 的查询参数，也不随下载后的临时路径变化。远程模式下的字符串 `image` 覆盖项也按 JSON URL 解析；已解码图片或图片 Promise 不变。项目仍须按宿主配置下载域名或 CORS。

需要离线备用时，可传 `await loadSpriteAtlas([{ url: 'https://assets.example/level/atlas.json' }, 'assets/level/atlas.json'], assets)`。按顺序尝试**整套图集**，每个候选从自己的 JSON 解析图片地址。读取、解码或帧校验失败才换下一套，不会将不同来源的 JSON 和图片混用；重复候选只尝试一次，不重试。候选模式可统一传 `resolution`，不允许覆盖 `image`；全部失败时，`error.cause` 按尝试顺序保留各次错误。备用素材要提前随代码包或 WebView 本地资源部署。

切换关卡时可传 `loadSpriteAtlas(sources, assets, { signal })`。使用 `createGameAbortController()` 或标准 `AbortController`；取消会拒绝本次加载，不再尝试备用图集，也不影响其他调用正在读取的同一素材。信号也会交给自定义加载器；即使加载器不使用它，图集仍会停止等待。

包内图集知道两份素材的路径时，可传 `{ image: 'assets/torch.png' }` 原样交给宿主并与 JSON 并行加载。《火把地牢》的小型 JSON 则随玩法一起打包，通过 `createSpriteAtlas()` 配合已解码图片使用。`image` 也可以是已解码的图片，或返回已解码图片的 Promise，例如：

```ts
const atlas = await loadSpriteAtlas('assets/torch.json', assets, {
  image: assets.loadImage(['assets/torch.webp', 'assets/torch.png']),
})
```

两张候选图须使用同一像素布局。图集并行读取 JSON，不再读取 `meta.image` 指向的图片；任一项失败都会返回该错误。如果图片和数据都已就绪，可同步调用 `createSpriteAtlas(image, data)`。

`frames` 支持 PixiJS/TexturePacker 的 `{ 帧名: { frame: { x, y, w, h } } }` 对象，也支持 Aseprite 的 `[{ filename, frame }]` 数组。`atlas.frame(name)` 按对象键或 `filename` 取帧；数组名称必须非空且不重复。裁边帧用 `sourceSize` 指定未裁边尺寸、`spriteSourceSize` 指定偏移，显式宽高会同步缩放裁剪块和偏移。

用 Aseprite [导出带标签的完整单精灵时间轴](https://www.aseprite.org/docs/cli/#list-tags)（不跳帧、不拆层）时，`atlas.animation(tagName)` 直接使用 `meta.frameTags`。`from` 和 `to` 是从 0 开始且包含两端的索引。支持 `forward`（默认）、`reverse`、`pingpong` 和 `pingpong_reverse`，往返不重复端点。无效标签会忽略，重复标签取首个有效序列。同名显式 `animations: { name: [帧名, …] }` 优先。是否循环仍由播放器的 `loop` 决定，不读取 Aseprite 的 `repeat`。

标签按数组顺序或对象键的枚举顺序读取。若对象包含 `2` 这类会被 JavaScript 提到最前的索引型帧名，库不会猜测标签顺序；直接取静态帧不受影响，播放时请用 JSON Array 或显式 `animations`。跳帧、分层或合并图集时也可用显式序列指定原本的播放顺序。

支持 PixiJS/TexturePacker 的 `rotated: true`：默认 `frame.w/h` 是转正后的裁剪块尺寸。若此解释越界，而且给定的 `sourceSize`、裁边偏移和图集图片只容许把 `frame.w/h` 解释成打包宽高，则使用打包宽高。`spriteSourceSize.x/y` 始终是转正后的偏移；冗余的 `w/h` 可省略，也可用任一顺序，但不能混写。手写 `SpriteFrame2D` 时，`frame.width/height` 填图集内实际占用的像素；裁边可另传 `trim: { offsetX, offsetY, originalWidth, originalHeight }`。两种解释都不符合边界时仍会报错。

`meta.scale` 为正数或数字字符串时，默认逻辑尺寸按它换算：例如 `scale: "2"` 的 8×6 源帧显示为 4×3，也按 4×3 拾取。裁边偏移随逻辑尺寸缩放，而源矩形、原图与元数据不变。无需改动 Canvas 的 DPR。显式 `sprite.width`、`sprite.height` 仍分别优先。若依赖旧尺寸，可给 `loadSpriteAtlas()` / `createSpriteAtlas()` 传 `{ resolution: 1 }`；也可传其他不会使逻辑尺寸溢出的有限正数。无有效 `meta.scale` 时仍按 1；手写帧可直接指定 `resolution`。

做像素风时，在现有 `createRenderer2D(canvas, { scaleMode: 'nearest' })` 或 `createRasterLayer2D(canvas, { scaleMode: 'nearest' })` 中关闭插值。3D 用同一选项：`createRenderer3D(canvas, { scaleMode: 'nearest' })` 或 `createScene3D(canvas, { scaleMode: 'nearest' })`；它应用于该渲染器的所有纹理，恢复 WebGL 上下文后仍有效。设置 `'linear'` 选择平滑插值。

不传时，2D 保留 Canvas 已有的采样设置，3D 保持线性过滤。2D 只在绘制期间修改宿主已有的 `imageSmoothingEnabled`，画完恢复；宿主没有该开关时保留其原有表现。该选项不改变图集坐标、逻辑尺寸或 DPR。使用平滑插值时，完全切掉透明边可能影响轮廓；想保留过渡可在导出图集时保留透明边。

### 把 2D 动画或计分牌贴到 3D 场景

小游戏用 `context.createOffscreenCanvas({ type: '2d', width: 64, height: 24 })` 获取独立画布；H5／App WebView 也可给 `createRenderer2D()` 传入同一文档创建的独立 Canvas。先绘好初始内容，再把画布作为 `createPlane({ texture: source })` 或 `scene.plane({ texture: source })` 的纹理。之后只在内容变化时调用 `renderer2D.render()` 和 `renderer3D.updateTexture(source)`（场景入口也提供 `scene.updateTexture(source)`），再沿用原有帧循环或请求重绘。

参照 [PixiJS `TextureSource.update()`](https://github.com/pixijs/pixijs/blob/v8.16.0/src/rendering/renderers/shared/texture/sources/TextureSource.ts)，更新的是源图，所有共用这张图的网格一起刷新。刷新复用现有 WebGL 纹理，不重建网格，不改变 UV 或画布大小；像素尺寸变化时须换一张源图。还没有活跃纹理时返回 `false`；启用 WebGL 恢复时，下一次重建会读取源图的最新像素。

[微信混合渲染](https://developers.weixin.qq.com/minigame/dev/guide/performance/perf-action-render-bind.html)使用 WebGL 图像上传；[抖音](https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/guide/basic-function/render)、[支付宝](https://opendocs.alipay.com/mini-game/091o6p?pathHash=14a5404f)、[小红书](https://miniapp.xiaohongshu.com/doc/DC608047)的画布规则仍由各宿主入口处理。宿主不能创建离屏画布或不能将其上传为纹理时，可像[《浮阶谜径》](../../apps/wevu-graphics-games/src/games/monument.ts)一样不显示可选计分牌，保留可玩的 3D 场景。

## 在微信小游戏中使用

在小游戏的 `game.js` 入口调用 `startMiniGame(createGame)`。库默认通过微信的 [`wx.createCanvas()`](https://developers.weixin.qq.com/minigame/dev/api/render/canvas/wx.createCanvas.html) 创建屏幕画布，然后驱动 `resize(viewport)`、`frame(seconds)` 和 `input(kind, x, y, pointerId)`。如果项目已经创建屏幕画布，就调用 `startMiniGame(createGame, { canvas })`；库直接复用它，也不指定用 2D、WebGL 还是自定义渲染器。

`layout` 可覆盖默认留白和缩放，不用自己重算触摸坐标。例如现有 HUD 自己避让胶囊时：

```ts
startMiniGame(createGame, {
  layout: () => ({ scale: 1, topInset: 0 }),
})
```

回调接收微信的窗口信息和 [`wx.getMenuButtonBoundingClientRect()`](https://developers.weixin.qq.com/minigame/dev/api/ui/menu/wx.getMenuButtonBoundingClientRect.html) 的只读数据。启动、回前台和收到 [`wx.onWindowResize()`](https://developers.weixin.qq.com/minigame/dev/api/ui/window/wx.onWindowResize.html) 时优先读取 [`wx.getWindowInfo()`](https://developers.weixin.qq.com/minigame/dev/api/base/system/wx.getWindowInfo.html)（基础库 2.20.1 起）；没有此接口时自动使用 [`wx.getSystemInfoSync()`](https://developers.weixin.qq.com/minigame/dev/api/base/system/wx.getSystemInfoSync.html)。回调只计算布局，不主动触发窗口变化。省略字段沿用原规则；可指定四边留白，但库不自动把竖屏 `safeArea` 转成横屏坐标。留白使用窗口逻辑像素，`scale` 是一个游戏单位占用的窗口逻辑像素，`pixelRatio` 可覆盖默认的窗口到画布像素倍率。

渲染器使用 `resize(viewport)` 收到的宽高和倍率；触摸、批量触点、滚轮位置按同一缩放换算。留白仅供游戏摆放视图，不平移画布、不裁剪输入。布局变化会取消旧手势，重复的窗口通知不额外重绘。

需要接入分享卡片、游戏入口或其他宿主场景时，在游戏对象上实现 `enter(entry, reason)`。`start` 在初始化布局后、首帧前调用，优先读取 [`wx.getEnterOptionsSync()`](https://developers.weixin.qq.com/minigame/dev/api/base/app/life-cycle/wx.getEnterOptionsSync.html)，旧宿主可回退到 `wx.getLaunchOptionsSync()`。`resume` 只在从后台回到前台时接收本次 [`wx.onShow`](https://developers.weixin.qq.com/minigame/dev/api/base/app/life-cycle/wx.onShow.html) 的参数，不重读上次启动参数。宿主未提供数据时 `entry` 为 `undefined`，未实现 `enter` 时不查询启动参数。

库不解析 `query`、不注册路由，也不重置游戏进度。[浮阶谜径](../../apps/wevu-graphics-games/src/games/monument.ts)只识别 `bridge=1` 或 `bridge=2`，普通回前台或参数无效都保留当前玩法状态；从第二座桥进入后重玩也留在这个起点。

如果宿主在注册监听时同步退后台并返回，库仍先把原来的挑战交给 `start`，首帧前再派发排队的 `resume`。无参数的 `resume` 不会覆盖或重放冷启动参数。

### 原生菜单转发

要自定义右上角的转发卡片，在游戏对象上定义 `share: () => ({ title, imageUrl, query: { bridge: 2 } })`。库只在玩家点击原生菜单时读取最新卡片，自动编码键值对象；也可传原生 `query` 字符串。`enter` 仍由玩法自行解释参数。

| 宿主 | 支持的自定义字段 |
| --- | --- |
| 微信 | `title`、`imageUrl`、`query`；也可传微信专有 `imageUrlId`、`path`、`toCurrentGroup` 或 `promise`。 |
| 百度 | [菜单转发](https://smartprogram.baidu.com/docs/game/api/share/onShareAppMessage/)只使用 `title`、网络 `imageUrl` 和 `query`；本地图片路径不转发。 |
| 京东 | [菜单分享](https://mp-docs.jd.com/doc/minigame/gamdedev/gameapi/3015)从京东 App 13.2.2 起可用，使用 `title`、网络 `imageUrl` 和 `query`；没有网络封面时不提交自定义卡片，默认卡片由宿主决定。 |
| 小红书 | [站内菜单转发](https://miniapp.xiaohongshu.com/doc/DC550690)复用 `title`、网络 `imageUrl` 和 `query`。此入口不转发本地封面或独立分包 `path`。 |

何时显示菜单由项目通过各宿主的 `showShareMenu()` 决定。库要求监听和解绑同时可用，停止时只移除本局回调，不主动发消息或改菜单状态。H5／App WebView、抖音和支付宝入口暂不接管此菜单；已有转发接入时可省略 `share`。

微信、抖音和京东小游戏（京东 App 13.2.2 起）可用 `captureCanvas(canvas, { output: { width: 500, height: 400 } })` 导出已绘制的画面，得到宿主临时路径。接口复用 [微信](https://developers.weixin.qq.com/minigame/dev/api/render/canvas/Canvas.toTempFilePath.html)、[抖音](https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/api/javascript-api/drawing/picture/canvas-to-temp-file-path)和[京东](https://mp-docs.jd.com/doc/minigame/gamdedev/gameapi/2992)的 `Canvas.toTempFilePath()`，自动识别 `tempFilePath` 或 `toTempFilePath` 结果字段。临时路径的用途由宿主决定；库不自动重绘、转发或保存到相册。

- `frame` 是裁剪区；传入 `viewport` 时使用游戏逻辑坐标，不传时使用画布像素。可通过 `format` 和 `quality` 选择输出格式及 JPEG 画质。
- 不传 `output` 时保留裁剪区的像素尺寸；传入尺寸默认居中裁剪、不拉伸，指定 `fit: 'stretch'` 则按目标尺寸拉伸指定裁剪区。
- 在已有可读画面的时机调用。WebGL 未保留绘图缓冲时，应在渲染后同一帧导出。库不会改变渲染器的上下文选项。[火把地牢](../../apps/wevu-graphics-games/src/games/dungeon.ts)生成 5:4 的棋盘预览，导出失败时保留普通转发卡片。

H5／App WebView 用同一个 `captureCanvas()`，显式选择图片字节，而非小游戏的临时路径：

```ts
const image = await captureCanvas(canvas, {
  as: 'blob',
  output: { width: 500, height: 400 },
})
```

普通画布用 `HTMLCanvasElement.toBlob()`，`context.createOffscreenCanvas()` 返回的原生离屏画布用 [`OffscreenCanvas.convertToBlob()`](https://developer.mozilla.org/en-US/docs/Web/API/OffscreenCanvas/convertToBlob)，两者都返回 `Blob`。`frame`、`viewport`、缩放和裁剪规则一致；无需裁剪或缩放时直接编码原画布。库不创建对象 URL、不发起下载。若业务用 `URL.createObjectURL(image)` 预览，预览结束后自行释放。浏览器不允许读取受跨域污染的画布时，请求会拒绝，不会返回空白图掩盖错误。

小图预览可用 `await captureCanvas(canvas, { as: 'data-url' })`，直接按宿主默认格式编码整张画布。也可以传与 Blob 和临时文件相同的 `viewport`、`frame`、`output`，例如把游戏中的一块逻辑区域缩成 96×64 像素：

```ts
const preview = await captureCanvas(canvas, {
  as: 'data-url',
  viewport: { width: 360, height: 720 },
  frame: { x: 60, y: 190, width: 240, height: 160 },
  output: { width: 96, height: 64 },
})
```

H5／App WebView 的普通 Canvas 始终优先在所属文档中创建未挂载的 2D 画布；不需变换且源画布可编码时直接读取原画面。没有文档的小游戏画布可传 `createOffscreenCanvas: context.createOffscreenCanvas`，前提是新画布既能用 `drawImage()` 读取源画布，也支持 `toDataURL()`。[微信小游戏](https://developers.weixin.qq.com/minigame/dev/api/render/canvas/Canvas.toDataURL.html) 2.11.0 起和[京东小游戏](https://mp-docs.jd.com/doc/minigame/gamdedev/gameapi/2992)的文档列出了 Canvas 编码接口，仍需验证对应设备上的离屏画布。其他宿主缺少相关能力时请求会拒绝，不伪造路径。浏览器原生 `OffscreenCanvas` 可直接用 `blob`，或提供能编码的中转画布来生成预览；大图或指定格式／画质优先用 Blob 或临时文件。预览字符串不是小游戏的分享封面文件。

`input` 收到 `start`、`move`、`end` 或 `cancel`，坐标为逻辑像素。默认只跟踪主触点，另一根手指不会抢占拖动；只需要点击的游戏处理 `start` 即可（例如[赛车](../../apps/wevu-graphics-games/src/games/kart.ts)的按钮也可拖动和松手）。需要双指缩放、虚拟摇杆同时开火等组合交互时，在 `createGame` 返回的对象上设置 `multiTouch: true`，按 [`Touch.identifier`](https://developers.weixin.qq.com/minigame/dev/api/device/touch-event/Touch.html) 对应的 `pointerId` 独立追踪触点。游戏自己决定怎么解释手势，[靶场对抗](../../apps/wevu-graphics-games/src/games/training.ts)用它处理同时按下的多个靶格。

需要拖动或压力输入时，`input(kind, x, y, pointerId, touch)` 的第五个参数包含 `startX/startY`（按下位置）、`deltaX/deltaY`（自上次事件的移动量）和微信原生的 `timeStamp`、`force`。宿主未上报的字段会省略，不把缺失值当作 `0`；`startMiniGame` 总是传入详情，手动调用 `input` 时可省略。赛车用按下时的高度定位方向控制区，拖离按钮也能继续转向。手势、阈值与拾取仍由应用决定。

如果同一画布要区分轻点与拖动，可把 `createDragGesture({ threshold: 8, onDrag, onTap })` 返回的函数接到 `@wevu/pixijs/game` 的 `input`。它只跟踪第一个触点，达到阈值后报告位移，正常抬起且未拖动才触发轻点；微信 [`wx.onTouchCancel`](https://developers.weixin.qq.com/minigame/dev/api/device/touch-event/wx.onTouchCancel.html) 等取消事件不会触发动作。库不接管镜头、动画或刷新。

按钮、菜单及棋子等需要等抬起再确认的操作，可把 `createTapGesture()` 接给 `input`：

```ts
const pick = stage.hitTest.bind(stage)
const input = createTapGesture({
  pick,
  onTap: target => actions.get(target)?.(),
})
```

`pick` 只做命中查询，在按下和有效抬起时调用。返回同一个节点或业务标识才算点击；未命中返回 `undefined`，玩法状态在 `onTap` 中更新。默认任一次移动达到 8 个逻辑像素就放弃本次点击，可调 `threshold`；设为 `Infinity` 只比较目标。启用 `multiTouch` 时各 `pointerId` 独立；取消不会触发。无需绑定 DOM 事件，游戏可以使用自己的拾取规则。每个游戏实例创建自己的手势。

需要显示按压状态时，传 `onPressChange(target, pressed, pointerId)`。按下命中目标时收到 `true`；达到拖动阈值、抬起或收到取消时收到一次 `false`。抬起时先用按压状态下的形状做命中查询，再清除反馈；只有有效轻点才会随后执行 `onTap`。可在反馈回调里改颜色或显示提示，再用当前场景的 `invalidate()` 请求重绘。与 [PixiJS 的 pointerdown、pointerupoutside 和 pointertap](https://github.com/pixijs/pixijs/blob/v8.16.0/src/events/EventBoundary.ts) 一样，按压状态和操作确认分开；App WebView、H5 和微信、抖音、支付宝、小红书等入口沿用已有的触点归一化。《火把地牢》的重开按钮与《浮阶谜径》的机关使用同一套回调。

需要同时计算多个触点时，可启用 `multiTouch: true` 并实现 `touchInput({ kind, touches, changedTouches, timeStamp })`。每次微信 [`wx.onTouchMove`](https://developers.weixin.qq.com/minigame/dev/api/device/touch-event/wx.onTouchMove.html) 等原生事件只发一批：`touches` 是更新后的游戏逻辑坐标，`changedTouches` 含这批变动（包括已抬起或取消的触点）。`input` 仍可独立使用，也可同时订阅。正常输入先派发逐指的 `input`，再发整批；切后台、布局变化或宿主未指明取消触点时，整批取消先发，避免旧手势残留。

可直接把 `createTapGesture()` 的返回值交给 `input`。手工转发时，把原始 `details` 作为手势的第五个参数；在 `touchInput` 里遍历 `changedTouches` 时则传原始 `frame`。这样，即使反馈回调同步切后台、关闭场景、改变布局或收到宿主取消，未确认的轻点也不会执行，不需要再订阅平台事件。

启用 `multiTouch: true` 后，可用 `touchInput: createPinchGesture({ onPinch, onPinchStart, singleInput })`。`onPinch(scale, centerX, centerY)` 给出相对双指初始距离的倍率和当前中心。用 `onTransform(scale, centerX, centerY, rotationDelta)` **替代** `onPinch`，可同时收到本次移动的转角（弧度，顺时针为正，取最短角度）；触点重合或刚分开时转角为 `0`，避免方向跳变。为兼容共享配置，如果提供了 `onPinch`，它仍优先。回调不移动节点、不修改相机、不安排刷新；应用可以只用自己需要的数值。

正常抬手也会补报尚未上报的缩放、中心和转角；以宿主提供的结束坐标为准，例如微信的 [`wx.onTouchEnd`](https://developers.weixin.qq.com/minigame/dev/api/device/touch-event/wx.onTouchEnd.html)。抬手坐标没变时不会重复回调；取消不会补报，也不会变成单指轻点。

`singleInput: createDragGesture(...)` 可保留单指轻点和拖动：第二指接管时取消单指，全部抬起后才开始下一次单指操作。[《榫卯营造》](../../apps/wevu-graphics-games/src/games/architecture.ts)用同一个回调实现双指缩放和旋转，仍支持单指绕看、轻点重开和 PC 滚轮。

需要按方向走格、翻页或切换视角时，为每个小游戏或 Canvas 分别创建 `createSwipeGesture({ onSwipe })`，用作小游戏的 `input`，或传给普通页面的 `surface.bindTouch({ input })`。两个入口分别从 `@wevu/pixijs/game` 和 `@wevu/pixijs` 导入：

```ts
const input = createSwipeGesture({
  threshold: 24,
  onSwipe: direction => moveOneTile(direction),
})
```

只跟踪首指，抬起时用按下到抬起的净位移判定 `left`、`right`、`up`、`down`；主轴至少移动 24 个逻辑像素，两个轴相同时取水平方向。途中经过阈值但又移回起点，不算滑动；取消不会触发，第二指不会接管。回调还可读取 `pointerId`，不需要读取宿主时间戳或设备像素比。参考 [PixiJS EventBoundary](https://github.com/pixijs/pixijs/blob/v8.16.0/src/events/EventBoundary.ts) 对按下、抬起与命中的分层；[微信](https://developers.weixin.qq.com/minigame/dev/api/device/touch-event/wx.onTouchEnd.html)、[抖音](https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/api/javascript-api/foundation/system/click-event/tt-on-touch-end)、[支付宝](https://opendocs.alipay.com/mini-game/08ux41?pathHash=3a6b61f2)和[小红书](https://miniapp.xiaohongshu.com/doc/DC014626)的结束事件差异由宿主适配层处理。支付宝以抬手前最后一个可用坐标为准。普通页面仍须按其 Canvas 能力绑定触控事件。

若玩法不依赖触点事件就换关、重开，或由另一种控制方式先改变位置，可调用 `input.reset()` 丢弃仍按住的滑动，避免旧手势应用到新状态。

切后台或逻辑布局变化（窗口宽高、玩法缩放或安全区）会取消当前触点，避免把旧手势带入新布局；切后台还会暂停帧循环。仅设备像素比改变时，画布按新倍率重绘，按住的触点仍可正常移动和抬起。返回的停止函数释放帧循环和宿主监听。不需要触摸，或者项目已自行处理原生触摸时，不实现 `input` 和 `touchInput`，库不会注册触摸监听。需要自定义宿主或测试时钟，可传入 `host` 和 `clock`，不需要注册全局适配器。

实体键盘统一用 `keyInput(kind, event)`。按下为 `down`，松开为 `up`，失去输入时为 `cancel`。用 `event.code` 判断物理键位，用 `event.key` 读取当前键值；`event.repeat` 区分长按。切后台会取消仍按住的键，按键映射和重复策略由玩法决定。未实现 `keyInput` 或宿主缺少完整的注册、解绑接口时不监听，不影响触控。

H5 给游戏画布加 `tabindex="0"` 及可理解的标签，例如 `<canvas tabindex="0" aria-label="弯道冲线"></canvas>`。玩家用 Tab 或点击聚焦后才会收到[浏览器键盘事件](https://www.w3.org/TR/uievents/#events-keyboardevents)；画布或窗口失焦会取消仍按住的键。库不抢焦点、不拦截浏览器默认操作，也不会读取其他输入框。App WebView 是否转发实体键盘事件取决于容器，未做真机验收。

微信 PC 使用 [`wx.onKeyDown`](https://developers.weixin.qq.com/minigame/dev/api/device/keyboard/wx.onKeyDown.html) 和 `wx.onKeyUp`（基础库 3.6.0+）；先点击前台游戏窗口才会收到按键。抖音使用[官方 PC 键盘接口](https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/guide/open-ability/pc-game/game-tutorial#能力支持)（基础库 3.54.0+），不会在移动端尝试注册。[《弯道冲线》](../../apps/wevu-graphics-games/src/games/kart.ts)的同一份 `keyInput` 用方向键或 A/W/D 换道，结算时按 Enter 重开。

自定义宿主的按下和松开若提供时间戳，应使用同一时钟。可成对实现 `onKeyBlur`、`offKeyBlur` 以转发独立的键盘失焦通知，不用把失焦模拟成切后台。

在 `frame()` 内调用 `getGamepads()` 即可读手柄。`startWebGame` 使用画布所在文档的 [`navigator.getGamepads()`](https://w3c.github.io/gamepad/#dom-navigator-getgamepads)，不需要自己注入宿主；微信 PC 使用 [`wx.getGamepads()`](https://developers.weixin.qq.com/minigame/dev/api/device/gamepad/wx.getGamepads.html)（基础库 3.6.4 起，官方列出 Windows 微信支持）。自定义宿主仍可用 `startMiniGame(create, { readGamepads })`。

手柄只在前台、调用时读取。宿主不支持时返回空列表；保留原始槽位、设备编号、摇杆轴和按键值，不自动建立帧循环、不合成键盘或触控，也不限制按键映射。底层可能复用对象，跨帧比较请保存需要的数值。[《弯道冲线》](../../apps/wevu-graphics-games/src/games/kart.ts)用左摇杆或方向键换道，标准布局的确认键开赛或重开；触控和键盘优先，新连接或回到前台时不会把已经按住的方向当作新操作。

浏览器可能要等玩家实际操作手柄后才会暴露设备；库不模拟用户输入。断开后的槽位仍可能保留 `null`，用 `getGamepads().find(pad => pad?.connected)` 找已连接的设备。宿主不支持、页面在后台或权限策略禁止时返回空列表。内嵌页面按浏览器的 `gamepad` 权限策略配置；App WebView 是否能读取外接手柄取决于容器和系统，未做实体手柄验收。

倾斜、平衡或体感玩法可声明 `accelerometer: { interval: 'game', onSample({ x, y, z }) { … } }`。微信、抖音移动端、支付宝和京东使用各自的原生传感器，要求完整的启动、停止、监听和解绑接口。H5／App WebView 使用画布所属窗口的浏览器运动事件。两类入口都只在前台交付采样，切后台或停局会停止本局采样；没有可用数据时，键盘和触控仍可用。

| 宿主 | 频率与限制 |
| --- | --- |
| 微信 | [`wx.startAccelerometer`](https://developers.weixin.qq.com/minigame/dev/api/device/accelerometer/wx.startAccelerometer.html) 支持 `game`、`ui`、`normal`；要求 [`wx.offAccelerometerChange`](https://developers.weixin.qq.com/minigame/dev/api/device/accelerometer/wx.offAccelerometerChange.html)（2.9.3+） |
| 抖音 | [`tt.onAccelerometerChange`](https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/api/javascript-api/device/jerkmeter/tt-on-accelerometer-change) 固定约 5 次/秒，不传 `interval`，要求 [`tt.offAccelerometerChange`](https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/api/javascript-api/device/jerkmeter/tt-off-accelerometer-change)（1.94.0+）；PC 不调用 |
| 支付宝 | [`my.startAccelerometer`](https://opendocs.alipay.com/mini-game/6006566c_my.startAccelerometer?pathHash=058705c5) 支持 `game`、`ui`、`normal`（2.1.57+）；文档注明开发者工具不支持 |
| 京东 | [加速度计](https://mp-docs.jd.com/doc/minigame/gamdedev/gameapi/3226)支持 `game`、`ui`、`normal`（京东 App 13.2.0+）；解绑传回同一个回调 |
| H5／App WebView | 安全上下文内监听 [`devicemotion`](https://developer.mozilla.org/en-US/docs/Web/API/Window/devicemotion_event)，读取 `accelerationIncludingGravity`（m/s²）；采样频率由浏览器决定，忽略 `interval` |

`onSample` 接收原始三轴快照，不换算单位、滤波、转轴或请求绘制。各宿主的量纲可能不同，例如[支付宝](https://opendocs.alipay.com/mini-game/08ujw7?pathHash=92c9bd73)报告 m/s²。《弯道冲线》按横向分量占总加速度的比例换道，不依赖宿主的数值刻度；按住触屏或键盘时优先手动控制。同一原生 SDK 的多局游戏共用传感器，最后一局结束采样时才停止硬件。

若浏览器提供 [`DeviceMotionEvent.requestPermission()`](https://developer.mozilla.org/en-US/docs/Web/API/DeviceMotionEvent/requestPermission_static)，由应用在「启用体感」按钮的点击回调里请求，库不会自动弹出授权。只有三个轴都有有效数据时才会调用 `onSample`；没有传感器、未授权或 App WebView 不转发事件时，继续使用触控或键盘，无需切换玩法实现。

鼠标悬停、按下和松开共用玩法接口 `mouseInput: { move({ x, y }) { … }, down({ button }) { … }, up({ button }) { … } }`，只声明需要的回调。微信 PC 对接 [`wx.onMouseMove/Down/Up`](https://developers.weixin.qq.com/minigame/dev/api/device/mouse-event/wx.onMouseMove.html)，抖音 PC 对接 [`tt.onMouseMove/Down/Up`](https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/api/javascript-api/device/mouse/tt-on-mouse-move)（3.54.0+）。抖音移动端不注册。同一动作只需要对应的一对 `on`/`off` 接口；停止时只移除本游戏的监听。

H5 用画布的 [Pointer Events](https://w3c.github.io/pointerevents/#chorded-button-interactions)，不把触屏或手写笔当成鼠标。从画布按下后，在当前窗口内移出画布仍可收到移动和松开（只派发给操作开始的游戏）。失焦、切后台、浏览器取消或停止时结束跟踪，不伪造 `up`。App WebView 是否转发实体鼠标事件取决于容器，未做真机验收。

`x`、`y` 和触控共用游戏逻辑坐标；`movementX/Y`、`button` 和 `timeStamp` 保留宿主值（`button` 的 0/1/2 分别为左/中/右）。库不自动重绘，也不改变现有 `input`／`touchInput` 路径：H5 鼠标主键仍可操作只支持触控的游戏。若同时监听两条路径，同一个玩法动作只在一条路径处理。[《榫卯营造》](../../apps/wevu-graphics-games/src/games/architecture.ts)用鼠标移动高亮下一件构件，安装仍由原来的触控处理，不会安装两次。

需要滚轮时，在玩法返回对象上实现 `wheelInput({ x, y, deltaY, deltaMode })`。H5、微信 PC（[`wx.onWheel`](https://developers.weixin.qq.com/minigame/dev/api/device/wheel-event/wx.onWheel.html) / [`wx.offWheel`](https://developers.weixin.qq.com/minigame/dev/api/device/wheel-event/wx.offWheel.html)）和抖音 PC（[`tt.onWheel`](https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/api/javascript-api/device/wheel/tt-on-wheel) / [`tt.offWheel`](https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/api/javascript-api/device/wheel/tt-off-wheel)，基础库 3.54.0+）共用这一回调。

类似 [PixiJS EventSystem](https://github.com/pixijs/pixijs/blob/v8.16.0/src/events/EventSystem.ts)，库将 `x`、`y` 换算为游戏逻辑坐标，保留 `deltaX/Y/Z` 和宿主时间戳，不把滚动量乘上 DPR。浏览器提供 [`deltaMode`](https://developer.mozilla.org/en-US/docs/Web/API/WheelEvent/deltaMode)：`0` 像素、`1` 行、`2` 页；微信、抖音没有明示单位时省略它，玩法不要猜测刻度或单位。

H5 仅派发指针位于当前画布内的滚轮事件，不拦截页面滚动，带 Ctrl 或 Meta 的滚轮保留给浏览器。后台不派发、不补发，不模拟触摸或自动请求下一帧。未实现回调或宿主缺少完整监听对时不注册；抖音移动端不调用 PC 监听接口。

[《榫卯营造》](../../apps/wevu-graphics-games/src/games/architecture.ts)通关后可滚动查看建筑细节，重新开局恢复默认镜头。缩放范围、灵敏度与如何处理横向滚动由游戏决定。

连续动画无需配置。回合制、解谜等玩法可以返回 `frameMode: 'on-demand'`，然后在状态改变时调用启动回调第二个参数里的 `invalidate()`。库合并待执行的请求，并在首屏、窗口尺寸变化或游戏回到前台时自动补一帧；切到后台前已取出的旧回调即使晚到，也不会绘制或接管新帧。触摸本身不强制重绘，异步加载同样可以主动请求。自定义渲染器和 `clock` 仍然可用。

短动画可注册 `context.onFrame(update)`，类似 [PixiJS `TickerPlugin`](https://github.com/pixijs/pixijs/blob/v8.16.0/src/app/TickerPlugin.ts) 在绘制前更新。更新接收与 `frame(seconds)` 相同的时间差，不创建独立定时器。按需模式下动画会唤醒游戏，并在仍有更新时保持运行；返回 `false` 或调用注册返回的取消函数可移除更新，最后一次更新的结果仍由当帧绘制。更新中新增的订阅从下一帧开始，后台不推进，停局清理全部订阅。

```ts
// 按业务需要更新；精灵帧动画可直接使用上文的 ticker 选项。
let elapsed = 0
const cancel = context.onFrame((seconds) => {
  elapsed += seconds
  cube.rotation[1] = Math.min(elapsed, 1) * Math.PI / 2
  if (elapsed >= 1) {
    return false
  }
})
// 提前离开当前关卡时可调用 cancel()。
```

[《浮阶谜径》](../../apps/wevu-graphics-games/src/games/monument.ts)用帧订阅推进 3D 走桥，并在重开时取消。窗口、输入、素材仍由选定的小游戏或 H5／App WebView 入口适配。

**每局限帧**：在 `createGame()` 返回的对象上写 `maxFrameRate: 30`，同一份玩法可在 H5、App WebView 和原生小游戏使用。值须为至少 1 的有限数字，启动时读取。它限制连续 `frame()` 的平均频率，不保证每两帧的间距完全相同，不修改宿主的 `requestAnimationFrame`，也不影响按需重绘。实际布局变化和回前台会在下一宿主帧立即重画；宿主慢于目标时不追帧。

**每局像素上限**：在同一个返回对象上写 `maxPixelRatio: 1.5`，用 `resize({ width, height, pixelRatio })` 收到的倍率调整渲染器。类似 [PixiJS `ViewSystem.resolution`](https://github.com/pixijs/pixijs/blob/v8.16.0/src/rendering/renderers/shared/view/ViewSystem.ts)，画布缓冲区和逻辑坐标是两回事。值须为正有限数，启动时读取；低于上限的设备不会被放大。该字段只会进一步降低宿主布局算出的像素倍率（包括显式布局与微信启动选项），不改变逻辑宽高、触点或安全区。六个原生小游戏入口和 H5／App WebView 均复用此规则，无需在启动代码中写平台分支。

上限相对于**窗口逻辑像素**。短屏布局若把玩法逻辑宽高放大两倍，`resize()` 收到的像素倍率会再减半，两者相乘仍得到正确的画布缓冲区大小。

需要改变**原生宿主**的动画帧回调频率时，仍可用 `startMiniGame(createGame, { preferredFrameRate: 30 })`。使用默认时钟且宿主支持时，启动后调用一次微信 [`wx.setPreferredFramesPerSecond`](https://developers.weixin.qq.com/minigame/dev/api/render/frame/wx.setPreferredFramesPerSecond.html)，有效范围 1–60。不保证设备达到指定帧率；宿主不支持时仍按原有频率运行。该设置作用于宿主，不随单个游戏停止自动重置；项目已管理帧率时不要传这个选项，或传自己的 `clock`。

`frame(seconds)` 接收两次实际绘制之间的实测时间差，不根据目标帧率伪造时间。默认优先使用标准 `performance.now()` 毫秒时钟，宿主不提供时沿用 `Date.now()`。微信小游戏的性能分析接口 `wx.getPerformance().now()` 返回微秒，不会自动接入；自定义 `clock.now()` 仍应返回毫秒。时间差默认上限为 0.05 秒；限帧或设定较低的 `preferredFrameRate` 后，默认上限至少容纳一个预期间隔。可用 `maxFrameDelta` 显式指定秒数上限（`Infinity` 不截断）。首帧、回前台及按需唤醒仍以零时间差开始。

时钟若暂时返回 `NaN` 或无穷值，库仍允许刷新画面，但不推进游戏或页面动画；下一有效样本重新建立计时基准，不补算异常期间的时间。不要在运行中混用系统时间和相对时间。

### 3D 关节

从 `@wevu/pixijs/physics` 按需引入 `createJointWorld3D`。它在旋转世界之上增加 `addJoint`、`removeJoint` 和 `jointCount`。微信示例「关节实验室」位于 `engines/flight/joints`。

```ts
import { createJointWorld3D } from '@wevu/pixijs'

const world = createJointWorld3D({ gravity: [0, -9.8, 0], step: 1 / 120 })
const pin = world.add({ position: [0, 1, 0], radius: 0.1, mass: 0 })
const arm = world.add({ position: [1, 1, 0], halfSize: [1, 0.1, 0.1] })
const joint = world.addJoint(pin, arm, { type: 'hinge', anchorB: [-1, 0, 0] })
world.advance(1 / 60)
world.removeJoint(joint)
```

`anchorA` 和 `anchorB` 为两端相对质心的局部坐标，默认在质心。`hinge` 保持锚点重合并对齐两端的局部转轴 `axisA`、`axisB`（均默认 Z 轴），允许绕轴旋转。`distance` 维持 `length`，`rope` 只限制最大长度，`spring` 使用自然长度 `length`、刚度 `stiffness` 和阻尼 `damping`。参数非负，弹簧每个物理子步只施力一次。默认关闭相连两体的碰撞；需要碰撞时传 `collideConnected: true`。移除刚体会解绑关联关节，移动静态锚点会唤醒连接的动态体。

### 3D 物理压测与轻量渲染

包目录执行 `pnpm bench:physics3d`，构建后运行固定步长基准。128、512 个分散自旋盒体，32 个盒体组成的八组四层堆叠，以及 32 个带固定锚点的摆件分别预热 32 步、采样 160 步。堆叠组关闭休眠，避免把空跑计入成绩。`mean` 是平均毫秒/步，`p95` 是 20 批、每批 8 步均耗的第 95 百分位。`contacts` 与 `candidates` 累计首轮接触及候选，`drift` 为末态最大位置或杆长偏差。此基准不计场景创建、绘制与传输时间，不能当作设备 FPS。

只绘制自定义网格时可从 `@wevu/pixijs/3d` 导入 `createMeshRenderer3D`，保留材质、UV、反投影和上下文恢复，半透明网格按输入顺序绘制。需要内置盒体、平面、拾取、动态纹理更新或透明深度排序时使用 `createRenderer3D`。

### 2000 体物理与实例化联合压测

执行 `pnpm --filter wevu-graphics-particles build:benchmark`，以 `apps/wevu-graphics-particles/dist/benchmark` 为小程序根目录，在微信开发者工具将启动页面设为 `dense`。默认预热 32 帧、采样 120 帧；`dense?mode=short` 或无深度缓冲时预热 8 帧、采样 24 帧。窗口隐藏后本轮中止，可重新压测。压测页不进入常规构建。

`createRigidBatch3D(canvas, bodies)` 从 `@wevu/pixijs/physics` 引入，要求独占 WebGL1 画布和 `ANGLE_instanced_arrays`。传入固定数量的旋转刚体，删除或添加后应重新构建批次。`resize` 之后先 `pack(camera)` 写入模型基向量、半尺寸、中心与光照，再 `draw()`。每帧一次实例化调用，低多边形球与盒体共用 24 个三角形；无深度缓冲时只按中心从远到近排序，交叠物体的遮挡可能不准确。`dispose()` 释放资源。

压测固定 480×480，1000 个球和 1000 个盒体，六面静态墙不绘制。每个回调只计算一次 1/60 秒的物理步，不补步；回调频率也就是每秒完成的物理步数，并非显示器实际呈现帧率。120 Hz 时模拟进度是墙钟的两倍。区间计时使用毫秒时钟，提交不等待 GPU 完成。第 9–32 步的首轮接触总数和摘要可与同一宿主的纯物理压测对照。

### 独立物理线程

构建 `wevu-graphics-particles` 的 benchmark 后，打开 `dense?mode=worker&count=10000`，或用 `dense?mode=worker-driven` 跑五分钟持续施力。使用 `wx.createWorker` 的独立脚本，主线程不创建物理世界。需要支持二进制消息和 WebGL 深度缓冲。Worker 内无法加载 WASM 时，普通短测在 Worker 内使用 TS 并标明后端；持续施力不降级。

`createRigidBatch3D(canvas, count)` 接收外部实例流，`pack(camera, new Float32Array(data))` 后调用 `draw()`；没有新数据时直接 `draw()`，不会重复上传。每个实例占 16 个浮点数，可由 `world.instanceStream()` 或 `packRigidInstances3D(bodies, out)` 生成。发送时使用独立快照，不传整个 WASM 内存。示例最多允许两个未消费的物理步，主线程按序消费后再请求下一步，隐藏或卸载时终止线程。渲染 FPS 包括重绘，更新 FPS 仅计入新状态，物理 Hz 按 Worker 完成时间统计；三者都不是屏幕实际刷新率。

### 万体剖切、放大与跟随

进入「万体触摸交互」后，「剖切」循环显示质心 X ≤ 5、2、8 和全部。它隐藏整层刚体，不切碎模型，拾取也跳过隐藏层；隐藏的刚体仍然参与求解。

- 「放大镜」：拖动黄色取景框，在另一侧看 4 倍局部画面。复用当前插值快照，多一次实例绘制，不重复步进。
- 「跟随」：点选可见刚体，镜头按插值位置跟随；单指环绕、双指缩放。锁定后暂时取消 X 剖切并隐藏遮挡前景，退出恢复原视角和剖面。切换剖面可重新选取。
- 「碰撞调试」：可叠加于任一模式。蓝灰、橙、粉分别表示最近物理步首轮窄相中无接触、接触一对、接触多对（包括与静态墙接触）。黄色选中标记优先。颜色不表示冲量大小。开启时每步额外传回每动态体 1 字节的热图和有界矢量样本。调试显示与当前物理步对齐，不混用上一帧的位置。

在「碰撞调试」中，白色菱形标出首轮接触点，紫色箭头指示法线，青绿色箭头表示求解后的线速度（按屏幕投影缩放，非零箭头设有最短和最长显示长度）。三层可以分别开关。全景最多抽取 192 个接触点、128 个速度并按屏幕网格去重。跟随时只显示目标的记录，法线指向该刚体。密集场景中内核记录达到容量后截断，不影响接触计数或物理求解。

「暂停」会等待在途步骤完成，镜头仍可操作。「单步」每次前进 1/60 秒，继续时不补跑暂停时间。调参可修改向下重力、弹性和摩擦，下一步作用于当前场景，无需重建；「默认」恢复 0、0.94、0.04。关闭调试恢复连续运行，保留参数至本次交互结束。
### 万体物理诊断

对比更改前后的同一万体场景：在本包目录运行 `node scripts/benchDenseStep.mjs /path/to/before.wasm`，默认用 `dense3d-large.wasm` 对照。固定四轮、同一组持续施力，交错预热、采样并核对刚体状态字节、位姿、候选与接触数；这是计算内核对照，不能替代手机上的实际提交率和五分钟耐久。

在 `apps/wevu-graphics-particles` 用 Rust 1.100.1（含 `wasm32-unknown-unknown`）执行 `pnpm build:diagnostic`，在开发者工具预览 `dist/benchmark`。扫码后保持前台；先看联合画面，再等纯物理对照结束，点「复制报告」。`diagnostic?mode=short` 仅验证链路，不判定容量。普通构建和五分钟耐久包都不载入诊断探针。

- 联合压测沿用耐久页的调试采集、单在途、位姿差分和 480×480 实例绘制。诊断的联合、回放和探针共用同一条持续施力曲线，将外力输入统一到 1e-9，减少宿主三角函数末位差异的影响。求解仍使用 Float64；不要和旧耐久页逐步比较摘要。500、1000、2000、3000、5000 和 10000 体全部使用正式大内核，横截面 10×10，纵深随数量增长。每档预热 60 步，再收 120 次真实提交；报告列出提交率 ≥59 Hz、帧间隔 P99 <20 ms 且慢帧率 <0.1% 的档位，不外推未测规模或长期稳态。
- 同一初态下主线程与 Worker 交错测 6 组，报告每步毫秒中位数和范围。小档合并连续步；不计加载、快照恢复、线程传输与绘制。万体对照只开关接触统计和流形记录，比较四轮总求解，不代表整个前端调试面板的开销。
- 按首次真机耐久实际完成的 1610 步推进，使用相同施力相位交错重测初态和晚态。初态早晚之差含调度、温控等环境影响，并非温度读数；晚测两种状态之差反映负载变化。不跨内核复制原始内存，以首轮候选、接触和整份位姿摘要校验。
- 独立探针保留真实四轮原地响应。每轮恢复输入，先测排序和建格，再重复目标算子，按配对耗时差除以重复次数估算 SAT、盒流形、球检测和冲量及位置修正。冲量扣除副本成本。余项含扫描、重扫及测量噪声；负差不是负开销，重叠区间不宜判断快慢。报告中主轴 0/1/2 对应 X/Y/Z。

### 万体真机联合压测

在 `build:studio` 的工作台下方可直接进入「万体交互」「分析录制」「对照短测」「5 分耐久」。交互与分析页共用万体物理 Worker，支持暂停、单步、调参、录制回放及本机存档。返回示例库后原场景按离开时的播放状态恢复。单独预览滤镜时执行 `build:effects`，不带物理 Worker。

「对照短测」对应 `phone?mode=compare`，先跑调试基线，再重新建场跑原始位姿预取；每轮独立预热并采集五段各至少 0.6 秒的快照。基线按 60 Hz 限制请求，预取只在有空槽时请求，提交率之比不是求解器加速比。只有五分钟完整采样且每段新快照 ≥59 Hz、帧间隔 P99 <20 ms、慢帧率 <0.1%（间隔 >33.3 ms）才显示实时达标。短测不判定容量或耐久。

在 `apps/wevu-graphics-particles` 执行 `WEVU_DENSE_PHONE=1 pnpm build:benchmark`，用微信开发者工具预览 `dist/benchmark`，扫码直达 `phone`。普通 `pnpm build:benchmark` 保留原首页，可指定 `phone?mode=short` 做五段各 0.6 秒的链路检查，短测不能替代真机耐久。

保持前台，预热 60 步后连续采样五段，每段至少 60 秒。5000 球和 5000 个旋转盒持续受力，Worker 中的 WASM 每次推进 1/60 秒，单步在途，默认预取原始位姿，基线模式使用自适应差分传输。页面在 480×480 画布为每个新快照提交一次实例化绘制，不用插值或重复帧补齐刷新率。点「复制报告」获取设备、系统、SDK、逐段耗时和末段相对首段的变化。

提交率按实际墙钟计算，不是屏幕刷新率。往返从发送请求计到页面收到快照，通信排队估算为逐步扣除 Worker 内部耗时后的非负残差，含桥接和调度。缓冲峰值为已跟踪的 Worker 缓冲，不是整机内存。切后台、Worker 回收或步号不连续会中止测试；重新测试从新世界开始。

### 物理性能分析器
在「万体触摸交互」点「性能」，或打开 `dense?mode=analyze&count=10000`。分析器按需开启碰撞调试，每半秒刷新一次。关闭分析器后保留碰撞调试，可单独关闭。

- 「耗时」显示采样窗内各阶段的均值和峰值。积分、碰撞求解（含索引、窄相、冲量）与位姿打包在同一大内核分段计时；普通步进仍只调用一次内核。通信排队是页面测得的往返时间减去 Worker 内部耗时，绘制提交是 CPU 时间，不是 GPU 完成时间。两条线程可重叠，不应把各项峰值相加。时钟分辨率为 1 ms，短阶段单次可能显示 0。
- 「热点」每 30 个物理步统计全部动态刚体的首轮接触次数，点前三名编号即可跟随。沿 Z 轴分十区按动态端点计数；两个动态体接触各计一次，静态墙不参与排名。
- 「内存」显示最近 30 次采样的主要 Worker 缓冲区（WASM 线性内存、形状和传输缓冲、调试数组、完整快照）。不重复统计共用线性内存的视图，不代表 JS 堆、进程或 GPU 总占用。宿主不支持内存告警时标记不可用。
- 「自动录制」默认阈值 33 ms，可切换 8、16、33、50、100 ms。先预录 60 步；帧间隔、线程往返或同步上传加绘制提交任一超过阈值，保留触发前 60–120 步，再录 60 步并定位异常。每次开启只触发一次。暂停或手动录制会解除待触发状态。原始现场耗时随异常存档保存；回放复现物理状态，不保证重现相同调度停顿。

要做固定输入对照，打开 `dense?mode=analyze&count=10000&profile=1`，保持前台且不要交互。预热 60 步后统计第 61–180 步，页面下方给出实际物理 Hz、碰撞求解、Worker 内部、通信排队、往返均值与 P95、候选和接触总数。对比前先确认两个版本的候选与接触总数相同。二进制字节数包含位姿、调试采样、接触标记和可选施力标记，不含消息元数据。

交互模式在上一帧提交后即可派发到期的下一步，最多一个在途请求。调试帧的位姿、探针和接触标记共享一个二进制包。若前 16 次有效往返中有至少 12 次通信残差达到 2 ms，后续连续交互帧按 Float32 原始位做无损差分。低延迟通道、切换后的首帧、回放定位与差分超出预算时发送完整快照。Worker 耗时包含编码，同步上传包含解码。只有画面未变时才跳过重复调试绘制，不跳过求解或普通插值。

### 物理录制与回放
打开「碰撞调试」后点「录制」。以当前已完成的物理步为起点，记录拖拽、冲击、力场和参数变更。录制期间可以暂停和单步；「停录」后用滑杆、上一步、下一步或播放查看历史。回放只读，可以转动镜头或跟随；「回现场」恢复录制结束时的现场（读档时是打开前的现场），保持暂停并释放回放。退出页面也会释放未保存的录制。

- 每秒一个定位点，自动保留起点、终点和两个可选手动快照。单段最多 18,000 步（5 分钟模拟时间）；内存快照按录制长度逐级稀疏化，跨区间跳转时从较近的快照重演。
- 事件按相邻两步的首轮接触对比较，同一对的多个接触点只算一次。新碰、持续、分离分别表示本步首次出现、两步都有和本步消失。起点不推测上一帧，接触流截断时不推断事件。
- 选择事件类型后，左右箭头定位有该类事件的步骤，中间按钮轮换刚体对。跟随时仅列目标相关事件；编号从 1 开始，静态边界使用墙面名称。

### 保存和复现

1. 停录后定位到要复现的物理步，点「存档」→「保存本地」。本地只保留最新一次保存，分片写入成功后才切换。未保存的回放不会自动写盘。
2. 点「导出」可复制 `WVR3.` 普通或异常复现码，或在支持的微信宿主导出 `wevu-replay.txt`。`WVR1.` 和 `WVR2.` 旧码会在独立世界按原碰撞规则重演，重新导出也保留原版本。输入框和剪贴板有宿主长度限制，较大的存档优先使用文件。
3. 新会话进入相同刚体数量的「碰撞调试」→「读取」，可读本地、粘贴复现码或从微信会话选择文件。长录制分段重演，可在校验期间点「取消导入」。取消或校验失败时仍停在原现场，成功后点「回现场」也会还原导入前的物理步。读档不覆盖当前本地存档。

存档只包含版本、场景标识、从建场起的稀疏操作与调参、关键帧位置、回放游标和校验数据；异常存档另含触发步的计时、热点及缓冲区大小。两者都不携带原始 WASM 内存。复现码最多 4 MiB，录制起点须在建场后 1 小时模拟时间内。新世界重演到末步，逐步核对接触数，按秒及首尾核对位姿后回到保存的游标；长录制可能需要等待。版本、场景或结果不一致时保留原现场。校验用于发现损坏和重演偏差，不认证文件来源。

### 万体镜头控制
打开 `dense?mode=camera&count=10000` 或在「万体触摸交互」中选择「镜头」。单指拖动旋转，双指捏合缩放、同向移动平移，可同时缩放和平移。松手后惯性逐渐停止，重新按下立即刹车。「视角复位」恢复初始视角，不重启物理世界。切回「刚体」会保留当前视角，重新对齐抓取和反馈。
`createInterpolatedRigidBatch3D` 的 `setCamera(camera)` 可在两次 `pack` 之间独立更新视图投影，下一次 `draw` 无需重新上传实例。

### 万体触摸交互

在 benchmark 打开 `dense?mode=touch&count=10000` 或点击「万体触摸交互」。按下选择射线最先命中的球体或旋转盒，空白区域不会吸附到附近物体。黄、紫两种高亮分别跟踪两根手指，不能同时抓取同一刚体。拖动保留抓取偏移并限制牵引冲量；轻点产生局部冲击，原地长按 350 ms 后可拖动半径为 4 个世界单位的吸引力场。取消一根手指不影响另一根。交互模式使用独立 WASM Worker、单步在途与 60 Hz 播放时钟，不使用压测的双步预取。

`createPosePicker3D(width, height, camera, shapes)` 接受固定相机和插值批次的静态形状流。新快照调用 `update(pose)`，绘制后传入同一个 `display(alpha)`，再用 `pick(x, y)` 获取最近命中的索引、中心、相机深度及候选数。坐标应映射到渲染视口，保留两份快照只读。

连线从指尖连到当前插值画面中的刚体，移动时留下短暂粒子轨迹。长按时内圈表示吸引范围，外圈向内收缩；轻点时双环和火花向外扩散。黄、紫分别表示两指施力，重叠受力显示为白色。只有区域施力时，Worker 才随快照返回每体 1 字节的命中标记；反馈关闭时不创建额外的着色器和缓冲。

高亮计时从按下事件进入页面到高亮绘制提交；物理计时从被采用的移动或松开事件到对应物理快照提交。两者不含屏幕呈现延迟。`body.impulse(x, y, z)` 为 WASM 密集刚体施加世界坐标质心冲量，不改变角动量或静态体。
### GPU 快照插值
用 `dense?mode=smooth&count=10000` 短测，或 `dense?mode=smooth-driven` 持续施力五分钟。原 `worker` 模式仍是无插值、按消费速度推进的对照。插值模式需要大容量 WASM、二进制 Worker 消息和带深度缓冲的 WebGL1 实例化。物理快照按 60 Hz 播放，不跳过求解；显示最多滞后一个物理步。缺帧时停在最新位姿，不外推。画面变化率按播放时间推进统计，不代表屏幕刷新率或物理求解频率。

Worker 端先调用 `world.instanceStream(skip, 'pose')` 取得连续位姿流，不能在同一世界混用矩阵与位姿布局。每步只发送该视图的独立快照，不发送整个线性内存。每体 7 个 Float32：中心 XYZ 和单位四元数 XYZW。静态数据每体 4 个 Float32：XYZ 半尺寸和球体标记（球为 1，盒为 0），只发送一次。

主线程用 `createInterpolatedRigidBatch3D(canvas, count)` 创建批次，`resize()` 后调用一次 `setShapes(shapes)`。每个新快照调用 `pack(camera, pose)`，每个渲染帧调用 `draw(alpha)`，0 表示上一帧、1 表示当前帧。位置线性插值，旋转使用最短弧归一化线性插值。静态数组及最近两帧快照须保持只读，供上下文恢复使用。退出时调用 `dispose()`。

### 高密度旋转刚体

从 `@wevu/pixijs/physics` 引入 `createDenseWorld3D({ cellSize: 1.35 })`。它与 `createRotatingWorld3D` 接口相同，按主轴排序，另两轴用位集过滤。`cellSize` 应略大于典型球直径或盒体空间对角线。比格子大的墙体不参与对应轴的过滤；大量超大体或所有物体挤在同一格会降低收益。位置修正后按原求解顺序补检。小场景可继续使用普通旋转世界。

使用 `createWasmDenseWorld3D` 时，碰撞和实例流直接使用旋转轴。首次读取 `body.rotation` 返回当前欧拉角，之后已持有的视图仍随求解更新。万体耐久页 `dense?mode=driven&profile=1` 可在完成后复制逐秒诊断数据，包含墙钟时间戳、碰撞负载及最慢帧所在时段，便于与宿主采样对齐。全程 P99 根据全部采样帧计算，不取各分钟 P99 的平均值。

在包目录执行 `pnpm bench:dense3d` 比较两种路径。每档 500、1000、2000 个动态体，球和旋转盒各半，另有六面固定墙。每步 1/60 秒，四轮求解，关闭休眠，预热 8 步、采样 24 步。输出物理步均耗、P95（毫秒）、首轮候选与接触总数，核对逐步接触摘要和末态校验和；不计绘制、建场或网络开销，不是游戏 FPS。

### 3D 旋转刚体

启用休眠时，默认用一个物理步的重力增速作为低速反弹阈值，避免高弹性物体在地面持续微弹。旋转和关节世界可传 `bounceThreshold`（非负速度），设为 0 保留所有反弹；未启用休眠时默认仍为 0。

`@wevu/pixijs/physics` 的 `createRotatingWorld3D` 支持球体和有向盒体（OBB），复用平动世界的固定步长、查询和迭代参数。`rotation` 为绕 X、Y、Z 依次旋转的欧拉角（弧度），与 `Mesh3D` 一致；`angularVelocity` 是世界坐标角速度（弧度/秒）。`inertia` 为均质物体的局部主惯量，固定体以零表示。通过 `setRotation` 修改姿态会保留世界角速度并重算角动量。
```ts
import { createRotatingWorld3D } from '@wevu/pixijs'

const world = createRotatingWorld3D({ step: 1 / 120 })
const shard = world.add({ position: [0, 0, 0], halfSize: [1, 0.5, 0.3], mass: 2 })
world.impulse(shard, [0, 2, 0], [1, 0, 0]) // 世界坐标施力点，省略时只改变平动
world.advance(1 / 60)
```

`query` 用旋转后的世界轴对齐包围盒筛选，`intersects` 再做精确判定。盒盒使用 15 轴分离测试，面接触按裁剪多边形的质心求解反弹，再由边缘支撑点抑制转动；棱接触与球体使用单点。不是旋转连续检测。高速运动应减小步长。只需平动时继续使用 `createRigidWorld3D`，无需加载旋转求解器。

`createRotatingWorld3D({ sleep: true })` 开启按动态接触组休眠，默认迭代 16 轮；也可传 `sleep: { speed: 0.08, angularSpeed: 0.05, delay: 0.5 }`。静态地板不会把独立堆叠连成一组。`body.sleeping` 可读，`world.wake(body)`、修改姿态或速度、施加冲量、撞击或移除支撑均可唤醒。默认不开启休眠。微信分包 `engines/flight/stack` 可撞击左塔并观察右塔休眠。

### 3D 球体与轴对齐盒体
从 `@wevu/pixijs/physics` 按需导入 `createRigidWorld3D`。`world.add` 传 `radius` 或三轴半尺寸 `halfSize`，质量 0 表示固定体。`advance(seconds)` 默认按 1/60 秒推进，每步最多四轮接触求解；`iterations` 可设 1–64。相碰时采用较小恢复系数与几何平均摩擦系数。只求平动，不处理旋转、关节或连续扫掠。高速弹体另用 `sweepSphere3D`，不要依赖离散步防穿透。

```ts
import { createRigidWorld3D } from '@wevu/pixijs'

const world = createRigidWorld3D({ gravity: [0, -9.8, 0], iterations: 6 })
world.add({ position: [0, -0.5, 0], halfSize: [5, 0.5, 5], mass: 0 })
const ball = world.add({ position: [0, 2, 0], radius: 0.25 })
world.advance(1 / 60)
mesh.position[1] = ball.position[1]
```

用 `move`、`setVelocity` 修改状态，不直接改只读数组。`query(min, max, out?)` 返回包围盒相交候选，`intersects(a, b)` 做精确形状判断。世界沿中心跨度最大的轴排序；`stats` 是最近一次推进的步数和每步首轮候选、接触累计数。《星翼穿梭》用八个可复用盒体表现红晶碎裂，不改变主碰撞扣盾规则。

### 2D 物理与空间查询

从 `/2d` 按需导入 `createPhysicsWorld2D`。世界自带固定步长，直接传每帧经过的秒数，不要再套一层时钟：

```ts
import { createPhysicsWorld2D } from '@wevu/pixijs'

const world = createPhysicsWorld2D({ gravityY: 460, bounceThreshold: 24 })
world.add({ shape: 'box', x: 160, y: 330, width: 320, height: 20, mass: 0 })
const ball = world.add({ shape: 'circle', x: 80, y: 20, radius: 9, restitution: 0.7 })

function frame(seconds: number) {
  world.advance(seconds)
  sprite.x = ball.x - ball.width / 2
  sprite.y = ball.y - ball.height / 2
}
```

- 物体坐标是中心。质量默认 1，设为 0 表示静态。用 `move` 移动中心、`setVelocity` 设速度、`impulse` 施加冲量（速度增量为冲量除以质量）。恢复系数取较大值，摩擦系数取几何平均，两者默认 0。
- `world.intersects(a, b)` 包含相切。`world.query({ x, y, width, height }, out)` 以左上角为起点，清空并复用可选结果数组，返回与区域相交的物体，不保证顺序；宽高都为 0 时是点查询。`remove` 移除单个物体，`clear` 清空世界及累计时间。
- 世界沿分布较宽的轴扫描候选对，密集重叠仍可能退化为两两检测。`world.stats` 记录上次推进的子步数及各子步首轮的候选、接触对数。只求解圆形和轴对齐矩形的平移，不模拟旋转或连续碰撞。高速物体可能穿过薄墙；减小 `step` 时相应提高 `maxSteps`，让单步位移小于障碍厚度。

大量相近尺寸的物体可从 `/2d` 导入 `createGridPhysicsWorld2D({ cellSize: 6, gravityY: 90 })` 代替 `createPhysicsWorld2D`。格边长取常见物体的直径或最大边长，单位与世界坐标一致。每轮重新建立网格，超出格尺寸的物体（例如墙）单独检测。若大多数物体都超过格尺寸，优先使用原来的扫描方式。两种方式共用固定步长和接触求解器，多体同时接触时处理次序可能不同。`onTiming(integrateMs, collisionMs)` 按子步报告积分和含空间索引的碰撞耗时。

### 自定义固定步长

自行实现更新逻辑时，可在现有 `frame(seconds)` 内用 `createFixedStep()`，不另起定时器：

```ts
import { createFixedStep } from '@wevu/pixijs'

const physics = createFixedStep(updatePhysics, { step: 1 / 60, maxSteps: 5 })
return {
  resize,
  frame(seconds) {
    const alpha = physics.advance(seconds)
    draw(alpha)
  },
}
```

`updatePhysics` 每次收到相同的秒数；两帧之间不足一步的时间会累积。单帧超出 `maxSteps` 时丢弃额外整步，只留下不足一步的余量。用返回的 `[0, 1)` 比例在上一个和当前固定步状态之间插值，例如 `sprite.x = previousX + (x - previousX) * alpha`；只在绘制时用插值结果，不把它写回碰撞或计分。前后两个状态相同可以跳过这次更新；重开或瞬移时对齐两个状态，避免画面补播旧位置。换关或重开可 `reset()`，在更新中重置也会停止当前帧剩余的模拟步。

参考 [PixiJS `Ticker.update()`](https://github.com/pixijs/pixijs/blob/v8.16.0/src/ticker/Ticker.ts#L642-L700) 对实测时间和步长限制的处理，该工具只消费传入的秒差，不改变宿主帧率设置、首帧或后台规则。[《弯道冲线》](../../apps/wevu-graphics-games/src/games/kart.ts)的碰撞与计分用固定步，车身、按键位置和镜头共用插值后的画面位置；撞车或冲线直接绘制最终状态。

在游戏初始化时用 `loadImage('assets/torch.png')` 加载包内图片。默认用微信 [`wx.createImage()`](https://developers.weixin.qq.com/minigame/dev/api/render/image/wx.createImage.html)，等待 [`Image.onload`](https://developers.weixin.qq.com/minigame/dev/api/render/image/Image.html) 后返回原图，可直接交给 `stage.sprite(image)` 或用作 3D 纹理。

显式加载远程图片用 `loadImage({ url })`，可和包内路径放进同一个候选列表：

```ts
const image = await context.loadImage([
  { url: 'https://assets.example/torch.webp' },
  'assets/torch.png',
])
```

原生小游戏先下载 HTTPS 图片，再把宿主返回的临时路径交给图片解码；H5／App WebView 直接用浏览器的图片解码和 CORS，不生成临时路径。宿主实际加载失败才尝试下一项，同一来源只尝试一次，成功就返回原图。单字符串仍按原规则原样交给宿主；字符串与 `{ url }` 的缓存分开。全部失败时，`error.cause` 按尝试顺序保留各次错误，原生下载的 HTTP 错误包含 `statusCode`。库不探测格式、绕过域名限制或重复尝试失败候选。

如果离开场景时需要取消，加载时传 `loadImage(source, { signal: controller.signal })`，离开时调用 [`controller.abort()`](#按需加载小游戏分包)。取消只拒绝本次等待，也不再尝试后续候选图。已经开始的共享下载或解码会继续，其他调用仍能取得原图，已经交付的图片不受影响。

已有自己的资源系统时，可在 `startMiniGame` 提供 `loadImage(path)` 解码本地路径（含原生下载的临时文件），或 `loadRemoteImage(url)` 直接解码显式 HTTPS 图片。两者都返回目标画布可直接绘制的已解码对象，不会再调用原生图片工厂。相同来源共享加载，失败不缓存。停止后取消支持中止的下载、拒绝未完成的加载并清空本局缓存，不销毁已交付给场景的图片。

需要下载后自行处理宿主临时文件时，使用 `downloadAsset(url)`。

微信、抖音、支付宝、百度、京东和小红书使用各自的原生下载接口：[`wx.downloadFile`](https://developers.weixin.qq.com/minigame/dev/api/network/download/wx.downloadFile.html)、[`tt.downloadFile`](https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/api/network/download/tt-download-file)、[`my.downloadFile`](https://opendocs.alipay.com/mini-game/08uo7r)、[`swan.downloadFile`](https://smartprogram.baidu.com/docs/game/api/net/downloadFile/)、[`jd.downloadFile`](https://mp-docs.jd.com/doc/minigame/gamdedev/gameapi/2995) 或 [`xhs.downloadFile`](https://miniapp.xiaohongshu.com/doc/DC597780)。项目仍需遵守目标宿主的下载域名规定。宿主报告非 2xx HTTP 状态时，用 `MiniGameDownloadHttpError`（带 `statusCode`）拒绝；支付宝从 `fail` 报告的 HTTP 错误保留原始响应于 `error.cause`。未报告 HTTP 错误状态的原生失败原样传出。临时路径由宿主管理，不保证跨启动；库不自动持久保存、删文件、重试或复用请求。

| 选项 | 支持范围 |
| --- | --- |
| `header`、`signal` | 上述六个宿主共用；`signal` 至少可取消等待 |
| `onProgress` | 仅当宿主返回可监听进度的下载任务时报告，数值保持原样 |
| `filePath` | 微信、支付宝、百度、京东、小红书；省略时返回临时路径 |
| `timeout` | 微信、支付宝、小红书、抖音（抖音基础库 3.83.0+）；使用宿主超时机制 |
| `enableHttp2`、`enableQuic` | 微信；其他原生入口会拒绝这些选项，不默默忽略 |

支付宝只在 HTTP 200 时调用原生 `success`；旧基础库可能只返回 `apFilePath` 而省略 `statusCode`，库仍会返回该临时路径。指定写入路径、超时和原生取消的最低版本见支付宝文档。

京东要求 HTTPS，请求头不能设置 `Referer`，单次下载上限为 50 MB。京东回调 `success` 不代表 HTTP 成功，仍会检查 `statusCode`；`timeout`、`enableHttp2`、`enableQuic` 不受支持。

小红书小游戏没有公开可监听进度或中止传输的下载任务。`signal` 或停局会结束等待并忽略晚到回调，宿主传输和临时文件由平台管理。小红书入口没有接入文件读取，因此 `loadJson({ url })`、`loadText({ url })` 和 `loadBytes({ url })` 会在请求前拒绝；远程图片不受此限制。

游戏停止或 `signal` 取消时，拒绝在途 Promise 并停止派发进度；宿主提供 `abort()` 时中止原生任务。自定义宿主可只实现 `host.downloadFile`；原生任务没有进度解绑方法时，库仍会在结算后断开玩法回调。`downloadAsset` 不在 H5／App WebView 伪造本地路径。

游戏初始化时从上下文调用 `createPath2D()`。微信设备使用 [`wx.createPath2D`](https://developers.weixin.qq.com/minigame/dev/api/render/canvas/wx.createPath2D.html)（小游戏基础库 2.24.6 起）；微信开发者工具使用模拟器的全局 `Path2D`，避免调用底层构造器不可用的 SDK 工厂。用 `moveTo`、`arc` 或贝塞尔曲线构建一次，传给 `stage.path()`。宿主不支持或创建失败时返回 `undefined`，游戏可改用精灵或矩形。自定义 `host.createPath2D` 仍使用自己的工厂。[《火把地牢》](../../apps/wevu-graphics-games/src/games/dungeon.ts)以矢量火焰等待图集加载，没有路径能力时仍可游玩。

自定义 Canvas 字体用 `await loadFont('assets/ember-digits.ttf')`；远程字体可用 `await loadFont({ url: 'https://assets.example/ember-digits.ttf' })`。成功返回可用于 `ctx.font` 的字体名；不支持或原生未能注册时返回 `null`，可继续用系统字体。下载和 Web 解码失败会拒绝。相同来源共享成功或进行中的请求，失败不缓存。

和 `loadImage()` 一样，字体可以按优先顺序提供候选；不需要检查平台或声明格式优先级：

```ts
const family = await context.loadFont([
  { url: 'https://assets.example/title.woff2' },
  'assets/title.ttf',
])
```

每个来源只尝试一次，采用首个成功注册的字体；远程不受宿主支持、返回 `null` 或加载失败时继续尝试下一项。如果没有候选成功，只有全部返回 `null` 才会返回 `null`，玩法可改用系统字体；否则拒绝，并在 `error.cause` 中按尝试顺序保留错误。候选需在任何请求发出前通过校验；停局不会启动下一个候选。

远程字体在微信和抖音先下载，再把临时路径传给 [`wx.loadFont`](https://developers.weixin.qq.com/minigame/dev/api/render/font/wx.loadFont.html) 或 [`tt.loadFont`](https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/api/javascript-api/drawing/font/tt-load-font)。H5／App WebView 使用 Fetch 和 [`FontFace`](https://developer.mozilla.org/en-US/docs/Web/API/FontFace)。支付宝、百度和京东暂不接入远程字体，原有包内字体行为不变。仍需配置下载域名或 CORS。

自定义宿主可为 `startMiniGame` 提供 `loadFont(path)` 或 `loadRemoteFont(url)`，各自替换字符串路径或显式 HTTPS 来源。原生 `loadFont` 确认接受下载临时路径的自定义宿主也可设置 `host.supportsDownloadedFonts`。停止时拒绝尚未完成的请求；已经注册的原生字体不会被卸载，Web 只移除当前局注册的字体。按需绘制的游戏切换 `ctx.font` 后自行调用 `invalidate()`。[《火把地牢》](../../apps/wevu-graphics-games/src/games/dungeon.ts)用包内字体绘制火光读数。

用 `await context.loadText('assets/dialogue.txt')` 读取对白、文本关卡或 GLSL 源码。返回 UTF-8 字符串，去掉文件开头的 BOM，保留空格和换行；库不解析、不执行，也不缓存内容。字符串参数沿用现有规则：H5／App WebView 按页面的资源基准 URL 读取，原生小游戏接受代码包路径或宿主本地路径。

用 `await loadJson('assets/market.json')` 读取结构化素材，返回 `unknown`；第二个参数可传同步或异步解码器，校验数据并推断结果类型。微信小游戏默认通过 [`wx.getFileSystemManager()`](https://developers.weixin.qq.com/minigame/dev/api/file/wx.getFileSystemManager.html) 的 [`readFile`](https://developers.weixin.qq.com/minigame/dev/api/file/FileSystemManager.readFile.html) 异步读 UTF-8。代码包路径从包根写起（如 `assets/market.json`，不是 `./assets/market.json`）。读取、解析和校验错误原样拒绝。

同一局并发读取同一路径时，`loadText()` 和 `loadJson()` 共用一次底层读取，不用调用方自行缓存 Promise。本地路径与 `{ url }` 分开；每次 `loadJson()` 独立解析和校验，修改返回对象不会影响另一个调用。读取完成或失败后不保留内容；下一次调用重新读取。

离开关卡时，可以用同一个 `createGameAbortController()` 取消三种文件读取；也接受标准 `AbortSignal`。信号只取消当前等待，不中止已启动的下载、读取或异步解码，不影响同路径的其他调用。若取消时 JSON 解码还没开始，就不会再调用解码器。

原生远程文本和 JSON 下载结束时，如果已经没有调用在等待，就不再读取临时文件；若有新的或仍在等待的调用，则继续共用这次下载。

```ts
const { signal, abort } = createGameAbortController()
const intro = context.loadText('assets/dialogue.txt', { signal })
const level = context.loadJson('assets/level.json', decodeLevel, { signal })
const header = context.loadBytes('assets/level.bin', { position: 8, length: 16, signal })
// 离开关卡时调用 abort()；这些未完成的 Promise 会拒绝。
```

无需解码器时用 `context.loadJson('assets/level.json', { signal })`。

同一份玩法显式读取远程文本或关卡 JSON 时，传入绝对 HTTPS 地址：

```ts
const level = await context.loadJson({ url: 'https://assets.example/level.json' }, decodeLevel)
const intro = await context.loadText({ url: 'https://assets.example/intro.txt' })
```

微信、抖音、支付宝、百度和京东先用各自的小游戏下载接口取得临时路径，再读文本；H5／App WebView 使用 Fetch，不生成临时路径。仍受宿主合法下载域名或浏览器 CORS 约束；已知的非 2xx HTTP 状态通过 `MiniGameDownloadHttpError.statusCode` 返回。库不缓存、不重试、不保存临时文件。停局会拒绝未完成的加载，并在宿主支持时中止下载或 Fetch。
为兼容没有 `URL` 构造器的小游戏，`{ url }` 使用 ASCII 主机名或标准 IPv4 地址，可带端口，不接受内嵌账号密码。跨端部署建议使用已配置的 HTTPS 域名。

已有虚拟文件系统或测试数据时，可为 `startMiniGame` 提供 `readAssetText(path)`，同步或异步读取本地路径（包括原生下载产生的临时路径）；`readRemoteAssetText(url)` 则替换显式远程文本来源。停止游戏后不会再开始文件读取或 JSON 校验；原生读取无取消句柄时忽略迟到的结果。[《章鱼行情》](../../apps/wevu-graphics-games/src/games/anime.ts)读取包内价格表，读取失败仍可用默认价格玩；首笔成交或切换到下一天后，迟到的价格表留到下一轮采用。

网格、地图或自定义二进制素材用 `await loadBytes('assets/level.bin')` 读取 `ArrayBuffer`。远程素材和文本一样传 `{ url }`，不用自行处理临时文件：

```ts
const header = await context.loadBytes({ url: 'https://assets.example/level.bin' }, { position: 8, length: 16 })
```

上例跳过开头 8 字节，读取 16 字节。小游戏先下载完整素材；微信等支持区间读取的宿主在临时文件上直接读区间，其他宿主读完整文件后再切片。H5／App WebView 指定 `length` 时，在浏览器提供响应流的情况下，拿到所需字节就返回，不等待剩余内容；省略 `length` 则读到文件末尾。不发送 HTTP `Range` 请求，不转 Base64，也不缓存或解码。已知 HTTP 错误、域名权限和停止行为与远程文本相同。

已有二进制资源系统的项目可在 `startMiniGame` 提供 `readAssetBytes(path, range)`，用于本地路径及原生下载的临时路径；`readRemoteAssetBytes(url, range)` 可直接替换显式远程来源。若自定义宿主的 `readFile` 只支持文本，使用 `loadBytes` 时须提供相应的二进制读取器。停止时会拒绝未完成的读取并忽略晚到的回调。微信的 [`FileSystemManager.readFile`](https://developers.weixin.qq.com/minigame/dev/api/file/FileSystemManager.readFile.html) 区间读取依赖基础库 2.10.0+。

收到[微信](https://developers.weixin.qq.com/minigame/dev/api/device/memory/wx.onMemoryWarning.html)或[支付宝](https://opendocs.alipay.com/mini-game/2b435749_my.onMemoryWarning?pathHash=51ce35c1)小游戏内存告警时，库先清除本局已解码的图片缓存。告警前开始的加载仍然完成并交付，但不重新进入缓存。场景持有的图片、GPU 纹理和游戏进度都不受影响。

玩法可再实现 `memoryWarning({ level })` 降低画质或卸载场景纹理。Android 可提供 `5`、`10`、`15`，未提供等级时 `level` 为 `undefined`。宿主须同时支持注册和解绑；关闭图片缓存且没有回调时不监听。前后台均可收到，停局只移除本局监听。支付宝文档列出的主体是企业，基础库要求为 2.1.51+；未提供原生告警的宿主保持原有缓存规则。

`clearImageCache(source?)` 只移除本局已解码的缓存项，返回实际移除数。可直接复用 `loadImage()` 的路径、`{ url }` 或候选列表，不必记录哪个候选加载成功。重复项只计一次，空列表不清理，省略参数才清除整局图片缓存。

六个小游戏、H5 和 App WebView 都可用 `{ maxCachedImages: 32, maxCachedImageBytes: 8 * 1024 ** 2 }` 设置图片缓存预算（已有画布时与 `canvas` 一起传）。普通 Canvas 页面可把同样的选项传给 `useGraphicsPage()`，上限按每个已挂载场景独立计算。两项都须是非负安全整数；任一项为 `0` 时只合并在途请求，省略的上限不生效。小游戏的本地和 HTTPS 图片共用预算，优先保留最近经 `loadImage()` 读取的图片。

字节预算按「原图宽 × 原图高 × 4」估算，不使用压缩后文件大小、画布 DPR 或精灵展示尺寸。[微信](https://developers.weixin.qq.com/minigame/dev/api/render/image/Image.html)、[抖音](https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/api/javascript-api/drawing/picture/tt-create-image)和[支付宝](https://opendocs.alipay.com/mini-game/091ukq)使用现有图片对象的尺寸，H5／App WebView 优先读 DOM 图片的原始尺寸；不会为估算调用额外的宿主 API。单张超预算或无法取到尺寸的图片仍正常交付，但不进有限字节缓存，也不挤走其他缓存项。

此规则参考 [PixiJS 的资源闲置回收](https://github.com/pixijs/pixijs/blob/v8.16.0/src/rendering/renderers/shared/GCSystem.ts)，但只限制加载器持有的已解码缓存，不限制进程内存或 GPU 纹理，也不销毁已交付给 2D 精灵或 3D 网格的图片。不包含网络缓存、下载文件或正在进行的解码；淘汰后再次加载可能重新解码或请求网络。

手动清理不取消进行中的加载，也不影响已交付的图片或宿主的网络缓存。要释放 GPU 纹理，仍由玩法清除 `mesh.texture` 或销毁对应网格。《榫卯营造》收到告警后换用纯色屋顶，保留进度，不再手动清图片缓存。

## 角色控制器：云脊步道

在 `apps/wevu-graphics-particles` 执行 `pnpm build:trail`，或在工作台选择「云脊步道」。点「＋1 秒」观察台阶、缓坡与陡坡；在跳跃场景停步起跳，再走进低顶下比较最高点。浮台会平移和旋转，拖动画面可环视；在阶梯起点点「侧视」可观察墙面避让。

```ts
import { createCharacterWorld3D } from '@wevu/pixijs'

const world = createCharacterWorld3D({ step: 1 / 120 })
world.addMesh({ positions: [-5, 0, -5, 5, 0, -5, -5, 0, 5, 5, 0, 5], indices: [0, 2, 1, 1, 2, 3] })
const actor = world.addCharacter({ position: [0, 0.9, 0], radius: 0.32, halfLength: 0.58, stepHeight: 0.32 })
const camera = world.createCamera(actor, { distance: 4.4, pitch: 0.34 })
actor.setInput({ z: 3 })
world.advance(1 / 60)
actor.jump()
world.advance(1 / 60)
console.log(actor.position, actor.grounded, camera.position, camera.target)
```

- `position` 是胶囊中心，总高为 `2 × (radius + halfLength)`。`setInput` 设定世界 XZ 速度（米/秒），持续到下次输入；`jump()` 或 `jump: true` 在下一个实际子步消费一次，仅在地面生效。`maxSlope` 用弧度，`stepHeight` 是主动抬脚上限，`groundSnap` 是下坡吸附距离。
- 支点跟随运动平台的平移和转动，设置 `inheritVelocity: false` 可关闭离台惯性。角色为运动学胶囊，不向刚体施加冲量，也不与软体或其他角色互推；在每个固定子步按刚体解算后的姿态检测，不是动态障碍的双向连续求解。
- 世界自动更新镜头。`orbit`、`zoom` 修改目标角度和距离；暂停时可调用 `camera.update(0)` 检查遮挡，传正秒数以平滑恢复镜头。`reset()` 恢复角色初态、清除输入和镜头角度；移除角色同时解绑镜头。仅需要静态地形滑动时可直接用 `createCharacterController3D`。

## 车辆与独立悬挂：山脊试车场

在 `apps/wevu-graphics-particles` 运行 `pnpm build:vehicle`，或在工作台进入「山脊试车场」。选择路面，点击「行驶」或「＋1 秒」；方向与踏板点按后保持。波浪路可观察左右悬挂行程差，跳台可看离地与着地。柏油和冰面可点击「测刹距」，从静止自动加速到 8 m/s 后制动，沿车道测量最远刹车距离，车速连续 0.1 秒低于 0.01 m/s 时结束。测试中可手动接管。

```ts
import { createVehicleWorld3D } from '@wevu/pixijs'

const world = createVehicleWorld3D({ step: 1 / 120 })
world.addMesh({
  positions: [-6, 0, -20, 6, 0, -20, 6, 0, 200, -6, 0, 200],
  indices: [0, 2, 1, 0, 3, 2],
  friction: 1,
})
const chassis = world.addHull({
  points: Array.from({ length: 8 }, (_, i) => [i & 1 ? 0.82 : -0.82, i & 2 ? 0.22 : -0.22, i & 4 ? 1.7 : -1.7] as const),
  mass: 1100,
  position: [0, 0.73, 0],
})
const car = world.addVehicle(chassis, {
  wheels: [
    { mount: [-0.89, 0, 1.17], steer: 1 },
    { mount: [0.89, 0, 1.17], steer: 1 },
    { mount: [-0.89, 0, -1.17], handbrake: true },
    { mount: [0.89, 0, -1.17], handbrake: true },
  ],
})
car.setInput({ throttle: 0.75, steering: 0.2 })
world.advance(1 / 60)
for (const wheel of car.wheels) {
  console.log(wheel.center, wheel.grounded, wheel.normalForce)
}
```

- **坐标与驱动**：米、秒、千克，车头朝局部 +Z，+X 为右侧，+Y 为上方。`mount` 是相对底盘质心的安装点。可自行配置轮数，`powered: false` 为从动轮；`steer` 为转向比例，负值可用于反向转向。`engineTorque` 和 `brakeTorque` 按每个车轮计算，`maxSpeed` 控制驱动衰减，不硬截断车速。
- **输入**：`setInput` 替换整组输入，未提供的值归零。`throttle`、`steering` 在 −1 到 1 之间，负油门倒车；`brake`、`handbrake` 在 0 到 1 之间，手刹只作用于已标记的轮。`setInput({})` 滑行并回正。使用世界的 `step` 或 `advance`，无需单独更新车辆。
- **接触与悬挂**：沿底盘 −Y 对凸体和三角网格取最近命中，忽略自身及关节禁碰对。独立弹簧与阻尼产生支撑力，纵横向摩擦合力上限为法向力 × `grip` × 地面 `friction`。运动平台速度计入相对速度，动态平台承受反向冲量。`compression` 是实际压缩米数；`point`、`normal` 和载荷来自最近一次子步受力时刻，`mount` 和 `center` 跟随步末底盘姿态。离地不产生驱动力，但轮胎可空转。
- **边界**：这是单射线轮式车辆，轮胎不是独立碰撞刚体；侧壁、极窄台阶和软体路面不适用，底盘的连续检测不会把车轮变为扫掠球。建议用 1/120 秒步长，按载重调节刚度、阻尼和行程。`removeVehicle` 只卸载控制器；重置会清零输入、轮速和悬挂状态，恢复尚未移除的破碎底盘，不复活已删除车辆。

## 连续碰撞与约束：临界速度

在 `apps/wevu-graphics-particles` 运行 `pnpm build:constraints`，或从工作台进入「临界速度」。点击「发射」观察同速弹体穿过薄墙与反弹的区别。切换开关会重置场景；折翼、双软体对撞和悬索过载也可按同一初态重复对照。

```ts
import { createAdvancedWorld3D } from '@wevu/pixijs'

const world = createAdvancedWorld3D({ step: 1 / 120, gravity: [0, 0, 0] })
const wall = world.addMesh({
  positions: [0, -4, -4, 0, 4, -4, 0, 0, 5],
  indices: [0, 1, 2],
  restitution: 0.8,
})
const dart = world.addHull({
  points: [[0.2, 0, 0], [-0.1, 0.1, 0.1], [-0.1, -0.1, 0.1], [-0.1, 0, -0.2]],
  position: [-2, 0, 0],
  velocity: [480, 0, 0],
  continuous: true,
  restitution: 0.8,
})
const cable = world.addJoint(wall, dart, {
  type: 'rope',
  length: 2,
  breakImpulse: 3,
  collideConnected: true,
})
world.step()
for (const hit of world.impacts) {
  console.log(hit.tick, hit.fraction, hit.point, hit.normal)
}
for (const e of world.jointBreaks) {
  console.log(e.joint === cable, e.impulse, e.angularImpulse)
}
world.reset()
```

- **扫掠**：`continuous: true` 可指定单个凸体、三角网格或整个世界。按最早接触时刻推进和反弹，再求剩余时间；`fraction` 是当前子步中的时间比例，法线从 `b` 指向 `a`。每段采用匀速平移和定轴旋转，不扫掠步间顶点编辑、约束位置修正或软体。按三角面检测有额外成本，建议优先标记高速物体。`maxImpacts` 默认 12（1–256），达到上限且仍有未解撞击时停止本步剩余刚体运动，`constraints.limited` 记一次。
- **软体**：不同组默认交互，可用 `softCollisions: false` 关闭。单组需在 `addSoftBody` 指定 `selfCollision: true`。共用四面体的邻点不互斥。顶点与顶点、顶点与外表面离散接触，按重心权重传递反作用和摩擦；不覆盖纯棱对棱交叉、深埋内部单元或高速穿越。`constraints.selfContacts`、`betweenContacts` 统计每个子步首轮接触，`softImpulse` 记录峰值。
- **关节**：`distance`、`rope`、`spring`、`hinge` 采用局部锚点，默认不碰撞相连两体。子步累计线冲量或角冲量达到 `breakImpulse` 或 `breakAngularImpulse` 时断裂，解除过滤。省略阈值即不按该项断裂。断裂的关节保留触发值，每次断裂只记一次。`impacts` 和 `jointBreaks` 在下次 `step`、`advance` 或重置时清空；跨帧留存需复制。`reset()` 恢复未删除的原始关节，不恢复碎片关节。

## 高级三维物理：星核实验室

运行 `apps/wevu-graphics-particles` 的 `pnpm build:physics-space`，或在工作台进入「星核 · 三维物理」。拖动画面绕场观察，切换正视或俯视对照 Z 轴位移；开启线框后，红点和黄线标出峰值冲量的接触点与分离法线。场景按 1/120 秒步长运行，支持暂停、单步与重置。

```ts
import { createExtendedWorld3D } from '@wevu/pixijs'

const world = createExtendedWorld3D({ gravity: [0, -9.81, 0], fragmentLifetime: 3 })
const core = world.addHull({
  points: [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]],
  position: [0, 3, 0],
  angularVelocity: [0, 1, 0.2],
  mass: 2,
  restitution: 0.45,
  breakImpulse: 3,
  separationSpeed: 2,
})
world.addMesh({
  positions: [-4, 0, -3, 4, 0, -3, 4, 0, 3, -4, 0, 3],
  indices: [0, 2, 1, 0, 3, 2],
  angularVelocity: [0, 0.5, 0],
  restitution: 0.4,
})
world.impulse(core, [0, 0, 1], [0.3, 3, 0])
world.advance(1 / 60)
for (const body of world.bodies()) {
  drawTriangles(body.vertices, body.indices)
}
```

- **凸包**：传入局部点云，构造均匀实体，按质心计算完整惯性张量。`position` 指世界质心，不给时保留点云质心。`rotation` 使用 XYZ 欧拉角（弧度），`axes` 是当前局部到世界的三个基向量。速度、角速度、施力点均使用世界坐标。`mass: 0` 的凸包固定。
- **动态网格**：`addMesh` 为双面三角薄壳，使用本地索引查询，不填平凹口。默认按给定速度绕本地原点运动，不受外力。指定正质量时需以质心为原点，并提供三个局部主轴惯量 `inertia`。`updateMesh` 只允许同拓扑顶点替换，重建局部索引；变形为步间编辑，不推导顶点速度或重算惯量。非刚体连续变形请使用软体。
- **软体**：`addSoftBody` 接收 `positions`、`tetrahedra`、顶点球 `radius` 和可选固定点。除顶点外也检测变形四面体内部接触，按重心权重分配位置修正和反向冲量，固定点不移动。软体之间不直接碰撞。接触是离散检测，高速运动须缩小步长；不保证连续扫掠或无限薄表面的防穿透。
- **破碎**：单步最大法向冲量达到阈值后拆分，也可调用 `world.shatter(core, point, speed)`。每个外表面三角形对应一个实心四面体；按体积分质量、继承局部速度场和自旋，径向分离会额外引入动能。碎片继续模拟，不递归破碎。超出预算时保留母体，碎片按模拟时间回收。`reset()` 原位恢复未移除的母体、网格和软体；`dispose()` 释放成员。
- **读数**：`stats` 在每次 `advance()` 或 `step()` 开始时清零，接触按子步首轮计，网格接触和单元接触是子集；`strongest` 为本次所有迭代中最强接触。示例累加这些读数，展示的不是设备帧率。

## 物理扩展：棱镜工坊

在 `apps/wevu-graphics-particles` 运行 `pnpm build:physics-ext`，导入微信工程或从工作台进入「棱镜工坊」。切换多边形、软体、布料、流体和破碎五个场景。点击画面局部施力或使用下方操作；暂停时一次施力推进 12 步。可单步、连续运行、观察线框和重置。

```ts
import { createExtendedWorld } from '@wevu/pixijs'

const world = createExtendedWorld({ step: 1 / 120, gravity: [0, 510, 0], fragmentLifetime: 4 })
const crystal = world.addPolygon({
  vertices: [[132, 60], [180, 22], [228, 60], [180, 98]],
  mass: 4,
  restitution: 0.4,
  breakImpulse: 95,
  separationSpeed: 150,
})
world.addPolygon({ vertices: [[0, 210], [360, 210], [360, 224], [0, 224]], mass: 0 })
const water = world.addFluid({ positions: [[60, 120, 0], [68, 120, 0]], radius: 4, smoothingRadius: 16 })
water.impulse([50, 0, 0])
world.advance(1 / 60)
for (const body of world.polygons()) {
  draw(body.vertices, world.isFragment(body))
}
// 也可以主动调用 world.shatter(crystal, [172, 65])，无需等待撞击。
```

- **坐标与接触**：凸多边形使用世界 XY 顶点，`mass: 0` 为静态。`addCloth`、`addSoftBody`、`addFluid` 共用世界时钟，保留三维位置、速度和局部冲量；按指定 `radius` 检测粒子球与沿 Z 无限延伸的多边形，双向传递 XY 冲量。不是完整三维网格面碰撞，各粒子组之间不直接碰撞。需要三维盒、球、关节或跨组粒子接触时使用 `@wevu/pixijs/studio/simulation` 的 `createCoupledWorld3D`。世界使用离散接触，高速运动应减小步长；可单独用 `sweepConvex2D` 做固定朝向平移扫掠。
- **破碎**：动态母体按单个接触法向冲量阈值触发，取该步最强撞击，每步结束后再替换。碎片按面积分配质量、继承自旋和各自质心速度；额外分离速度引入动能，不作为能量守恒模型。达到碎片上限时保留完整母体。`fractures` 记录最近一轮推进及随后主动破碎的事件；碎片按模拟时间回收，不递归分裂。
- **控制**：`advance(seconds)` 返回不足一步的余量比例；`step()` 丢弃余量并精确推进一步。`stats` 为本次调用计数；`reset()` 恢复初始位置和速度，包括碎片对应的母体。移除母体时连同碎片删除，不再被重置恢复。`clear()` 清空现有成员，`dispose()` 后不再允许新增或推进。

## 游戏开发与调试：星港弹珠

在 `apps/wevu-graphics-particles` 运行 `pnpm build:devtools`，用微信开发者工具导入 `dist/benchmark`，或在完整工作台点击「星港弹珠 · 调试台」。三次发射分别点亮三个环。点球台或场景树选择刚体，在「属性」中微调、输入数值或撤销；在「碰撞」中给弹珠设置断点，直射后会停在与太阳环接触的物理步。可继续、单步或在性能面板复制帧记录。

```ts
import { createContactMonitor, createDebugClock, createRigidWorld2D, createSceneInspector, inspectRigidBody } from '@wevu/pixijs'

const contacts = createContactMonitor({ onBreak: () => clock.pause() })
const world = createRigidWorld2D({ onContact: contacts.onContact })
const ball = world.add({ shape: 'circle', radius: 9, x: 180, y: 168 })
const ring = world.add({ shape: 'circle', radius: 21, mass: 0, x: 180, y: 62 })
contacts.register('ball', ball)
contacts.register('sun', ring)
contacts.breakOn('ball')
const inspector = createSceneInspector([
  inspectRigidBody(world, ball, { id: 'ball', label: '弹珠' }),
  inspectRigidBody(world, ring, { id: 'sun', label: '太阳环' }),
])
inspector.select('ball')
inspector.set('vy', -240)
let step = 0
const clock = createDebugClock({
  update(dt) {
    contacts.beginStep(++step)
    world.advance(dt)
  },
  draw: renderScene,
})
clock.play()
// 在宿主回调中调用 clock.frame(elapsedMs)，恢复时不计后台暂停时间。
```

- **检查与编辑**：按绘制顺序注册 `DebugNode`，`parent` 只影响层级，`pick` 使用世界坐标从顶层拾取。只公开指定字段，未提供 `write` 的字段只读。`replace()` 更换场景时按 ID 保留选择，但不把历史写回同名的新对象。`undo()` / `redo()` 仅恢复该次字段编辑，不倒退整个模拟。
- **物理调试**：`onContact` 读取已求解的接触对，不推测接触点或法线。断点只对新接触生效。移除刚体时同步 `remove(id)`，更换世界时清空监听记录。示例的青色线为碰撞边界、红色为接触对、黄色箭头为速度。
- **资源监控**：`createResourceMonitor().attach({ id, label, read, trim })` 接受缓存快照与可选回收函数，返回解绑函数。使用 `sample()` 读取分池、总量与已采样峰值；`collect(id)` 按回收前后的差额报告释放量。星尘案例显示点阵的实际逻辑字节，不代表进程内存或设备显存。
- **性能窗口**：默认保留最近 120 个运行帧，按回调间隔计算 FPS、P95、P99 和慢帧，按同步时钟记录更新与绘制耗时，不代表屏幕刷新率或 GPU 时间。手动单步不纳入采样。`exportTrace()` 结果可由 `@wevu/pixijs/studio` 的 `importRuntimeTrace()` 读取。仅开发入口引入调试模块，退出时注销帧驱动并清理调试会话。

## 游戏资源与热更新：灯塔邮航

在 `apps/wevu-graphics-particles` 运行 `pnpm build:resources` 后用微信开发者工具打开示例，也可从工作台进入「灯塔邮航」。选择发光的信标投递，预载后点击「应用更新」可在保留积分的同时替换色板与航线。前三版使用随包数据；「验证坏包」读取一份摘要不匹配的航线，当前画面不应改变。

```ts
import { createResourceManager, createResourceSource } from '@wevu/pixijs'

const manager = createResourceManager({
  namespace: 'mail',
  maxBytes: 2 * 1024 * 1024,
  storage: {
    get: key => wx.getStorageSync(key),
    set: (key, value) => wx.setStorageSync(key, value),
    remove: key => wx.removeStorageSync(key),
  },
  decode(view) {
    // 在发布前验证业务结构，非法数据抛错；不要在解码中改动画面。
    return { sky: parseSky(view.json('sky')), ship: view.bytes('ship') }
  },
})
const source = createResourceSource({ origin, channel: 'beacon', request: wx.request.bind(wx) })
if (manager.restore()) {
  draw(manager.current)
}
await manager.preload(source, ['sky']) // 预载不切换，按内容摘要复用
const result = await manager.update(source)
draw(manager.current)
```

- **清单与预载**：`readResourceManifest` 校验 `format: 'wevu-pack-v1'`、正整数 `version` 与 `entries: [{id, kind, bytes, sha256}]`。标识和频道是最多 48 位的小写字母、数字、短横线或下划线，以字母开头。每版 1–512 个资源，单项 1 B–16 MiB。可选 `expected` 固定已预览清单。预载省略 ID 列表即加载整包；`onProgress(loaded, total)` 与结果按不同内容计数，`bytes` 为本次新装入的原始字节，不含清单和网络协议。相同内容跨名称、跨版本仅获取一次。
- **切换与恢复**：更新失败保留运行版本。`restore()` 离线读取当前版，损坏时尝试上一个完整版本；无本地版返回 `false`。旧版本不自动覆盖新版，手动 `rollback()` 可交换运行版与备份。`trim()` 清除未引用文件（含预载）；`trim({ releasePrevious: true })` 还会放弃回滚。预算按原始字节计，包括当前、备份与暂存资源；实际宿主配额还需留出编码、索引和其他存储的空间。按命名空间单写，操作期间再次写入会拒绝；换实例后先恢复，不要共享并发写入器。离开场景调用 `dispose()`，已发出的请求可能继续，但不会发布结果。
- **远程服务**：`pnpm resources:serve` 在回环端口 8788 提供第 4 版。仅在开发者工具隔离项目调试时关闭域名校验并输入 `http://127.0.0.1:8788`；真机须部署可信 HTTPS 服务并配置 request 合法域名。`node scripts/supply.mjs <目录> <版本>` 可从单层目录生成只读 `beacon` 快照；支持 JSON、PNG、JPG、WebP、GLB、MP3、WAV、OGG 和 BIN。网页与 Node 省略 `request` 使用 fetch。资源源需提供 `/packs/<频道>.json` 及 `/blobs/<SHA-256>.bin`。SHA-256 校验内容是否与清单一致，不证明清单发行方身份；只连接可信来源，不执行远程脚本、WASM 或其他代码。资源系统不改小程序代码版本，也不替代 `loadBundle` 的场景解码管理。

## 多槽存档与云同步：旅途存档

在 `apps/wevu-graphics-particles` 运行 `pnpm build:progression`，用微信开发者工具打开「焰潮远征 → 存档」。自动续玩上次选中的槽，首次从旧版迁入 01 并保留旧档。领取、交易、学习或强化成功后自动保存；不记录未结算战斗。三个槽位各自保存角色和自动战斗偏好。可在「管理存档」中复制、导入或清空。写入失败先不要退出，释放空间并重试保存。

```ts
import { connectSaveCloud, createSaveSlots } from '@wevu/pixijs'

// storage 提供同步 get/set/remove；在共享设备上按本机用户划分 namespace。
const slots = createSaveSlots({ storage, namespace: 'player1', slots: ['main', 'backup'], version: 2, migrate: (from, text) => upgradeGame(from, text), validate: text => validateGame(text), // 非法数据抛异常，不修改游戏现场
})
slots.save('main', serializeGame())
const cloud = await connectSaveCloud({ endpoint, token, request: wx.request.bind(wx) })
const result = await slots.sync('main', cloud)
if (result.status === 'conflict') {
  // 比较 result.local 与 result.remote 后由用户选择；若返回新的冲突，必须再次确认。
  const resolution = await result.resolve({ copyTo: 'backup' })
  showResult(resolution)
}
```

- 本地交替保留两个副本，校验并读回后才认为保存成功。损坏时优先读可用副本，无法读取时报错；未来版本不能被旧程序覆盖。`read()` 会将旧版迁移并标记待同步。`remove()` 写入删除标记，不是安全擦除。单份 `data` 限 120000 个 UTF-16 码元，还受宿主缓存配额限制。
- 服务端按账号与槽名比较修订号，不比较设备时间。离线时先本地保存。在同一会话连接后，新结算触发同步，连接异常可在网络恢复后重试或手动同步。切换槽位后需点「同步当前档」。无云端配置时仍可离线玩。发生分叉可以保留本机、采用云端，或在全新空槽另存本地再采用云端；不会叠加金币。清空后须同步才影响其他设备。
- 在示例项目下使用 Node 26，设置 `WEVU_SAVE_FILE` 为独立的 SQLite 文件路径，`WEVU_SAVE_ACCOUNTS` 为从稳定账号 ID 到唯一高熵令牌的 JSON 对象（令牌 24–128 位英数字、下划线或短横线），再运行 `pnpm save:serve`。只监听回环地址，端口默认 8787。微信开发者工具本地联调时，仅在隔离调试项目中关闭合法域名校验，使用 `http://127.0.0.1:8787`；真机须配置 HTTPS 反向代理和微信 request 合法域名。不要把令牌编进小程序或链接，也不要连接不可信服务。登录凭据仅在会话中使用，账号绑定的本机槽不能直接同步到其他服务或账号。使用 `pnpm test:save` 验证双客户端交错读写。
- `connectSaveCloud` 在网页/Node 默认使用 fetch；在微信注入 `wx.request`。服务需保持账号映射稳定，GET `/saves/session` 返回账号，GET `/saves/:slot` 返回 `{ revision, value }`，PUT 传 `{ expected, value }`，成功返回下一版，冲突返回 HTTP 409 与当前版。全部请求使用 Bearer 凭据，`session` 不能作为槽名。示例服务是存档同步而非反作弊服务，不能作为交易或支付的权威数据源。

## 角色成长与经济：焰潮远征

在 `apps/wevu-graphics-particles` 运行 `pnpm build:progression`，用微信开发者工具导入 `dist/benchmark`，或从完整工作台打开「成长与存档」。浅滩远征获胜后领取战利品，学习磨锋与破浪，合成星钢锭后强化潮刃。回到远征，下一局按本次配置结算。也可以切换手动施法，或用快进和单步观察战斗。

```ts
import { createProgression, progressionGear, progressionStats } from '@wevu/pixijs'

// 使用 benchmark/forge/guild.json。胜利结算标识应来自可信的战斗记录，重试时保持不变。
const role = createProgression(guild)
const result = role.award('shoal', 'fight-001')
if (result.ok) {
  role.learn('edge')
  role.craft('smelt')
  role.enhance('saber')
}
const stats = progressionStats(role, baseHero.stats)
const weapon = progressionGear(role, baseWeapon)
const save = role.save()
role.restore(save)
```

- **等级与天赋**：经验按累计门槛跨级结算，满级后不重复发点。天赋需同时达到等级、前置阶数和点数门槛。`refund()` 清空所有已学天赋，等额返还已用点数。强化独立计入装备实例，不随天赋重置。按角色提供独立装备标识；每次从未加成的基础模板计算下一局属性。
- **商店与锻坊**：`buy`、`sell`、`craft` 支持 1–999 的整数批量。有限商店卖出会补货。合成须先备齐整批材料，不得提前使用产物抵扣。`enhance` 按下一阶扣款扣料。失败时 `ok` 为 `false`，`reason` 给出原因，钱、物品和库存不变。
- **掉落与存档**：每个 `award` 结算标识在当前进度中只能成功一次。保底与加权掉落先合并，满包拒收时可出售或合成后重试，不重抽、不发部分奖励。「存档」自动保存和导入已结算进度，不保存进行中的战斗。存档仅接受相同配置，按最多 4096 条成功操作重建，不直接载入余额。旧档会回到保存时的进度；这是离线游戏机制，不防本地篡改或回滚，不能替代付费交易或联网奖励的服务端校验。

## 战斗与技能：焰潮试炼
在 `apps/wevu-graphics-particles` 执行 `pnpm build:combat`，用微信开发者工具打开 `dist/benchmark`；也可从完整工作台进入「技能试炼」。用「潮斩 → 逐浪 → 断潮」打出三连击。看到熔岩重锤蓄力时，用震退打断，或用潮盾吸收伤害。切换练习后对方不主动攻击，仍会结算状态、冷却和伤害。单步推进 50 ms，适合比较换装与调整前后的每段伤害。

```ts
import { createBattle, createCombatEditor } from '@wevu/pixijs'

// 传入导出的 combat.json，示例见 benchmark/duel/ember.json。
const editor = createCombatEditor(json)
editor.retime('cut', 3)
const battle = createBattle(editor.project)
if (battle.cast('hero', 'cut', 'boss')) {
  battle.advance(150)
  if (battle.comboRemaining('hero', 'wave') > 0) {
    battle.cast('hero', 'wave', 'boss')
  }
}
```

- `check` 返回拒绝原因，可施放时返回 `undefined`。`cast` 成功后立即扣能并进入冷却；前摇为 0 时立即命中。打断不退款。技能的 `hits` 按相对施放的步号递增，效果按声明顺序执行。目标可选自己、单个友方、单个敌方或全部敌方。联动技能在前招最后一段命中后开启，起点包含、终点不含，可以取消该前招后摇；换装、打断与施放其他技能清除连招。
- 伤害为 `(攻击 × 倍率 / 100 + 固定值) × 100 / (100 + 防御)`，暴击再乘暴击伤害百分比，最后向下取整，正伤害最少为 1。复用同一种子和输入顺序可重放。状态按 ID 叠层并刷新持续时间，不推迟既有周期；满层刷新不补盾。先处理所有角色的周期效果、每 20 步回能与状态过期，再按角色数组顺序处理施法。可通过 `events` 查看最近 64 条事件；`winner` 为胜方队伍，平局为空字符串，未结束为 `undefined`。
- 技能工坊可选择单段中的具体效果，调整数值、时序和命中段；同一状态的修改会影响所有引用它的技能。草稿与当前战斗隔离。点击试玩或重开时应用草稿，不保存战斗进度。示例要求 `hero`、`boss` 分属不同队伍，并保留守卫的 `slam`、`claw` 和双方能量可持续的基础攻击（有回能时费用不超过基础能量上限，否则须为零）。通用 SDK 不要求这些示例标识。

## 任务与剧情：雾海来信
在 `apps/wevu-graphics-particles` 运行 `pnpm build:story`，用微信开发者工具导入 `dist/benchmark`，或从完整工作台打开「任务剧情」。接下点灯任务，点海岸两枚金色光点，领取透镜后选择收信人，点塔顶投递。分别给归港的船或云鲸发信可看到两个结局。

```ts
import { createStoryPlayer } from '@wevu/pixijs'

// 传入导出的 story.json 内容；ID 取自 benchmark/tale/letter.json。
const player = createStoryPlayer(json)
player.choose('dock', 'accept')
player.report('wick', 1, 'wick0')
const slot = player.save()
player.restore(slot)
player.report('wick', 1, 'wick1')
if (player.available('ignite')) {
  player.choose('shore', 'ignite')
}
```

- **任务**：所有前置任务领奖后才可接取。`report(event, count, receipt)` 推进所有活跃且匹配的目标，实际推进后消耗可选的唯一事件 ID。接取与交付由对话选项驱动；同一任务每局只能领取一次奖励。任务也可单独使用 `createQuestLog`。条件为标记值、任务状态或物品下限，须全部成立。剧情资源只描述数据，不执行脚本。
- **演出**：`advance(ms)` 可跨越连续镜头，在下一次对话或结局停止。`sample(out)` 采样角色、镜头和字幕；`seek(ms)` 定位镜头内部，`skip()` 只跳过当前段。发奖和标记写入属于选项确认，不依赖渲染帧。示例离开页面或切换面板时暂停，读档后点继续。
- **剧情图**：浏览节点和出边、改对白与选项、插入对话、切换条件和去向，调整目标数量、发奖数量、字幕和演出长度。草稿与游戏独立，点「试玩」重新开局。项目面板读写剧本，来信面板读写进度。允许对话回环，禁止纯演出环及不存在的引用；编辑器提示从起点不可达或没有通往结局的节点。该检查只考虑连线，不推断所有条件组合是否可通关。每剧本最多 96 个节点、48 个任务、每对话 8 个选项；示例场景只提供两个 `wick` 触点和一个 `post` 触点，导入时检查每种目标所需的触点总数；支持 `letter`、`boat`、`whale` 角色。
- **本地存档**：保存规范剧本、离散操作记录（最多 2048 次）及当前镜头毫秒数。仅同一剧本允许恢复，校验失败保持当前进度。日志重演不直接信任传入的背包和领奖状态，不能替代服务端鉴权；不可用作真实货币结算依据。

## 守卫 AI：感知、行为树与编队

在 `apps/wevu-graphics-particles` 执行 `pnpm build:ai` 后将 `dist/benchmark` 导入微信开发者工具，或从完整工作台进入「守卫 AI」。点击地砖从左下前往右上出口，避开三名守卫。选中 G1–G3 可查看当前状态、动作、仇恨与中断次数。放信标诱导、切换隐身、下达编队指令或模拟低电量，使用「单步」每次推进 50 ms。行动面板上的事件按钮也会推进一步。

- 「感知」可调视距、完整视角、记忆、衰减和换敌分差。`createPerception` 的朝向用弧度，+X 为零，正向转向 +Y。可见敌人优先，威胁取距离分加衰减后的仇恨；当前目标加换敌分差。遮挡用 `NavMesh.lineClear`，看不见时只保留最后一次目击的位置。`provoke` 不会绕过视线。传 `active: false` 可立即移除已退场角色；暂时隐身则从本次候选中省略。
- 「行为树」按状态查看节点，点击节点后切换动作、判断、等待时间或组合方式；可调整同级分支顺序。「转移」按从上到下的优先级设定来源、目标、条件与最短驻留时间。最短驻留时间只限制切换到其他状态。每步至多切换一次；第一条匹配规则指向当前状态时保持原进度，阻止后面的规则抢占。状态切换先取消旧动作，再退出旧状态、进入新状态。每个角色持有独立的 `createBrain`。同一状态内复用 `world` 的反应式选择、带记忆顺序、守卫和中断语义。
- 「项目」保存或复制 `brain.json`，仅含规则和感知配置，不包含执行代码、角色位置和局内记忆。修改后重启三个控制器，支持 32 步撤销。单份配置最多 16 个状态、64 条转移、128 个节点和 16 层嵌套。节点标识全局唯一。游戏只执行显式注册的动作与条件。

```ts
import { createBrain, createBrainEditor, createPerception } from '@wevu/pixijs'

// bindings 由游戏提供，行为素材及注册示例见 benchmark/signal/watch.json 和 scenario.ts。
const editor = createBrainEditor(json, p => createBrain(p, bindings).dispose())
const agent = createBrain(editor.project, bindings)
const vision = createPerception(editor.project.perception)
context.contact = vision.observe(guard, heading, enemies, 0.05, mesh.lineClear)
agent.tick(context, 0.05)
// 场景离开时调用 agent.dispose()，触发运行中动作的 abort。
```

`createSquad(mesh, specs)` 使用同一张导航网格。可单独 `move(id, goal)`，或 `rally(center, heading, spacing, 'line' | 'wedge' | 'column')`；任一槽位不可达时保持原命令不变。每轮收集所有意图后只调用一次 `step(seconds)`，单次不超过 1 秒。队员共享动态避让，狭窄通道仍可能堵塞。需要停止时传 `move(id, undefined)`。

## 星港对战：房间、输入预测与断线恢复

在 `apps/wevu-graphics-particles` 运行 `pnpm build:arena` 并用微信开发者工具导入 `dist/benchmark`。也可以从工作台打开「星港联机」。初始的「本机练习」在进程内运行两个客户端和一个权威房间，可调模拟往返延迟，不代表网络实测。拖动飞船、点击脉冲锁定最近的在线对手，先得 7 分后休整 3 秒再开局。

1. 构建 `@wevu/pixijs` 后，另开终端在示例目录运行 `pnpm arena:serve`（Node 22.23 或更新）。在隔离的本地开发工程中使用开发者工具的「不校验合法域名」选项测试回环服务（不要用于发布配置）。点「多人联机 → 创建房间」，另一客户端填同一服务地址和六位房间号加入。每房 4 席。`pnpm test:arena` 使用临时回环端口测试真实 WebSocket。
2. 示例仅监听 `ws://127.0.0.1:18728/arena`。回环地址始终指当前设备；真机跨设备联机须自行部署 WSS 反向代理、转发 `/arena` 的 WebSocket Upgrade，并在微信后台设置合法 Socket 域名。示例不含用户鉴权、跨进程存档或公网防护；生产入口需额外做身份授权和连接限流。不要把重连凭证写入 URL、日志或页面数据。
3. 「断线演练」断开传输，再按退避策略自动续连，默认保留 300 个服务端 tick（正常时约 15 秒）。「离开」主动释放席位；切换在线房间前须先离开。首次握手失败不会自动重建房间；服务端重启、房间销毁、页面卸载或超时均需重新加入。

`@wevu/pixijs/net` 不依赖 WebSocket 实现。游戏定义 `NetRules<Input, State>`，由 `spawn` 和 `advance` 生成不可变状态，`parseInput` 和 `parseState` 限定入站值；参见示例的 `benchmark/arena/match.ts` 和 `scripts/arenaServer.mjs`。服务端为每个连接创建独立 `NetChannel`，调用 `rooms.open`、`rooms.receive` 和 `rooms.disconnect`，每 50 ms 调用一次 `rooms.tick()`。`roomCode` 生成六位非零开头数字，`token` 使用密码学安全随机源生成至少 24 个 URL 安全字符。每席每步最多处理一条连续序号的输入，未确认队列上限 12 条。服务端按 `turn.seen` 查询最多 5 步前的位置（不早于本次加入或重连），仍须检查当前席位和保护状态。

```ts
import { createNetClient, wechatConnector } from '@wevu/pixijs'

// rules 是游戏规则；url 为已经配置的服务地址。
const client = createNetClient(rules, wechatConnector(fail => wx.connectSocket({ url, fail })))
client.create() // 或 client.join('123456')
// 在帧循环中持续调用，包括连接和退避阶段。
client.step(nowMs)
if (client.status === 'online') {
  // 每个固定步最多调用一次；返回 false 时尚未入队。
  client.input(command)
}
const frame = client.view()
// 离场时调用 client.dispose()。
```

本机显示已确认状态加未确认输入重演；远端延后两个 tick 插值，缺帧时不向未来外推。只有服务器能计分。重连后丢弃旧预测，从服务端最后确认序号继续。自定义连接器须在返回通道后再投递事件，收发有序文本帧，不能把房间号当作身份凭证。

## 世界工坊：造岛、植被、水面和天气

在 `apps/wevu-graphics-particles` 运行 `pnpm build:landscape`，将 `dist/benchmark` 导入微信开发者工具；也可从完整工作台进入「世界工坊」。拖动画面，松手完成一次笔触；用「转动」切换视角。水位淹没的植物仍保留在场景中，退水后会恢复。播放可查看风、波浪、雨雪；天候里的「循环」将一天压缩为 90 秒，「定格」保存此刻的时间。项目可在本机保存，也可将复制的 JSON 存为 `island.json`。

```ts
import { createIslandEditor, createIslandRenderer, readIslandProject } from '@wevu/pixijs'

const editor = createIslandEditor()
editor.sculpt([{ x: 1, z: 0 }], { mode: 'raise', strength: 0.4, radius: 1.5 })
editor.plant([{ x: 1, z: 2 }], { kind: 'pine', radius: 1, density: 5 })
editor.water({ level: 0.15, amplitude: 0.05 })
editor.climate({ hour: 17, daySeconds: 90, weather: 'rain' })
const island = readIslandProject(editor.exportScene())

// gl 使用带深度缓冲的 WebGL 上下文；准备好视口后每帧传入从开场起的秒数。
const stage = createIslandRenderer(gl)
const view = { aspect: gl.drawingBufferWidth / gl.drawingBufferHeight }
stage.render(island, 0, view)
// 离场后释放，恢复上下文时重建并重用 island。
stage.dispose()
```

- 水平面为 XZ，Y 向上，原点在网格中心。高度图每边 3–65 个采样点，格宽 0.25–2，高度和水位均为 −8 至 8。`terrainHeight` 返回三角面插值，越界返回 `undefined`。与 `createHeightfield3D` 配合时将 X、Z 平移 `-(size - 1) * cellSize / 2`。`pickIslandTerrain` 使用视口左上角坐标，穿过树冠与水面选择地表。
- 每个笔触最多 512 个点，支持撤销最近 32 次更改。最多 384 株植被，根部随地形更新。`render` 返回未淹没株数。`sampleIslandSky` 接收绝对秒数，`islandWave` 返回相对静水位的位移。存档保存起始时刻与周期，不包含观察视角或已播放时长。WebGL 渲染使用当前视口、清空深度，需要独立深度缓冲；可在其后绘制角色和 UI。

## 游戏特效工坊：粒子、时间轴与材质图

在 `apps/wevu-graphics-particles` 运行 `pnpm build:vfx`，用微信开发者工具打开 `dist/benchmark`，或从完整工作台打开「特效工坊」。本入口 `@wevu/pixijs/vfx` 负责制作和播放粒子特效；已有的 `@wevu/pixijs/effects` 用于画面后处理。

- **粒子**：拖动舞台放置发射器，松手提交一次编辑。按「换层」选择发射器。修改速度、角度、散角、重力、大小、透明度或每秒数量会写入当前帧；寿命、首帧爆发、形状和混合方式属于整层。已出生的粒子保留出生时的参数。
- **时间轴**：拖动时间尺定位，青色条是起止帧均计入的发射区间，白点为关键帧。第 0 帧必须存在。可移动、插入、删除关键帧，选择线性、平滑或保持；结束发射后已产生的粒子继续运动到各自寿命终点。循环从初始状态重新采样，不把上一轮粒子带入下一轮。
- **材质**：拖动节点排版，点选颜色或数值节点修改常量。选中来源后点「开始连线」，再点运算节点选择端口，或点最右侧输出框。混色的 a、b 是颜色，t 是标量；加、乘、反相和弧度正弦接标量。寿命与稳定随机量在 0–1 内，时间使用项目秒数。颜色、透明度、尺寸三个输出直接影响粒子。节点图不执行用户脚本，拒绝环路、悬空引用及类型不匹配。
- **项目**：支持复制、排序、隐藏、删除图层，最多撤销 40 步。点「预览」从当前帧用独立播放器打开，或导出为 `effect.json` 交给游戏。示例文件为 `benchmark/vfx/nebula.json`。

```ts
import { createVfxPlayer, createVfxRenderer } from '@wevu/pixijs'
import effect from './effect.json'

const player = createVfxPlayer(effect)
const renderer = createVfxRenderer(gl)
player.play()
// 游戏帧循环中传入秒数；先由游戏设置视口并绘制背景，再叠加特效。
renderer.render(player.advance(deltaSeconds))
// 拖动预览可以 player.pause() 后直接 renderer.render(player.seek(54))。
// 离开场景时 renderer.dispose()；上下文丢失后使用新上下文重建渲染器。
```

`wevu-vfx` v1 使用左上角原点、向下为正 Y，角度单位为度，速度和重力按秒计算。可用 `readVfxProject` 校验并冻结数据。项目最多 8 层、每层 32 个节点和 4096 个同时存活的粒子，所有层容量之和最多 8192。播放支持整数或分数帧定位。同一项目同一帧不依赖播放步长。`VfxFrame.data` 只在下一次采样前有效，按 x、y、直径、旋转弧度、R、G、B、透明度连续排列。WebGL 1 渲染器不清屏，每个非空层一次绘制，使用当前帧缓冲和视口；交还给其他绘制代码前由调用方重新绑定自己的状态。

## 游戏混音器与空间音效

`@wevu/pixijs/audio` 是独立按需入口，不改变小游戏 `context.playSound()` 的生命周期或体积。使用单声道或立体声 `Float32Array`，也可用 `decodeWav(bytes)` 读取未压缩 WAV（PCM 8/16/24/32 位或 float32，8000–192000 Hz）。不负责下载或解码压缩音频。播放期间请保持源数组可读且不修改；同一份 PCM 可以多次复用。

```ts
import { createAudioMixer, createWebAudioOutput, decodeWav } from '@wevu/pixijs'

const mixer = createAudioMixer({ sampleRate: 24000, maxVoices: 12, interruptionHost: wx })
const weather = mixer.createBus('weather')
const impacts = mixer.createBus('impacts')
const hit = decodeWav(hitBytes)
const sea = decodeWav(seaBytes)
const rain = decodeWav(rainBytes)
// 请在用户手势中创建、启动。H5 可以传入浏览器的 AudioContext。
const context = wx.createWebAudioContext()
const output = createWebAudioOutput(mixer, context)
let loop = mixer.play(sea, { bus: weather, loop: true, priority: 3, fadeIn: 0.3 })
await output.start()
const pulse = mixer.play(hit, { bus: impacts, position: { x: -2, y: 0 }, near: 1, far: 8 })
pulse?.setPosition({ x: 2, y: 1 })
weather.fadeTo(0.6, 0.25)
if (loop) {
  loop = mixer.crossfade(loop, rain, 1) ?? loop
}
// 切后台先 output.stop()，再 mixer.pause()。返回时由手势恢复 mixer.resume()、output.start()。
// 离开页面时 output.dispose()、mixer.dispose()，最后关闭由本页面创建的 context。
```

- `master` 和各子总线逐级相乘，支持音量、静音、线性过渡及按组停止。静音仍推进时间；暂停与系统中断独立冻结混音时钟。`interruptionHost` 需提供完整注册/解绑接口。`render(left, right)` 直接覆写两个等长且互不重叠的浮点声道，不要把源数据作为输出。`encodeWav({ sampleRate, channels: [left, right] })` 导出立体声 PCM16。
- `setListener(position, yaw)` 的角度为弧度，默认世界 +X 为听者右侧。距离按 XYZ 计算，内圈等响，外圈静音，中间线性衰减。单声道使用等功率声像，双声道使用左右平衡；这是距离和左右定位，不模拟 HRTF 或环境反射。`setPosition()` 清除空间定位，回到 `setPan(-1…1)`。
- 播放达到上限时，从不高于本次优先级的声部中选择最低优先级、最早启动的声部。无可用声部返回 `undefined`；交叉淡变期间不抢占传入的旧声部。`state` 可区分自然结束、主动停止与抢占，旧句柄不能控制复用后的声音。混合完成再限幅，`clippedFrames` 用于检查失真风险。
- 输出适配器按宿主时钟排队三块立体声缓冲，每块至少 10 毫秒，默认约 20 毫秒。`stop()` 会丢弃已提交但尚未播放的块，不回退混音器游标。`submittedFrames` 是提交量，不是设备发声证明。无 Web Audio 的宿主仍可离线混音。`apps/wevu-graphics-particles` 的 `pnpm build:audio` 构建潮汐混音台；`node scripts/checkAudio.mjs demo.wav` 检查实际样本并保存一段原创环境音效（不覆盖已有文件）。

## 跨端短音效
在玩家操作时调用 `context.playSound('assets/hit.wav')`。可用 `volume`、`loop` 调整单次播放，或调用返回的停止函数。多个音效可以重叠；顺序播放同一音效时可复用已结束的播放器。切后台或停止游戏时释放当前音效，返回前台不重播。返回停止函数表示已发起请求，不表示已出声；播放失败通过 `onError` 报告原始错误，未提供时记录警告。宿主销毁音效时的异常单独记录，不会覆盖播放错误。

换关、离开场景或重开时，用 `context.stopSounds()` 一次停止并释放本局通过 `playSound()` 分配的音效，包括循环音效。它不停止游戏、不更改音量，也不影响其他游戏或项目自管的音乐；之后仍可播放新音效。《靶场对抗》重开时用它停止上一局残留的命中音。

类似 [PixiJS Sound 的 `HTMLAudioInstance`](https://github.com/pixijs/sound/blob/main/src/htmlaudio/HTMLAudioInstance.ts)，每次并发播放使用独立播放器。这个短音效接口不接管独立混音器或 Web Audio 解锁流程。

微信、百度和京东使用原生 `createInnerAudioContext()`（[微信](https://developers.weixin.qq.com/minigame/dev/api/media/audio/wx.createInnerAudioContext.html)、[百度](https://smartprogram.baidu.com/docs/game/api/media/audio/)、[京东](https://mp-docs.jd.com/doc/minigame/gamdedev/gameapi/3005)），不会修改系统静音或混音策略。京东 App 的 iOS 端不支持 WAV，跨设备短音效可用 MP3。H5 使用浏览器 [`HTMLMediaElement.play()`](https://developer.mozilla.org/en-US/docs/Web/API/HTMLMediaElement/play)，路径相对于页面的 `baseURI`；优先在 `click`、`keydown` 或触点抬起事件内同步调用，别等素材回调后再播放。浏览器或 App WebView 可能限制自动播放、音量或音源；原生 App 的离线音频、来电中断尚未验收。
不返回 Promise 的旧 WebView 也可以通过 `playSound()` 播放。此时 `onError` 只能收到浏览器实际发出的媒体错误；没有返回值本身不算播放失败。

小红书试验入口使用 [`xhs.createInnerAudioContext()`](https://miniapp.xiaohongshu.com/doc/DC806216)，支持 [`InnerAudioContext`](https://miniapp.xiaohongshu.com/doc/DC092632) 的音量和循环，只销毁本局创建的实例；不接管系统音频中断。官方示例使用 MP3，Chromium 模拟的播放结果不代表小红书客户端已验证相同的格式和并发行为。

抖音小游戏使用独立的 [`tt.createInnerAudioContext()`](https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/api/javascript-api/media/audio/tt-create-inner-audio-context)。[`InnerAudioContext.volume`](https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/api/javascript-api/media/audio/InnerAudioContext/inner-audio-context) 官方标为只读：省略 `volume` 按宿主默认音量播放，可循环、停止；显式传 `volume`（包括 `0` 或 `1`）会通过 `onError` 报错并返回 `undefined`，不会播放或修改系统音量。支付宝小游戏的[工厂文档](https://opendocs.alipay.com/mini-game/08uug1?pathHash=a6eb7ef5)引用全局前景音频管理器，未确认独立实例能否重叠播放，暂不接入统一音效。

微信宿主具有完整的 [`wx.onAudioInterruptionBegin`](https://developers.weixin.qq.com/minigame/dev/api/base/app/app-event/wx.onAudioInterruptionBegin.html)、[`wx.onAudioInterruptionEnd`](https://developers.weixin.qq.com/minigame/dev/api/base/app/app-event/wx.onAudioInterruptionEnd.html) 和对应解绑接口时，库释放已分配的音效实例，且中断期间的请求直接返回 `undefined`。回到前台不解除仍在进行的中断；收到结束事件后，只有新请求才会播放，循环音效也不会自动重播。自管音频的项目可用 `startMiniGame(createGame, { manageAudioInterruption: false })` 关闭自动监听。

共用同一 `host` 的运行实例会共享已观察到的中断状态，但各自释放自己的音效；停止其中一个不会解除其他实例的监听。若某次中断发生在库开始监听之前，是否能收到事件取决于宿主。

长音乐、混音和其他原生控制由项目自行管理。自定义宿主可实现 `host.createInnerAudioContext`；若音量只读，同时设置 `host.supportsSoundVolume: false`。[靶场对抗](../../apps/wevu-graphics-games/src/games/training.ts)用随包 WAV 播放命中反馈。

## 跨端触感反馈

玩家操作成功时调用 `void context.vibrate()`，默认短轻振；需要知道宿主是否接受请求时可 `await context.vibrate('light')`。`true` 不表示设备一定振动。切后台或停止游戏后，新请求返回 `false`；已发出的请求仍由宿主报告结果。宿主不支持或请求遭拒也返回 `false`，不影响玩法。

| 宿主 | 可请求的反馈 |
| --- | --- |
| 微信 | `light`、`medium`、`heavy` 对应原生 [`wx.vibrateShort`](https://developers.weixin.qq.com/minigame/dev/api/device/vibrate/wx.vibrateShort.html) 强度（强度参数需基础库 2.13.0+）；`long` 调用 [`wx.vibrateLong`](https://developers.weixin.qq.com/minigame/dev/api/device/vibrate/wx.vibrateLong.html)。 |
| 支付宝 | 默认短振和长振使用原生接口。[`my.vibrateShort`](https://opendocs.alipay.com/mini-game/08v96s?pathHash=38e92cdc) 确认接收 `type` 后才发送中振或重振（支付宝客户端 10.5.10+）；设备不支持强度时，支付宝可能按默认强度振动。 |
| 抖音、百度 | [抖音](https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/api/device/shake/tt-vibrate-short)和[百度](https://smartprogram.baidu.com/docs/game/api/device/vibrate/)只有固定短振／长振：支持 `light` 和 `long`，不支持 `medium` 与 `heavy`。抖音 PC 不调用振动接口；部分手机上的抖音 SDK 可能自行把短振换成长振。 |
| 京东 | [固定短振和长振](https://mp-docs.jd.com/doc/minigame/gamdedev/gameapi/3230)对应 `light` 和 `long`（京东 App 13.2.0+）；不将 `medium`、`heavy` 降级成短振。 |
| 小红书 | `light`、`medium`、`heavy` 调用 [`xhs.vibrateShort`](https://miniapp.xiaohongshu.com/doc/DC007898)（15 ms，文档注明 iPhone 7／7 Plus 及更新机型、Android 机型）；`long` 调用 [`xhs.vibrateLong`](https://miniapp.xiaohongshu.com/doc/DC537276)（400 ms）。 |
| H5 / App WebView | 宿主提供 [`navigator.vibrate`](https://w3c.github.io/vibration/#vibration-interface) 时，`light` 请求 15 ms，`long` 请求 400 ms；不模拟中振或重振。浏览器要求先有用户操作，Safari 等宿主不提供此接口；不加 App 原生桥。 |

库不会自动触发、重试、替换失败的振动或恢复前台后补振；停止游戏也不会主动取消设备上其他振动。自定义宿主可提供 `host.vibrateShort` 和／或 `host.vibrateLong`，使用回调或 Promise，以首次完成为准。《榫卯营造》仅在构件装到正确位置时给出反馈。

## 复制纯文本

在“复制挑战码”等按钮的点击或触点抬起事件里直接调用 `await context.copyText(code)`；不要先等待网络请求，以免浏览器丢失本次用户手势。返回 `true` 才显示“已复制”；返回 `false` 时显示可手动选取的原文。文字不会被裁剪或改写，库不会读取剪贴板、自动复制或重试。

- 微信和抖音调用小游戏的 [`wx.setClipboardData`](https://developers.weixin.qq.com/minigame/dev/api/device/clipboard/wx.setClipboardData.html)／[`tt.setClipboardData`](https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/api/javascript-api/device/pasting-board/tt-set-clipboard-data)，权限及提示由宿主控制。
- 支付宝小游戏使用 [`my.setClipboard({ text })`](https://opendocs.alipay.com/mini-game/08uiqa?pathHash=f968cde9)。官方仅向企业小游戏开放；个人小游戏权限被拒时，`copyText()` 返回 `false`。
- H5／App WebView 使用画布所在窗口的 [`navigator.clipboard.writeText`](https://developer.mozilla.org/en-US/docs/Web/API/Clipboard/writeText)，要求安全上下文并受宿主权限限制；不加 App 原生桥。百度、京东、小红书未接入此能力。
- 不支持、宿主拒绝、在后台或停止后发起的请求返回 `false`；已提交的请求仍由宿主报告结果。自定义宿主可实现 `host.setClipboardData`，用回调或 Promise 报告结果，以首次完成为准。

## 跨端小型本地存档

小型本地存档从启动回调中取 `createSave`。键名由游戏定义，`decode` 校验读取的原始数据，也可把旧格式转换为新格式；`encode` 可选，用来控制写入格式。

```ts
let canSave = true
const record = createSave('training:best-score', {
  decode: value => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined,
  onError: () => {
    canSave = false
  },
})
let best = record.read() ?? 0

function finish(score: number) {
  if (score > best) {
    best = score
    if (canSave) {
      record.write(best)
    }
  }
}
```

`read()` 读不到有效存档时返回 `undefined`；`write()` 和 `remove()` 只有宿主未报告失败时才返回 `true`。`remove()` 只删除当前键。存储或编解码异常交给 `onError(error, operation)`；支付宝返回的错误对象保留在 `error.cause`。库不会自动重试、覆盖旧记录或把内存回退当成持久化。

微信、抖音、支付宝、百度和京东使用各自的原生同步存储（[微信](https://developers.weixin.qq.com/minigame/dev/api/storage/wx.getStorageSync.html)、[抖音](https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/api/javascript-api/data-caching/tt-get-storage-sync)、[支付宝](https://opendocs.alipay.com/mini-game/08uvp0?pathHash=99a63bf2)、[百度](https://smartprogram.baidu.com/docs/game/api/storage/getStorageSync/)、[京东](https://mp-docs.jd.com/doc/minigame/gamdedev/gameapi/3212)）。H5 使用当前页面同源的 [`localStorage`](https://html.spec.whatwg.org/multipage/webstorage.html#the-localstorage-getter)，键名使用 `wevu:save:` 前缀；App WebView 是否持久化取决于 App 容器。iOS 和 Android 离线示例都启用了持久化，不需要为玩法另写存档接口。自定义宿主可以在 `startMiniGame(createGame, { storage })` 中替换后端。

京东和百度使用保留的 `wevu:save:v1:` 键前缀存储新纪录，且只认标记为同一业务键的记录。没有可信的新纪录时，`read()` 把旧原生值原样交给 `decode`。新键被其他数据占用时，`write()` 返回 `false`，应用可选用未占用的业务键并自行迁移；宿主缺少键枚举时也不能创建新纪录，但仍可读取旧值或更新已有的可信纪录。`remove()` 删除旧键和已确认属于当前存档的新键，保留其他原生数据。

小红书试验入口使用原生[同步读取](https://miniapp.xiaohongshu.com/doc/DC333340)、[同步写入](https://miniapp.xiaohongshu.com/doc/DC880701)和[键枚举](https://miniapp.xiaohongshu.com/doc/DC058198)，新纪录使用相同的保留键前缀。无法确认新键空闲时不覆盖已有数据。同步删除的调用契约未确认；`remove()` 返回 `false` 并通过 `onError` 报告，不尝试异步删除。

跨端存档用 JSON 数据，键按游戏取名，例如 `dungeon:best-score`。它是本机数据，不在账号、设备或宿主之间同步。只在开局、结算或设置变化时读写，不要在每帧读写。

示例只在结算时调用 `finish()`。读失败不等于没有存档：如果读取失败但写入仍可用，保留旧数据，当前纪录只保存在内存里。

## 缓存 2D 静态图层

像 PixiJS 的 [`cacheAsTexture`](https://github.com/pixijs/pixijs/blob/v8.16.0/src/scene/container/container-mixins/cacheAsTextureMixin.ts) 一样，可以只在内容变化时重绘静态背景、地图或装饰。

在普通微信小程序中，用 `createWeappOffscreenCanvas({ type: '2d', width: 640, height: 360 })` 调用专用的 [`wx.createOffscreenCanvas`](https://developers.weixin.qq.com/miniprogram/dev/api/canvas/wx.createOffscreenCanvas.html)（基础库 2.16.1 起的对象签名）。默认请求 2D，也可指定 `webgl`；自定义组件可传 `compInst: this`。返回原生画布，仍可调用它自己的 `createImage()`。宿主不支持时返回 `undefined`，不会转去创建屏幕画布。

微信小游戏则用启动上下文的 `createOffscreenCanvas()`。[`wx.createCanvas()`](https://developers.weixin.qq.com/minigame/dev/api/render/canvas/wx.createCanvas.html) 第一次创建屏幕、后续才创建离屏画布；传入已有 `{ canvas }` 时，库不会再调用它。已确认小游戏原生屏幕已创建时，可传 `{ createOffscreenCanvas: () => wx.createCanvas() }`；这个旧工厂继续无参调用。新项目需要按类型选择自定义后端时，可传 `offscreenCanvasFactory(options)`，它优先于旧工厂。创建请求的宽高是非负整数物理像素；库不提前调用 `getContext`，无参请求保留初始尺寸。

H5／App WebView 使用同一个 `context.createOffscreenCanvas()`。未指定类型或指定 `2d` 时，优先用浏览器的 `OffscreenCanvas`，缺少构造器时用屏幕画布所属文档中未挂载的 `<canvas>`。显式指定 `webgl` 时也使用未挂载的 `<canvas>`，避免部分 WebView 的 `OffscreenCanvas` 只支持 2D。Web 端默认初始大小为 1×1，不会向页面插入第二块画布，也不会先占用绘图上下文；实际能否获取 `webgl` 仍取决于宿主。

```ts
import { createRasterLayer2D, createRenderer2D } from '@wevu/pixijs'

const renderer = createRenderer2D(canvas)
renderer.resize(320, 180, 2)

const surface = createOffscreenCanvas({ type: '2d', width: 640, height: 360 })
const background = surface && createRasterLayer2D(surface)
const stage = background?.stage ?? renderer.stage
stage.rect({ width: 320, height: 180, color: '#202330' })
if (background) {
  background.resize(320, 180, 2)
  background.render()
  renderer.stage.addChild(background.sprite)
}
renderer.render()
```

`sprite` 是普通精灵，可移动、缩放、换层或移除。修改了内部场景或画布尺寸时，显式调用图层的 `render()` 再绘制主场景；按需帧游戏仍由应用决定何时 `invalidate()`。图层不绑定小游戏，任何能被目标 2D 上下文用作图像源的离屏画布都可传入；没有自动缓存、逐帧刷新、事件转发或子节点拾取。[火把地牢](../../apps/wevu-graphics-games/src/games/dungeon.ts)仅缓存静态墙面，火光和火把仍实时绘制。

工厂不可用或分配失败会返回 `undefined`。如果宿主返回的画布无法取得 2D 上下文或无法设置尺寸，[火把地牢](../../apps/wevu-graphics-games/src/games/dungeon.ts)则改用主场景直接绘制；业务可自行决定何时降级。

## 按需加载小游戏分包

微信、抖音、支付宝、百度、京东和小红书小游戏的启动入口共用 `loadBundle` 和 `loadSubpackage`。各项目按宿主的规则声明分包，玩法传同一个分包名：

```ts
const { map, palette } = await assets.loadBundle({
  map: () => assets.loadImage('level2/images/map.png'),
  palette: () => readCustomPalette('level2/palette.bin'),
}, {
  subpackage: 'level2',
  onProgress: ({ loaded, total }) => updateLoadingBar(loaded / total),
})
```

`loadBundle` 在原生小游戏先等待指定分包，再并行运行各素材加载器，按原键返回推断出的结果类型。H5／App WebView 用同一个调用：不执行原生分包入口，直接通过各加载器访问已部署的素材 URL。也可不传 `subpackage`，直接组合包内素材或自己的同步、异步加载器。库不注册全局清单、不自动重试或缓存整组结果；单项缓存沿用各加载器的策略。失败原样传出，停局时拒绝未完成的组合加载，不会取消自定义加载器已经开始的工作。

按照[抖音小游戏低版本兼容规则](https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/guide/basic-function/subpackages/basic#低版本兼容)，没有 `tt.loadSubpackage` 的旧客户端使用整包；`loadBundle()` 直接运行素材加载器，沿用原包内路径，不报告原生分包进度。宿主提供该接口时仍等待原生成功，失败不回退。直接调用 `loadSubpackage()` 的旧客户端仍会报不支持：库不会替玩法 `require()` 或执行分包 JS。

换关或离开加载页时，从 `@wevu/pixijs/game` 导入 `createGameAbortController()`：

```ts
import { createGameAbortController } from '@wevu/pixijs'

const loading = createGameAbortController()
const assetsReady = assets.loadBundle(loaders, { subpackage: 'level2', signal: loading.signal })
// 离开关卡时调用 loading.abort()；在 await assetsReady 时处理取消拒绝。
```

同一控制器只能取消一次；新一轮加载应新建控制器。`abort(reason)` 可指定拒绝原因；不传则沿用对应操作的取消错误。`loadBundle()` 停止对应的等待和进度，不取消共享分包或未使用该信号的调用；`downloadAsset()` 在宿主支持时也会中止原生下载。仍可直接传宿主的原生 `AbortSignal`。这个游戏信号不是浏览器原生对象，不要直接传给 `fetch()`。

`onProgress({ loaded, total })` 适用于原生小游戏、H5 和 App WebView，按素材成功完成的顺序报告项数。未提供的加载器不计入总数；加载器成功返回 `undefined` 仍算一项。空组不发进度；组合被拒绝或游戏停止后不再发进度。用返回的 Promise 判断资源是否可用。素材、分包和远程下载都不会等待进度回调；回调抛错或返回的 Promise 被拒绝时只记录错误，不影响加载结果。

原生小游戏还可单独指定 `onPackageProgress`，监听分包下载的百分比和字节数。原生分包进度到 100% 不表示分包已执行，更不会推进素材项数；支付宝等未提供分包进度的宿主仍可使用素材项数。

把加载器声明成普通对象的字段；已有类方法可用 `image: () => loader.image()` 直接组合。可选字段为 `undefined` 时视为未提供，加载器主动返回 `undefined` 则仍保留对应键。`then` 如需返回函数，请改用别的键，避免与 JavaScript 的 Promise 协议冲突。

| 宿主 | 原生 API | 分包名称 |
| --- | --- | --- |
| 微信 | [`wx.loadSubpackage`](https://developers.weixin.qq.com/minigame/dev/api/base/subpackage/wx.loadSubpackage.html) | `game.json` 的 [`subpackages`](https://developers.weixin.qq.com/minigame/dev/guide/base-ability/subPackage/useSubPackage.html) 接受 `name` 或 `root` |
| 抖音 | [`tt.loadSubpackage`](https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/api/subpackages/tt-loadsubpackage)，基础库 1.88.0+ | `game.json` 的 [`subPackages`](https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/guide/basic-function/subpackages/basic) 接受 `name` 或 `root`，注意大写 `P` |
| 支付宝 | [`my.loadSubpackage`](https://opendocs.alipay.com/mini-game/0iq1me?pathHash=5a7e4100)，基础库 2.1.15+ | `game.json` 的 [`subpackages`](https://opendocs.alipay.com/mini-game/08uo7z?pathHash=55a76c85) 使用分包名 |
| 百度 | [`swan.loadSubpackage`](https://smartprogram.baidu.com/docs/game/api/subpackages/loadSubpackage/) | 使用文档支持的分包名，不依赖 `root` 别名 |
| 京东 | [`jd.loadSubpackage`](https://mp-docs.jd.com/doc/minigame/gamdedev/gameapi/3207)，京东 App 13.2.0+ | 使用 `game.json` 的 [`subpackages`](https://mp-docs.jd.com/doc/minigame/gamdedev/gameguide/3233) 所声明的 `name`；宿主自动执行分包入口 |
| 小红书 | [分包加载指南](https://miniapp.xiaohongshu.com/doc/DC827859)中的 `xhs.loadSubpackage` | 使用 [`game.json`](https://miniapp.xiaohongshu.com/doc/DC519814) 声明的普通分包 `name`；不支持独立分包 |

只需要加载分包时，用 `await loadSubpackage('level2', { onProgress, signal: loading.signal })`。同一局、同一分包名共享原生加载；传 `signal` 只取消本次等待和进度，不取消宿主下载或其他调用。停局会拒绝本局所有未完成的等待。原生错误原样传出，失败不缓存。进度保留宿主百分比和字节数；素材是否可用以 Promise 为准，不以 `100%` 为准。

支付宝的加载接口只提供成功和失败回调，不报告进度。成功表示已经下载并执行，不把 `my.preDownloadSubpackage()` 当作加载完成。

京东分包进度中的数字字符串会转成数字。没有有效百分比或字节数的进度事件不派发，不影响加载结果。

小红书使用原生任务报告分包进度，不把 100% 当作可用信号；只有宿主调用 `success` 后才读包内素材。小红书入口仍为试验状态，示例只完成模拟验收。

H5／App WebView 使用 `loadBundle` 时可保留非空的 `subpackage` 名称，不用在玩法里判断平台。项目仍需部署对应的文件；`onPackageProgress` 不会触发，独立调用 `loadSubpackage()` 也仍会被拒绝。除上述抖音旧整包兼容外，原生小游戏缺少 `loadSubpackage` 时，显式分包请求（包括 `loadBundle` 的分包门槛）会被拒绝。自定义宿主可实现 `host.loadSubpackage`。

## 3D 着色器、材质和灯光

[粒子实验台](../../apps/wevu-graphics-particles/src/engines)的微信版本有两个独立分包，不引入 PixiJS 或 Three.js。先执行 `pnpm --filter @wevu/pixijs build` 和 `pnpm --filter wevu-graphics-particles build`，在微信开发者工具打开 `apps/wevu-graphics-particles`：

- `engines/physics/index`：16 个圆球和 16 个方块相互碰撞，绕过三个固定圆桩。点击画布局部弹起，或点击「弹起」让所有物体跳起。
- `engines/firefly/index`：微信独立分包「萤火守夜」。点「开始守夜」，在林地内按住并拖动，萤火虫会跟随指尖，光圈始终跟着角色，到达目标或松手即停。萤火虫自动攻击最近的敌人，绿色晶石优先回血，满血时提升射速。每 20 秒一波，坚持 60 秒获胜。暂停可查看实际渲染后端与帧率。示例使用空间网格筛选碰撞、单图集批绘，不加载刚体 WASM。
- `engines/bridge/index`：微信独立分包「云谷吊桥」。拖动桥头或下方两个滑杆调节吊索，接平桥面后出发送件。运送中也能调索，12 秒内让小邮差稳稳停在对岸；过关得 100 分，每颗星另加 30 分。三关的缆绳长度、货物质量与星星位置不同。桥板用铰链固定在岸边，阻尼弹簧调节张力，绳索限制最大下垂。
- `engines/relay/index`：微信独立分包「星轨弹珠」。在粒子实验台手动进入，轻触发球，在下方左右滑动控制飞船，靠近两端接球能改变反弹方向。三关共用三条生命，星标砖需要击中两次。弹珠使用连续碰撞检测，分数和碎片在物理步结束后结算；暂停时可查看实际后端和帧率。
- `engines/orchard/index`：微信独立分包「果园邮局」。拖动瞄准，松手投果，相同水果相碰升级，两颗西瓜一起寄出得分。连续越线两秒结束，暂停菜单可重开。从粒子实验台点击「果园邮局」进入，返回后仍停留在实验台。这个案例使用接触监听和常规刚体求解，WASM 加载失败时使用 TS Grid，最高分保存在本机。
- `engines/physics/lab`：在「物理实验台」左右击球、拖放弹簧摆锤、剪断或连接绳索、推倒与添加箱子、切换高速弹丸的连续检测。切换场景会清空上一场景，暂停时仍可切换和重置。
- `engines/spatial/index`：WebGL 1 单画布切换双点光、GLSL 流动色带、包内 glTF 水晶和三关节蒙皮。骨骼是手写示例，不是 Spine 加载器。暂停时可切换静态画面，右上角数字为页面回调频率，并非 GPU 呈现帧率。
- `engines/flight/index`：星翼穿梭，拖动飞船穿过 24 道青环，避开红晶。漏环扣一点护盾，撞晶扣两点。飞船核心与红晶使用球形近似，接触即结算，同一航门不会重复扣盾。
- `engines/flight/harbor`：星港摆锤。向左拖动蓄力，松手释放，也可以直接点挥锤。每锤有 4 秒模拟时间，金箱下降一个箱高即过关。三关共用挥锤计数，途中可暂停、重置或重试。摆锤由距离关节约束，球体撞击会唤醒休眠的旋转货箱。

`@wevu/pixijs/3d` 的 `sweepSphere3D(offset, delta, radius, hit)` 用 A−B 的初始相对位置、一步相对位移和两球半径和做连续检测。命中写入 `hit.time`（0–1）和由 B 指向 A 的单位 `hit.normal`，初始重叠为 0，未命中返回 null。`resolveSphere3D(hit, velocityA, velocityB, invA, invB, restitution)` 只对靠近的球施加法向冲量，原地修改速度；逆质量 0 表示固定，恢复系数 0–1。调用方负责推进到接触点及处理剩余时间；不含摩擦、自旋、穿透修正或场景级求解。
### glTF 骨骼与动画片段

`@wevu/pixijs/gltf` 的 `loadGltfAnimation` 复用静态加载器的场景选择、图片和缓冲回调。可加载 glTF 2.0 JSON / GLB，返回场景网格、节点、片段和播放器。微信 benchmark 构建的 `robot` 页面提供[四关节巡航机器人](../../apps/wevu-graphics-particles/benchmark/robot.vue)，可切换挥手、巡航和暂停。

```ts
import { loadGltfAnimation } from '@wevu/pixijs'

const actor = await loadGltfAnimation(renderer, glb)
actor.play(0, { loop: true, speed: 1 })
const stop = clock.onFrame((seconds) => {
  actor.advance(seconds)
  renderer.render(actor.meshes)
})
// 页面卸载时先停止帧回调，再释放角色，最后释放渲染器。
stop()
actor.dispose()
```

`clips` 列出名称和时长（秒）。`play` 接收下标或名称，重置上一片段的通道；`pause()`、`resume()`、`seek(seconds)`、非负 `speed` 和 `stop()` 分别用于暂停、恢复、定位、调速和还原绑定姿态。播放器不创建定时器。零时长片段只采样一次，非循环片段停在末帧。

支持节点平移、旋转、缩放的 STEP、LINEAR 和 CUBICSPLINE。旋转线性段沿四元数最短弧插值。每顶点使用 `JOINTS_0` 和 `WEIGHTS_0`，可附加配对的 `JOINTS_1`、`WEIGHTS_1`，两组合计最多八个关节并一起归一化，支持缺省逆绑定矩阵。按世界空间在 CPU 更新顶点和法线，复用 GPU 缓冲；动画网格自身的变换用于额外的整体放置，不重复叠加蒙皮节点变换。矩阵节点不支持 TRS 通道。

含 `targets` 的模型使用 `@wevu/pixijs/studio/character` 的 `withGltfMorphs`：

```ts
import { loadGltfAnimation, withGltfMorphs, withSparseGltf } from '@wevu/pixijs'

const actor = await loadGltfAnimation(renderer, withGltfMorphs(withSparseGltf(model)), { skinning: 'auto' })
actor.play(0)
actor.advance(1 / 60)
renderer.render(actor.meshes)
actor.dispose()
```

`weights` 支持 STEP、LINEAR 和 CUBICSPLINE。节点初始权重优先于网格默认值，`stop()` 还原初态。先在局部空间混合位置和法线，再按索引和骨骼变换绘制；GPU 模式由 CPU 合成形变、GPU 蒙皮，不要求增设顶点属性。`withSparseGltf` 只在模型有稀疏访问器时才需要。「潮汐缎带」可用相同动画时刻对照 CPU 和自动选择的蒙皮后端。

#### GPU 蒙皮与动画过渡

`loadGltfAnimation(renderer, glb, { skinning: 'auto' })` 尝试用 WebGL1 顶点着色器变换位置和法线；超出关节、属性、uniform 预算或蒙皮程序不可用时回退 CPU。`actor.skinning` 显示所用路径，`actor.fallbackReason` 给出回退原因。默认 `'cpu'` 保留原有行为，`'gpu'` 模式不接受硬件失败回退。无蒙皮的节点仍按 CPU 路径处理。每关节占 4 个顶点 uniform 向量，额外预留 16 个；权重和关节索引使用两个静态属性。不同实例共用相同着色器变体，但分别持有姿态和网格缓冲，并非一次实例化绘制。

```ts
actor.play('Walk')
// 在已有帧循环中切换，两个片段在 0.4 秒内交叉淡化。
actor.play('Run', { fade: 0.4, speed: 1.2 })
```

`fade` 以 `advance(seconds)` 传入的秒数计，不乘片段倍速。缺失通道回到绑定姿态，旋转按同半球归一化插值。过渡被打断时从当前可见姿态继续；`pause()` 保持过渡，`seek()` 结束过渡并定位目标片段，`stop()` 还原绑定姿态。`actor.mixing` 表示是否处于过渡中。

#### 同模型多角色批绘

`loadGltfCrowd` 适用于同一场景、同一组材质的角色。每个图元只创建一份几何、关节和权重缓冲；每个角色独立控制动画、姿态和世界变换。同一动画采样器的只读关键帧在组内共享。

```ts
import { loadGltfCrowd } from '@wevu/pixijs'

const crowd = await loadGltfCrowd(renderer, glb, 25)
for (const [i, actor] of crowd.actors.entries()) {
  actor.position[0] = i % 5 - 2
  actor.position[1] = 2 - Math.floor(i / 5)
  actor.scale.fill(0.2)
  actor.play(0)
  actor.seek(actor.clips[0]!.duration * i / 25)
}
function frame(seconds: number) {
  for (const actor of crowd.actors) {
    actor.advance(seconds)
  }
  crowd.pack()
  renderer.render(crowd.meshes)
}
```

角色数固定。`pack()` 在更新动画或摆放后调用，跳过 `visible = false` 或已销毁的角色，返回可见数量；`crowd.dispose()` 统一释放。每批按顶点 uniform 容量和关节数分块，最多 32 人；`batchSize` 为各图元的最小批容量，`drawCalls` 为最近一次 `pack()` 后绘制的调用数。无 `ANGLE_instanced_arrays` 时复用几何逐角色绘制；仍要求单角色 GPU 蒙皮可用。按需从 `/gltf` 导入 `crowdBlend`，通过 `loadGltfCrowd(renderer, source, count, { blend: crowdBlend })` 开启透明混合。`BLEND` 实例按蒙皮后图元重心从远到近合成，不拆分相交的三角形。CPU 蒙皮使用单角色入口。

微信 benchmark 构建后打开 `crowd?count=25`，可切换 9、25、64 个独立角色；默认实例批绘，`backend=gpu` 逐个 GPU（允许回退），`backend=cpu` 强制 CPU 对照。画布为 480×480，预热 16 帧、采样 60 帧，每帧推进 1/60 秒。动画耗时含矩阵打包，提交耗时不等于 GPU 实际执行耗时。

#### 可选骨骼纹理

```ts
import { boneTexture, loadGltfCrowd } from '@wevu/pixijs'

const crowd = await loadGltfCrowd(renderer, model, 512, { boneTexture })
```

不传 `boneTexture` 时仍用 uniform 调色板。传入后按图元检查实例化扩展、顶点纹理单元、`OES_texture_float`、纹理尺寸、浮点分配和更新能力。每根关节占连续 4 个 RGBA 浮点像素（64 字节），矩阵列在像素中心采样。使用纹理单元 1，表面贴图仍使用单元 0。单列高度不足时，在纹理宽度允许且每个角色能占整数行的前提下加倍列数，仍放不下时按批绘制；每个图元独立绘制，不能保证所有模型都只有一次绘制。

同一角色组、同一骨架的多个材质共享骨骼纹理。一次 `pack()` 后每个使用中的批次只写入一次，切换程序或重绘时仍重新绑定正确的纹理和采样器。共享骨骼纹理的图元复用实例基址缓冲。`createRenderer3D` 开启 `contextRecovery` 后，重复传入同一未修改的静态顶点数组可共享顶点缓冲；修改后重新创建网格不会影响已有快照。单材质可循环覆盖一页；多材质按批保留纹理页，以显存换上传带宽。最后一个引用释放时删除各页，上下文恢复时重新分配。不同角色组和不同骨架不共享。

`crowd.paletteBackend` 为 `texture`、`uniform` 或 `mixed`，用于确认实际执行路径。纹理探测或着色器链接失败时回退到 uniform；两者均不满足时仍需改用单角色 CPU 蒙皮。上下文恢复时重新探测，场景销毁时释放骨骼纹理。`lod` 压测页默认尝试骨骼纹理，传 `palette=uniform` 或点击 Uniform 可做同场景对照。

#### 可选 WASM 批量动画

```ts
import { boneTexture, loadGltfCrowd, wasmAnimation } from '@wevu/pixijs'
import init from '@wevu/pixijs/animation.wasm?init'

const crowd = await loadGltfCrowd(renderer, model, 1024, {
  animation: wasmAnimation(() => init({})),
  boneTexture,
})
for (const actor of crowd.actors) {
  actor.play(0)
}
function frame(seconds: number) {
  for (const actor of crowd.actors) {
    actor.advance(seconds)
  }
  crowd.pack()
  renderer.render(crowd.meshes)
}
```

`loadGltfCrowd(renderer, source, capacity, { initialCount })` 可以先创建部分角色。调用 `crowd.setCount(n)` 后再 `pack()`，`n` 必须是 1 到 `capacity` 之间的整数。`crowd.size` 是活动人数，`actors` 保留已创建的角色；缩档暂停尾部的批量求解，升档只新建不足的部分。自行推进动画时只遍历前 `size` 个角色；使用 LOD 时切档后重新 `classify()`。恢复的角色保留原有姿态，重播需主动 `play` 和 `seek`。

`const animation = wasmAnimation(() => init({}), true)` 可在同一页面内复用已编译的实例。将同一个 `animation` 传给后续角色组，先 `dispose()` 旧组再建新组。每个工厂最多保留一个空闲实例；并发组仍需独立实例。开启复用后，销毁前如需保存世界矩阵请使用 `slice()`，销毁后不可继续使用旧矩阵视图。释放工厂引用即可丢弃缓存。微信 `?init` 返回实例，不提供独立的编译模块缓存。

默认使用 TS。`animationBackend` 表示实际求解后端（`wasm` / `ts`），与 `paletteBackend` 的纹理或 uniform 提交方式独立。每个角色组独占一个实例，温度、帧率与模型复杂度会影响收益。`animation.wasm` 和 `animation.wasm.br` 按需引入，不依赖物理内核。WASM 固定线性内存 4 MiB，单模型最多 256 节点，所有实例总计最多 24576 个节点矩阵和 16384 个输出矩阵；拓扑、绑定和关键帧表合计最多 65536 个双精度数。容量不足、加载失败或实例重复使用时回退，原因见 `animationFallback`。

播放时钟、可见性和 LOD 仍由 JS 管理；每次 `pack()`（含建场初次打包）批量求值并写出矩阵，`actor.nodes` 的世界矩阵在打包后才保证更新。`animationStats.calls` 记录调用次数，`evaluated` 是最近一批在内核中重算的角色数。中途打断过渡时，冻结起点的混合姿态由 TS 计算，再由内核打包。运行期异常向上传播，不重复推进时间。

#### 视锥剔除与骨骼动画 LOD

```ts
import { createCrowdLod } from '@wevu/pixijs'

const lod = createCrowdLod(crowd, { radius: 2.8, medium: 7.5, far: 9.5, hysteresis: 0.25 })
function frame(seconds: number) {
  lod.classify(camera, canvas.width / canvas.height)
  lod.advance(seconds)
  lod.pack()
  renderer.render(crowd.meshes, camera)
}
```

更新角色位置后按上述顺序调用，替代逐角色 `advance` 与 `crowd.pack()`。`radius` 为以角色原点为中心、覆盖全部动作的局部包围球半径；剔除时乘三个缩放轴绝对值的最大值。批次网格保持初始单位变换，镜头与宽高比应匹配实际渲染。`medium`、`far` 为相机到角色原点的世界距离，`hysteresis` 是阈值两侧的滞回半宽。

近、中、远景每 1、2、4 帧错峰更新一次骨骼，远景复用上一姿态，不减少骨骼数或三角形数。镜头外与手动隐藏的角色只推进时间，不占绘制槽位；重新入镜、升档时立即同步姿态。`lod.stats` 原地更新，`visible` 是通过包围球检测的数量，`evaluated` 是本次 `advance` 重算姿态的数量，不含外部主动调用 `play` 和 `seek`。`lod.pack()` 返回打包数量。

微信 benchmark 构建打开 `lod?count=512&mode=lod`。`count` 可选 256、512、1024、2048；`full` 全员全频、`lod` 全员分级、`pan` 横移相机。各档独立相位、倍速，固定推进 1/60 秒。全景短测预热 16 帧、采样 60 帧，要求每帧全员可见；游走成绩需结合实际可见人数阅读。此示例每个模型只有一个图元，按实际批容量校验绘制次数。

`lod` 页默认尝试 WASM，`backend=ts` 可做对照。`lod?mode=endurance` 固定 512 人全景 LOD；`lod?count=1024&mode=full&duration=300` 按所选人数和镜头连续运行五分钟。预热后按墙钟连续统计 5 个一分钟窗口，不重建场景、不重置动画相位。慢帧为间隔超过 1000/30 毫秒的帧；告警为累计次数，宿主不支持时显示“不可用”。切到后台会中断本次采样。结果是回调吞吐率，不代表物理屏幕刷新率。

#### 多关节、多材质角色压测

微信 benchmark 构建打开 `ray?joints=128&count=16`。原创[星鳐模型](../../apps/wevu-graphics-particles/benchmark/rayModel.ts)由代码构造 glTF 数据，包含躯干、双鳍和尾部四条关节链，三个材质图元共享同一套骨骼。每只 6768 个三角形，每顶点四个有效权重。`joints` 可选 32、64、128；`count` 可选 1、16、64、128；默认尝试 WASM，`backend=ts` 只切换动画求解器，仍用 GPU 蒙皮。请以页面实际显示的后端为准。

全部角色每帧推进 1/60 秒，按独立相位和速度播放滑翔、振翅、转身，错峰进行 0.35 秒交叉淡化。不使用 LOD 或视锥剔除。建场不计入采样，预热 16 帧、默认采样 60 帧，追加 `&frames=360` 可采样 360 帧。慢帧指间隔超过 33.33 ms 的帧。骨骼纹理流量只累计实际写入的字节数，不重复计算材质重绑；上传与提交计时不等待 GPU 完成。这是指定网格的合成负载，结果不代表任意外部角色资产或真机帧率。

星鳐页从开始建场到首次 `render` 返回计时，含首个真实预热帧，不代表 GPU 完成或屏幕呈现。WASM 加载和模型准备可重叠，分段为墙钟耗时。同骨架、同后端调整人数时复用角色组，重置活动角色的动画，统计新增人数和 WASM 加载次数。更换骨架或后端前调用 `renderer.retainMaterialPrograms()` 暂存当前材质程序，先释放旧组再建新组。下一次渲染或销毁时自动解除保留；上下文丢失后不复用旧程序。冷重置释放页面持有的场景与渲染器，不清除系统驱动缓存。离开页面或切到后台释放资源。

### 蒙皮 PBR、双灯阴影与几何 LOD

工作台 `studio?unit=hangar` 使用同一台 glTF 机器人对照日光、双灯、清漆与远景。`/gltf` 的高级渲染器按需导入，原有基础光照与动画入口不要求开启高级路径。

```ts
import { createAdvancedPbrRenderer, createGeometryLod, loadGltfPbrCharacter, simplifyPbrGeometry } from '@wevu/pixijs'

const renderer = createAdvancedPbrRenderer(gl, 512)
const actor = await loadGltfPbrCharacter(source, { resolveBuffer, resolveImage })
const low = simplifyPbrGeometry(prop.geometry, 8)
const scene = createGeometryLod([{ mesh: prop, levels: [{ below: 48, geometry: low }] }])
actor.sample([{ clip: 0, time: 0.5 }])
renderer.render({
  camera,
  meshes: [...actor.meshes, ...scene.query(camera, width, height)],
  directional: { direction: [1, -2, 0], color: [2, 2, 2] },
  spot: { position: [0, 4, 1], direction: [0, -1, 0], angle: 0.7, color: [40, 20, 10] },
  shadows: [{ light: 'directional', center: [0, 0, 0], radius: 6 }, { light: 'spot', near: 0.1, far: 10 }],
})
actor.release(renderer)
renderer.dispose()
```

蒙皮在颜色、投影及 `renderDepth` 相机深度中使用同一调色板。多个半透明网格渲染时，CPU 按当帧蒙皮姿态计算包围盒中心排序；不透明、透明裁剪和单个混合网格没有此额外遍历。设备的 `jointLimit` 和 `influenceLimit` 决定单网格矩阵数量和每顶点 4 / 8 权重；超限显式失败。角色可读取 POSITION / NORMAL 形变目标和权重动画，或通过 `mesh.morph` 传入目标和可变权重；GPU 先形变再蒙皮。先查 `morphLimit`，超限时可改用原 CPU 动画入口。`clearcoatMap`、`clearcoatRoughnessMap` 和 `clearcoatNormalMap` 分别采样 R、G 和 RGB，需要 UV、至少 11 个片元纹理单元和 20 个片元 uniform 向量，可用 `clearcoatMaps` 检测。`extraLights` 在主灯外添加同类型光源，每灯可传自己的 `shadow`；先查 `extraLightLimit`，最多四盏附加灯。主灯 `shadows` 每种光各一，不能与单灯 `shadow` 混用；每灯可选 `filter: 'hard'` 或默认 PCF。

几何 LOD 按包围盒投影的最长边像素切换真实几何，`below` 按降序，默认滞回 10%。`query` 复用结果；改动物体变换后调用 `markDirty(index)`，换层级时 `rebuild`。未指定 `bounds` 的蒙皮角色按动画姿态计算动态范围；整段动作已知时可传保守的 `bounds` 避免逐顶点计算，更换顶点时同步传权重。视锥外仍影响画面的投影物须另外保留。`stats.triangles` 和 `sourceTriangles` 比较同一可见集。它与 `createCrowdLod` 降低动画求值频率是两种独立优化。

### 静态 glTF 场景
从同一包的可选入口 `@wevu/pixijs/gltf` 加载整个场景。输入为 glTF 2.0 对象、JSON 文本或 GLB ArrayBuffer。默认选择文件声明的场景（缺省为 0）；传 `scene` 可切换。示例见 [水晶星群](../../apps/wevu-graphics-particles/benchmark/gltf.vue)，微信 benchmark 构建后打开 `gltf` 页面。
```ts
import { loadGltfScene } from '@wevu/pixijs'

const scene = await loadGltfScene(renderer, model, {
  resolveBuffer: uri => buffers.get(uri),
  resolveImage: source => 'uri' in source
    ? loadImage(source.uri)
    : decodeImage(source.bytes, source.mimeType),
})
renderer.render(scene.meshes)
// 切换场景时，在释放 renderer 之前调用
scene.dispose()
```

`buffers`、`loadImage`、`decodeImage` 由宿主提供。外部缓冲需提前加载；图片回调可异步，接收原始 URI（含 data URI）或 GLB 内嵌 PNG/JPEG 字节视图，不自动联网。仅允许可信资源路径。每个图片下标在一次加载中只解析一次；图片归调用方，场景负责网格及渲染器中的纹理引用，失败时回滚已建网格。

`nodes` 按父子顺序列出节点，`index` 和 `parent` 是源文件下标，根节点的 `parent` 为 `null`。`worldMatrix` 是加载时的列主序快照，不是可动画的场景树。支持矩阵或 TRS，旋转为 XYZW 四元数。平移保留在网格位置，线性变换烘焙进顶点，法线使用逆转置。只接受非奇异变换、三角图元和无蒙皮节点，全场展开后最多 100 万顶点。

默认双面基础色绘制，支持 `baseColorFactor`、`COLOR_0`、`baseColorTexture`（`TEXCOORD_0`）和 `OPAQUE`、`MASK`、`BLEND`。透明排序可用 `createRenderer3D(canvas, { transparentSort: 'back-to-front' })`。纹理沿用 WebGL1 边缘钳制；不还原 glTF 采样器、逐顶点变化的透明度、金属粗糙度贴图或完整 PBR。可用 `material(spec, index)` 返回自定义灯光材质。同一材质下标只回调一次。

从 `@wevu/pixijs/3d` 导入 `loadGltfMesh`。`loadGltfMesh(source, { mesh: 0, primitive: 0 })` 接受 glTF 2.0 JSON 对象、文本或 GLB ArrayBuffer。内嵌 Base64 和 GLB 二进制直接读取；外部文件用 `resolveBuffer(uri)` 返回已加载的 ArrayBuffer，不自动联网。返回的 `vertices` 可直接传给 `renderer.createMesh`，另有可选 `normals`、`uvs` 和 `materialIndex`。只提取局部空间三角网格，每个图元展开后最多 100 万顶点；不应用节点变换、材质、蒙皮或动画，不支持稀疏或压缩数据。
`createGlossMaterial3D(lights, { eye, power, strength, rim })` 在 Lambert 基础上增加平行光高光和边缘光。`eye` 默认为 `[0, 0, 5]`，移动相机时同步 `material.eye.set(position)`。`power` 为 1–128，越大亮斑越窄。点光源仍只计算漫反射。普通 `createLitMaterial3D` 不执行高光计算。

`createPlanarShadow3D(plane, direction)` 返回 `(worldPoint, out) => out | null`。方向为光线传播方向，平行或近乎平行时创建失败，背光侧不写入输出。「星翼穿梭」的双翼始终平行于接收面，因此只需投影机翼原点，剪影复用同一骨骼姿态。这不是场景阴影贴图，不处理任意遮挡或自阴影。

`createSkeleton3D(bones)` 从 `@wevu/pixijs/3d` 导入。父骨骼排在子骨骼之前，根的 `parent` 为 -1，`offset` 是绑定姿态相对父节点的平移。`pose(a, b, mix)` 按骨骼顺序接收两组 XYZ 局部欧拉角（弧度），按各轴最短角差混合，`mix` 为 0–1。单姿态使用 `pose(a)`。可用 `createVectorKeyframeTrack` 分别采样两段动画，如「星翼穿梭」的巡航与倾转。

`palette` 是原地更新的列主序 mat4 数组，可作为顶点着色器 uniform。CPU 路径用 `const sample = rig.skin(vertices, joints, weights)` 绑定只读 XYZRGB 顶点和每顶点 1–4 组等长关节下标与权重；每次 `pose` 后调用 `sample()` 获取复用的变形顶点。只变换位置，不自动导入 glTF 动画、旋转绑定轴或处理法线。

从 `@wevu/pixijs/3d` 按需导入。`scene.box()`、`scene.plane()` 和 `renderer.createMesh()` 均可在创建时指定 `material`。省略时仍走无光照路径，不生成法线或编译光照程序。

```ts
import { createLitMaterial3D, createMaterial3D, createScene3D, createShader3D } from '@wevu/pixijs'

const scene = createScene3D(canvas, { contextRecovery: true })
scene.resize(320, 240)
const light = createLitMaterial3D({
  ambient: [0.15, 0.15, 0.2],
  directional: { direction: [-1, -1, -2], color: [0.8, 0.8, 0.7] },
  points: [{ position: [1, 1, 2], color: [1, 0.4, 0.1], radius: 4 }],
})
scene.box({ material: light, color: 0xFFFFFF, position: [-0.8, 0, 0] })

const shader = createShader3D({
  vertex: 'uniform float offsetY; vec3 transformPosition(vec3 p) { p.y += offsetY; return p; }',
  fragment: 'uniform vec3 tint; vec3 shadeColor(vec3 rgb) { return rgb * tint; }',
})
const tint = createMaterial3D(shader, { offsetY: 0, tint: new Float32Array([0.3, 0.8, 1]) })
scene.plane({ material: tint, position: [0.8, 0, 0] })
tint.uniforms.offsetY = 0.2
scene.render()
```

- `light.setLights(options)` 整组替换光源，下次渲染生效。颜色是 RGB 强度，省略的光源为黑。双面 Lambert 漫反射支持一组环境光、一束方向光（非零向量，指向光线传播方向）和最多四盏世界空间点光（正半径，按 `1 - 距离² / 半径²` 衰减至零）。自定义三角网格默认按绕序生成面法线，也可提供 `normals: Float32Array`，每个顶点三个分量。
- 只使用可信的 GLSL ES 1.00 源码。`vertex` 和 `fragment` 是可选的函数定义，不写 `main`。前者变换局部位置，可用 `uModel`、`aPosition`、`aColor` 和开启 `normals: true` 后的 `aNormal`；后者处理顶点色与贴图相乘后的 RGB。`TEXTURED` 时可用 `aUV`、`vUV` 和 `uTexture`。投影、裁切和预乘透明度由渲染器处理；顶点变形不改变 CPU 拾取形状。
- 自定义 uniform 支持 `float`、`vec2/3/4`、`mat3/4` 及其数组，标量用数字，其他用匹配长度的 `Float32Array`。不要覆盖内置变量。更新数据不需要重建材质；同一 shader 对象在同一渲染器按纯色、贴图、裁切三种路径共享程序。最后一个引用网格销毁后释放对应程序。
- 相机位置、目标和材质 uniform 均可原地修改；`render()` 和 `project()` 按相机数值与画幅比例复用投影。不要在外部直接改写渲染器持有的 WebGL 程序状态。频繁切换少量固定场景时可像粒子实验台一样按需创建、保留网格，切换时只提交当前网格；这会增加常驻显存，不适合无界缓存。
- 小程序需实际支持 WebGL 1。建议在加载阶段创建网格，连续绘制复用同一材质的物体，低端设备优先减少点光和画布像素。首次编译可能阻塞；开启恢复会保留顶点、UV 和自定义法线快照。结束时调用 `scene.dispose()`。

## 底层和兼容范围

- 根入口依赖 `wevu`，也提供 `createGraphicsPage(hooks, options)` 以接入自定义生命周期。两个函数复用同一个画布和动画实现；`mount` 也可接收自定义渲染器工厂。
- 独立使用 `/2d`、`/3d` 或 `/game` 不需要安装 `wevu`。
- `getWeappCanvas` 提供微信 Canvas 节点及 `node.createImage()`；使用已加载的原生图片创建精灵。图集可用独立的 `loadSpriteAtlas`，无需 PixiJS 全局 `Assets`。SVG 栅格化可选用 `@wevu/pixijs/studio/svg`。
- `createRenderer3D` 支持自定义顶点 `Float32Array`：每个顶点包含 `x, y, z, r, g, b`，每三个顶点组成三角形，颜色分量为 0–1。自行创建渲染器时由调用者 `resize`、渲染及 `dispose`。
- 自管渲染列表时，用 `renderer.pickBox(x, y, [dial, beacon], camera)` 只拾取这两个机关，装饰网格不会挡住操作；`scene.pick(x, y)` 则检查场景登记的盒子。传与渲染相同的相机和小游戏 `input` 提供的逻辑坐标，无需自行处理 `pixelRatio`。可随玩法更新候选列表，也可使用不参与绘制的独立盒子作为触控区。自定义三角网格不参加盒子拾取；《浮阶谜径》在没有命中盒子时仍保留原有的触控容错。
- 需要在命中点放置提示或粒子时，复用 `const hit: BoxHit3D = { point: [0, 0, 0], depth: 0 }`，传给 `renderer.pickBox(x, y, boxes, camera, hit)` 或 `scene.pick(x, y, hit)`。返回值仍是命中的盒子；命中后 `hit.point` 是盒体表面的世界坐标，`hit.depth` 是沿相机前向的深度。没有命中时不改写 `hit`。2D 中对应的操作是 `stage.hitTest()` 后用 `node.toLocal()` 转到节点局部。参考 [PixiJS `EventBoundary`](https://github.com/pixijs/pixijs/blob/v8.16.0/src/events/EventBoundary.ts) 的事件命中边界；微信、抖音、支付宝和小红书的触点由各自入口归一化，玩法不必换算 DPR。
- 路标、零件插槽等不必建拾取网格：`renderer.pickProjected(x, y, targets, target => target.anchor, { camera, radius: 32 })` 返回屏幕上最近的原始候选。锚点可以是业务坐标，也可以是网格的 `position`，返回 `undefined` 可跳过该候选。坐标与半径都用逻辑像素，不乘 DPR；半径边界不计入，同距保留列表中第一个。省略半径时可用于选择最近车道。它只比较投影距离，不检查遮挡或视口裁剪；需要按实际体积选取时用 `pickBox()`，需要其他规则可继续用 `project()` 自行决定。[榫卯营造](../../apps/wevu-graphics-games/src/games/architecture.ts)与[弯道冲线](../../apps/wevu-graphics-games/src/games/kart.ts)分别使用有限半径和最近车道。
- 同一组控制点需要不同触控范围时，传 `radiusOf: target => target.touchRadius`。它可以缩小全局 `radius`，返回 `undefined` 沿用全局值，返回 `0` 不接受该目标。重叠时只在各自范围内比较距离。《浮阶谜径》先用 `pickBox()` 命中真实盒体来获取接触点，没命中才用 `pickProjected()` 给小机关扩展逻辑触控范围；2D 对应 `hitArea`，都不必放大画出来的对象。
- 地面点选、拖动物件或发射粒子可用 `scene.unprojectToPlane(x, y, { point: [0, 0, 0], normal: [0, 1, 0] }, out)` 将触点投到世界空间的地面。自管渲染器用 `renderer.unprojectToPlane(x, y, plane, camera, out)` 并传渲染时的相机。输入直接用 `bindTouch()` 或小游戏 `input` 提供的逻辑像素；这和 [PixiJS 事件使用渲染器坐标](https://github.com/pixijs/pixijs/blob/v8.16.0/src/events/FederatedMouseEvent.ts)的边界一致。该方法不测试网格遮挡，允许拖出画布；射线与平面平行、法线无效或交点不在近远裁剪面之间时返回 `null`，不改写可复用的 `[x, y, z]`。在[粒子实验台](../../apps/wevu-graphics-particles/src/pages/particles/index.vue)的喷泉模式，点按喷泉周围的地面即可移动发射器。
- 3D 盒子直接指定 `{ texture: image }`，自定义网格通过 `createMesh(vertices, { uvs, texture: image })` 传入每个顶点的 UV。UV 使用左上角为 `(0, 0)` 的图片坐标，支持图集子区域；贴图 RGB 与顶点色相乘，白色保留原色。
- 路牌、叶片或特效贴片可用 `scene.plane({ width: 2, height: 1, texture: image, alphaCutoff: 0.5 })`，不需要手写顶点或 UV；自管渲染列表用 `renderer.createPlane()`。矩形位于局部 XY 平面、以原点为中心，两面可见，不随相机自动转向。宽高默认各为 1 个世界单位，换图保留尺寸；可先用 `color` 绘制，再赋值 `mesh.texture`。放置或转向用 `position` 和 `rotation`，平面不参与盒子拾取。
- 2D 和 3D 可复用同一份图集：`scene.plane({ texture: atlas.image, frame: atlas.frame('spark'), alphaCutoff: 0.5 })`。图集旋转会转正，裁边留白仍占原来的世界尺寸；2D 的 `resolution` 和素材 `anchor` 不改变 3D 世界坐标。创建时须提供已解码的图集。只赋值 `plane.texture` 会保留当前帧，新图须使用相同的源像素尺寸与图集布局。
- 用 `plane.setFrame(atlas.frame('next'))` 在同一图集内换帧；用 `plane.setFrame(otherAtlas.frame('next'), otherAtlas.image)` 同时换图和裁剪区，不需要重建平面。省略帧显示整图，省略图片保留当前纹理，第二个参数传 `null` 则恢复顶点色。放置、尺寸和透明度仍由原网格控制。手动换帧后可调用 `invalidate()`，或用同一套 `createSpriteAnimation()` 播放序列。
- 纯顶点色的半透明网格可用 `renderer.createMesh(vertices, { alpha: 0.45 })`，不需要图片或占位 UV。若准备在图片加载后再赋值 `mesh.texture`，创建网格时仍需传入 `{ uvs }`。
- 带透明边的路牌、叶片或特效贴片，可在创建时传 `{ texture: image, alphaCutoff: 0.5 }`；自定义网格还需传 `uvs`。图片 alpha 低于阈值的像素不写入颜色或深度，后景可透出；其余仍使用 `mesh.alpha`。阈值为 0–1，默认 `0`（继续忽略贴图 alpha）。这是硬边裁切，不是逐像素混合，也不改变盒子拾取范围。
- `mesh.alpha = 0.45` 可淡入淡出，不用改尺寸或上传新网格。默认 `1`；非正值和 `NaN` 不绘制也不参与盒子拾取，超过 `1` 按 `1`。不透明网格先写入深度；半透明网格继续接受深度测试，不写入深度，默认按传入列表绘制。像[粒子实验台](../../apps/wevu-graphics-particles/src/pages/particles/spaceEffects.ts)一样，在 `createRenderer3D` 或 `createScene3D` 配置 `transparentSort: 'back-to-front'`，即可按网格原点在当前相机视线方向上的深度从远到近绘制，等深保留原顺序。该选项不重排输入列表，也不逐三角面排序；有自定义叠放规则时继续用默认的 `'input'` 并传入自己的顺序。已有透明画布需沿用 WebGL 默认的预乘 alpha（`premultipliedAlpha: true`）；不透明渲染不受此限制。
- `image` 使用小游戏 `await loadImage('assets/roof.png')`，也可以用微信 [`wx.createImage()`](https://developers.weixin.qq.com/minigame/dev/api/render/image/wx.createImage.html) 或小程序 `canvas.createImage()` 解码后的原生图片。可以先创建纯色网格，加载后再赋值 `mesh.texture = image`；赋值 `undefined` 恢复顶点色。按需渲染时赋值后调用 `invalidate()`；加载和出错策略由应用决定。同一个渲染器中，使用相同图片对象的网格共享 GPU 纹理，最后一个引用移除时释放。换内容请用新的图片对象。
- 3D 需要宿主实际返回 [`getContext('webgl')`](https://developers.weixin.qq.com/minigame/dev/api/render/canvas/Canvas.getContext.html)，浏览器端的可选 WebGPU 索引网格请使用 `createMeshSurface3D`。平面投影阴影、静态模型加载、物理和骨骼姿态可按需引入。普通小程序页面请查[页面 Canvas 支持表](#在-wevu-页面中使用)，不要套用小游戏平台状态。

在 `startMiniGame` 回调中用原生图片加载器；普通小程序页面可以使用 `canvas.createImage()`：
```ts
const box = scene.box({ color: 0xFFFFFF })
const image = await loadImage('assets/roof.png')
box.texture = image
invalidate()
```

### WebGL 上下文恢复

持续渲染可用 `createRenderer3D(canvas, { contextRecovery: true })` 或 `createScene3D(canvas, { contextRecovery: true })`。开启后保留创建网格时的顶点与 UV 快照；宿主恢复同一 WebGL 上下文后，下次渲染会重建缓冲、着色程序和纹理，原网格、变换及游戏状态保持不变。未开启时不保留额外几何副本。首次创建仍需要可用的 WebGL1 上下文。

对支持标准 Canvas 事件的宿主，库会监听 `webglcontextlost` / `webglcontextrestored`；可传 `contextRecovery: { onRestored: invalidate }` 让按需渲染请求下一帧。微信小游戏的[画布和上下文文档](https://developers.weixin.qq.com/minigame/dev/api/render/canvas/RenderingContext.html)未承诺浏览器的 DOM 事件。画布不提供事件接口时，即使两帧之间丢失又恢复，开启恢复后下次绘制也能重建失效的 GPU 资源。已有帧循环但不每帧绘制的游戏可读取 `renderer.needsContextRecovery`，只在已恢复、需要重画时绘制。

非 DOM 宿主可用 `contextRecovery.subscribe(onLost, onRestored)` 替换默认 Canvas 监听，并返回解绑函数。如果只收到 WebGL 已恢复的可靠信号，每次恢复调用一次 `onRestored()` 即可；不需要补发 `onLost()`，也不要求在丢失期间绘制。若转发了 `onLost()`，恢复后必须再通知 `onRestored()`；库不会用轮询抢在宿主通知前恢复绘制。不要把普通 `wx.onShow` 当作 WebGL 恢复通知。库不强制宿主恢复，也不创建计时器；没有恢复事件时，完全空闲的按需场景仍需等到现有帧循环或下一次重绘才会恢复画面。

## 本地验证

`pnpm --filter @wevu/pixijs test:performance` 先构建，再检查包体、像素、资源释放和稳定帧开销。需要 Playwright Chromium 或通过 `WEVU_GRAPHICS_BROWSER_CHANNEL=chrome` 使用本机 Chrome。仅检查现有构建的包体可运行 `pnpm --filter @wevu/pixijs test:size`。

- 包体预算按公开入口的实际导入组合计算，目标为浏览器 ES2018、ESM、压缩后字节数，`wevu` 作为外部依赖。Gzip 仅供参考。超过 `scripts/checkSize.mjs` 中任何一项上限时命令失败。
- 运行时检查基于 WebGL 实际绘制、上传字节和资源句柄，不使用 CI 的绝对耗时或模拟器 FPS 作为真机门槛。销毁后不再使用粒子数组；已单独保存的数组视图仍由调用方负责释放引用。

```sh
pnpm --filter @wevu/pixijs test:types
pnpm --filter @wevu/pixijs test
pnpm --filter @wevu/pixijs exec playwright install chromium
pnpm --filter @wevu/pixijs test:render
pnpm --filter wevu-vue-demo build -p weapp
```

像素检查使用 Chromium，不能替代微信宿主验收。在微信开发者工具中打开 `apps/wevu-vue-demo`，进入 `pages/api-demos/graphics/index`，点击图形或旋转按钮观察两个画布。
