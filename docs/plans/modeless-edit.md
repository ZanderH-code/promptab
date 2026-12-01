# 无模式编辑（方向 C）：数据形态与多阶段计划

目标：取消“按 E 进入编辑模式”。网站网格在桌面和手机上都直接操作：长按或拖动、右键菜单、顶部“移除 / 编辑”放置目标、拖到图标上合并成文件夹、实时让位、多选后一起拖动。每次改动都能撤销。每个拖动都有单次点按的替代路径（菜单里的“移动到…”，WCAG 2.5.7）。拖拽统一由一个状态机驱动，替换 `EditingShortcutGrid` 和 `DisplayDragGrid` 两套 @dnd-kit 实现。不做 Dock。

原型是一次性的，没有进仓库。截图和结论在本计划第一版的讨论里。

## 完成标准（每条都有对应的检查）

| 标准 | 检查 | 所在 PR |
|---|---|---|
| 手机上，网格首屏的网站数不少于非编辑时 | `e2e/modeless-phone.spec.ts`：390×844 下分别统计静止、菜单打开、拖动中三种状态视口内完整可见的 `.shortcut`，后两者都 ≥ 静止 | PR2、PR6 |
| 工具栏不遮挡组件 | 同一 spec：静止和菜单打开时，没有任何 `position: fixed` 元素与 `.clock`、`.search`、`.bookmarks` 相交。放置目标只在拖动中出现，这是有意的（见“决定”第 3 条） | PR3、PR6 |
| 拖拽不退化 | 现有 `desktop-drag*.spec.ts`、`drag-follow.spec.ts`、`mobile.spec.ts`、`bookmark-folders.spec.ts` 迁到新选择器后全部通过 | PR2 |
| 撤销不退化 | `desktop-drag-cancel.spec.ts` 的撤销用例，加上每种 Edit 各一个“操作 → 撤销 → 布局等于操作前”的 e2e | PR2–PR5 |
| 键盘编辑不退化 | `keyboard-drag.spec.ts`（来自 fix/nt-keyboard-focus）和 `m3b-groups.spec.ts` 的键盘用例，迁移后通过 | PR2、PR4 |
| 启动 JS ≤ 480,000 B，且增量 ≤ 19,800 B | `e2e/startup-performance.spec.ts -g "480 KB"`。基线见下 | 每个 PR |

**启动 JS 基线（已测量）**：main `73fd6c4` 为 **453,027 B**（raw）。其中 react-vendor 187,044，index 255,525，faviconQuality 7,968，theme-bootstrap 2,428。整个计划的上限是 **472,827 B**（453,027 + 19,800）。PR1 开工前在当时的 main 上重测一次，因为 fix/nt-keyboard-focus 等分支合入后基线会变。各 PR 的额度见每节的 perf 框，合计 ≤ 19,800。

测量方法：`vite build --outDir <scratch>` 后，用私有端口的 Playwright 配置跑 startup spec（4173 是共享端口，见 memory `promptab-e2e-shared-ports`）。

## 决定（数据形态之外的产品取舍）

1. **不改持久化 schema。** 文件夹仍是“第一组之外的组”。拖到图标上合并时，新建一个组，把两个网站放进去。新组追加在组列表末尾，所以新文件夹出现在文件夹区，而不是被合并图标原来的位置。要让文件夹和网站混排，就得改 profile schema，进而带来迁移、同步兼容旧版本，以及 AGENTS.md 规定的实时 eval。这些代价不值得为一个位置细节付。“分区”显示模式下，合并会新建一个分区。
2. **分组管理放进分组标题的菜单。** 右键、长按或 Shift+F10 打开，包含：重命名、上移、下移、A–Z、折叠/展开、删除、打开全部。添加分组、添加组件放进背景菜单。你上一轮没有回答这一条，我按推荐方案定了，可以推翻。
3. **放置目标在顶部，只在拖动中出现**（照 Launcher3）。“工具栏不遮挡组件”按静止状态理解。拖动中时钟变暗、被覆盖，不再接受其他理解。
4. **文件夹图标本身不能拖。** 现在也不能拖。调整文件夹顺序用文件夹菜单里的上移、下移。
5. **E 键取消。** 设置抽屉里的“编辑网站”按钮也删掉。`A`（添加）和 `Ctrl+Z`（撤销）不变。键盘帮助同步更新。

## 数据形态（architect）

### 涉及的系统

- `store.updateProfile` 负责撤销栈和撤销提示，保持不变。所有提交都走现有的 `onGroups(update)`，所以撤销天然覆盖每种改动。
- `bookmarks.groups[]` 是持久化形态，不变。
- `ShortcutGrid`、`BookmarkFolder`（文件夹对话框）、`App.tsx` 的菜单（`menuItems`）、`ShortcutLink` 的长按逻辑、`GroupMenuTrigger` 都会被改动。
- 启动包：现在的静态网格在启动包里，@dnd-kit 层在首次交互时懒加载。

### 两个候选形态

- **形态 A：状态放在 React 组件里。** 用 `useReducer` 放在 `ShortcutGrid` 中。问题是“移动到…”由 App 的菜单发起，要通过 props 穿过 App → ProfileWidgets → ShortcutGrid → BookmarkFolder 四层；放置目标栏也要往回传状态。现在的 `mnt:add-group` window 事件就是这类穿透的补丁。
- **形态 B：单一外部 store。** 纯 reducer 放在 `src/core/gesture/`，一个 zustand vanilla store 持有状态。网格、文件夹对话框、目标栏和 App 菜单都只做 `dispatch(event)` 和 `select(...)`。

**选 B。** 每份状态只有一个所有者（store），每件事只有一种做法（dispatch 事件），调用方只需要知道事件名。同一页上可能有多个网站组件，所以 gesture 里带 `grid` 字段，用来区分是哪个网格。

### 类型（`src/core/gesture/types.ts`，纯逻辑，受 ESLint 边界约束）

```ts
type SiteId = string & { readonly __brand: 'SiteId' }
type GroupId = string & { readonly __brand: 'GroupId' }
type GridId = string & { readonly __brand: 'GridId' }
type Point = { x: number; y: number }
type Input = 'mouse' | 'touch' | 'pen' | 'keyboard'

/** 插入点：组内某个网站之前，null 表示末尾。 */
type Slot = { group: GroupId; before: SiteId | null }

type Target =
  | { kind: 'slot'; slot: Slot }           // 重排，或跨组移动
  | { kind: 'merge'; onto: SiteId }        // 停在网站中心：新建文件夹
  | { kind: 'into'; group: GroupId }       // 文件夹图标或分组标题：放进去
  | { kind: 'remove' } | { kind: 'edit' }  // 顶部放置目标
  | { kind: 'none' }                       // 网格外：放下即取消

type Gesture =
  | { phase: 'idle' }
  | { phase: 'pressed'; grid: GridId; item: SiteId; input: Input; origin: Point }
  | { phase: 'held'; grid: GridId; item: SiteId; origin: Point }          // 触屏长按，菜单已开
  | { phase: 'dragging'; grid: GridId; carry: readonly SiteId[]; input: Input; pointer: Point
      target: Target; pending: { target: Target; since: number } | null } // 弹簧加载：pending 停留够久才变成 target
  | { phase: 'placing'; grid: GridId; carry: readonly SiteId[]; via: 'keyboard' | 'menu'; cursor: number }

type EditState = { gesture: Gesture; selection: ReadonlySet<SiteId> }

type Edit =
  | { kind: 'move'; ids: readonly SiteId[]; to: Slot }
  | { kind: 'merge'; ids: readonly SiteId[]; onto: SiteId; folder: { id: GroupId; name: string } }
  | { kind: 'into'; ids: readonly SiteId[]; group: GroupId }
  | { kind: 'remove'; ids: readonly SiteId[] }

type Effect =
  | { kind: 'commit'; edit: Edit }
  | { kind: 'menu'; item: SiteId; at: Point } | { kind: 'closeMenu' }
  | { kind: 'editor'; item: SiteId }
  | { kind: 'haptic'; at: 'pick' | 'merge' | 'drop' }
  | { kind: 'announce'; message: AnnounceKey }  // 读屏播报，沿用现有 en / zh-CN 文案

/** 渲染层在拖动开始时量一次；每次让位之后重新量。 */
type Layout = { cells: { site: SiteId; group: GroupId; rect: Rect }[]; folders: { group: GroupId; rect: Rect }[]
                headers: { group: GroupId; rect: Rect }[]; targets: { kind: 'remove' | 'edit'; rect: Rect }[]; dialog: Rect | null }
```

### 函数

```ts
step(state: EditState, event: GestureEvent, layout: Layout, now: number): [EditState, Effect[]]
resolveTarget(layout: Layout, point: Point, carry: readonly SiteId[]): Target   // 纯几何：中心 42% 半径算 merge，其余算 slot
placeableTargets(layout: Layout, carry: readonly SiteId[]): Target[]           // “移动到…”和键盘共用的候选列表
applyEdit(groups: Group[], edit: Edit): Group[]                                 // 复用 moveBookmarks；保证网站 id 集合不变（remove 除外）
```

`GestureEvent` 包括：`press`、`move`、`longPress`（450ms 计时器）、`dwell`（让位 140ms、合并 300ms）、`release`、`cancel`、`contextMenu`、`moveTo`（菜单发起）、`key`（Space、方向键、Enter、Esc、Tab）、`toggleSelect`、`clearSelection`。计时器由适配层负责，reducer 只认事件，所以纯函数可以用 fast-check 测。

### 不变量（写成属性测试）

- `applyEdit` 不丢网站、不复制网站：`move`、`merge`、`into` 前后 id 集合相等；`remove` 前后恰好少了 `ids`。
- `selection` 只含存在的网站。删除、撤销、同步导致网站消失时，按存在过滤，这一点沿用 EditingShortcutGrid 现在的做法。
- 任何阶段收到 `cancel` 都回到 `idle`，且不产生 `commit`。
- `placing` 的 `cursor` 永远落在 `placeableTargets` 的范围内。
- 触屏移动超过 10px 前一律不进 `dragging`；鼠标移动超过 6px 前一律不进 `dragging`。

### 文件归属

- `src/core/gesture/{types,step,resolveTarget,applyEdit}.ts`：纯逻辑。`moveBookmarks`、`reorderGroup`、`sortItemsByName` 从 `src/widgets/` 迁到这里。
- `src/widgets/gesture/store.ts`：zustand vanilla store。`dispatch` 先调 `step`，再执行 effects。`commit` 走 `onGroups`；`haptic` 调 `navigator.vibrate?.()` 并吞掉异常，不支持就静默。
- `src/widgets/gesture/useTileGesture.ts`：把 pointer 和 key 事件翻译成 GestureEvent，负责计时器、量 Layout、阻止触摸滚动（按住之后用非 passive 的 touchmove 调 preventDefault），以及把被按住的节点挪出重渲染范围（原型里已验证：触摸事件绑在原节点上）。
- `src/widgets/gesture/DragLayer.tsx`：拖动中的浮层、占位、目标栏，用 portal 渲染。

## PR 顺序与依赖

```
PR1 core/gesture 纯逻辑 ──► PR2 统一网格替换 DisplayDragGrid ──► PR3 放置目标 + 合并成文件夹
                                                               └─► PR4 菜单接管编辑动作 ──► PR5 多选 ──► PR6 删除编辑模式
（PR3 与 PR4 改同一个适配层和 App.tsx，按顺序合并：PR3 → PR4）
```

全部线性合并：PR1 → PR2 → PR3 → PR4 → PR5 → PR6。每个 PR 都从当时的 `origin/main` 拉分支。

用户已授权一路推进到发版（2026-12-01）。改交互的 PR2–PR6 在合并前做一轮独立代码审查（不同模型），并附两种视口的截图。

### 与在途分支的关系（2026-12-01 核对）

`fix/nt-keyboard-focus`、`t3/fix/nt-editing-groups`、`feat/nt-editor-preview` 的改动已随 #49 / #52 进入 main，且 main 上的版本更新（逐文件比对：分支独有的行为 main 都有，main 多出后续修正）。前置条件已满足，PR2 直接以 main 上的 `e2e/keyboard-drag.spec.ts`、`m3b-groups.spec.ts` 为回归门槛。`feat/icon-style` 已作为 #54 合入。`fix/core-hardening`、`fix/ui-correctness` 落后 main 24 个提交、12 天无活动，不在本计划关键路径上；本计划删除的文件若与它们冲突，由它们重新基于 main 时处理。

---|---|---|
| `fix/nt-keyboard-focus`（领先 main 1 个提交，落后 7 个） | `DisplayDragGrid.tsx`、`ShortcutGrid.tsx`、`App.tsx`、`FormDialog.tsx`、`e2e/keyboard-drag.spec.ts` | **PR2 之前合并**。它的 `keyboard-drag.spec.ts` 就是 PR2 的键盘回归门槛。PR2 会删掉 `DisplayDragGrid.tsx`，所以它晚于 PR2 合并只会冲突 |
| `feat/nt-editor-preview` | `ShortcutEditor.tsx`、`editor.css`、`App.tsx`（17 行）、`i18n/lazy.ts` | 与本计划独立。本计划不碰 `ShortcutEditor`。`App.tsx` 由后合并的一方 rebase；冲突只在 import 区和 `editing` 状态附近 |
| `fix/core-hardening`（落后 24 个） | `core/schema/profile.ts`、`WebsiteIcon.tsx`、`ShortcutEditor.tsx` 等 | 独立。本计划不改 schema，也不改 `WebsiteIcon`。PR1 往 `src/core/` 新增文件，属于不同文件 |
| `feat/icon-style` | — | 已作为 #54 合入 main，只剩分支名，不冲突 |
| `t3/fix/nt-editing-groups`（你没点名，但相关） | `EditingShortcutGrid.tsx`、`groupOrder.ts`、`m3b-groups.spec.ts` | **PR2 之前合并或关掉**。它的跨组插入位置和分组排序是 PR4 要保留的行为，它的测试是 PR4 的门槛。PR6 会删掉 `EditingShortcutGrid.tsx` |
| `fix/ui-correctness`（你没点名，落后 24 个） | `DisplayDragGrid.tsx`、`EditingShortcutGrid.tsx`、`SortableShortcut.tsx`、`ShortcutGrid.tsx` 等 40 个文件 | 需要你决定：PR2 之前合并，或者把它对这几个文件的改动丢掉（这些文件会被删除） |

---

## PR1 · `feat(core): gesture state machine for the website grid`

- [ ] 依赖：无（从 origin/main 拉分支）
- [ ] 改动文件：新增 `src/core/gesture/{types,step,resolveTarget,applyEdit}.ts` 及测试；把 `src/widgets/bookmarkGroups.ts`、`groupOrder.ts` 迁到 `src/core/gesture/` 并更新 import（现有调用方：`DisplayDragGrid`、`EditingShortcutGrid`、`App.tsx`）
- [ ] 做的一件事：上面的类型、`step`、`resolveTarget`、`placeableTargets`、`applyEdit`。没有界面
- [ ] 能看到的结果：没有用户可见的变化
- [ ] 单元：每个阶段迁移都有表驱动测试；fast-check 覆盖上面 5 条不变量
- [ ] 实时：不适用（没有界面）。`npm run check` 全绿
- [ ] 性能：启动 JS。新代码还没被启动路径引用，所以必须仍是 PR1 开工时重测的基线 ±0 B；超过基线即失败

## PR2 · `feat(grid): one state-machine drag layer replaces DisplayDragGrid` （需要审）

- [ ] 依赖：PR1
- [ ] 改动文件：`src/widgets/gesture/{store,useTileGesture,DragLayer}.ts(x)`（新增）、`ShortcutGrid.tsx`（删掉静态网格和拖拽层的切换逻辑：`swapTimer`、`beginDrag`、`focusTarget`）、`ShortcutGridContent.tsx`（`ShortcutLink` 的长按改为 dispatch）、`BookmarkFolder.tsx`（删掉 `openFolders` 重挂载补丁，对话框接入 store）、`src/styles/widgets.css`；删除 `DisplayDragGrid.tsx`；迁移 e2e 选择器
- [ ] 做的一件事：非编辑状态下的所有拖动改由状态机驱动，包括鼠标移动 6px 起拖；触屏长按 450ms 拾起并弹菜单，移动超过 10px 收起菜单开始拖动；实时让位；放进文件夹；从文件夹对话框拖出；键盘 Space 拾起、方向键移动、Space/Tab 放下、Esc 取消（进入 `placing` 阶段）。原来 dnd-kit 350ms 起拖、550ms 弹菜单冲突时，靠 MutationObserver 伪造 Esc 来补救，这个补丁随之删除。编辑模式（`EditingShortcutGrid`）暂时保留不动
- [ ] 能看到的结果：长按网站，图标抬起并弹菜单；继续移动，菜单收起，其他图标实时让位；放下后弹出撤销提示
- [ ] 单元：`useTileGesture` 用 testing-library 派发 pointer 事件，断言 dispatch 出的事件序列
- [ ] 实时（Playwright，1366×900 和 390×844 各跑一遍）：
  - [ ] `desktop-drag.spec.ts`、`desktop-drag-cancel.spec.ts`（含撤销）、`desktop-drag-touch.spec.ts`、`drag-follow.spec.ts`、`mobile.spec.ts`、`bookmark-folders.spec.ts`、`keyboard-drag.spec.ts` 全部通过，期望行为不改，只改选择器
  - [ ] 新增 `e2e/modeless-phone.spec.ts`：390×844、16 个网站，静止、菜单打开、拖动中三种状态的视口内完整可见网站数都 ≥ 静止
  - [ ] 触屏用 CDP `Input.dispatchTouchEvent`：按住 300ms 后移动 → 页面滚动，没有拾起；按住 500ms 不动 → 菜单出现；按住 500ms 后移动 40px → 菜单消失、`[data-dragging]` 出现
  - [ ] `npm run verify:ui` 截图人工看过：桌面、手机静止状态与 main 像素一致（`toHaveScreenshot` 基线不更新）
- [ ] 性能：启动 JS。状态机和适配层放进启动包，同时删掉静态/拖拽切换逻辑。**额度 ≤ +11,000 B**。超过就把 `DragLayer` 和 `resolveTarget` 改成在 `pressed` 时懒加载，再测。`drag-follow.spec.ts` 的跟手延迟阈值不放宽

## PR3 · `feat(grid): remove/edit drop targets and merge-into-folder` （需要审）

- [ ] 依赖：PR2
- [ ] 改动文件：`src/widgets/gesture/DragLayer.tsx`、`store.ts`（haptic effect）、`src/styles/widgets.css`、`src/i18n/{en,zh-CN}.ts`
- [ ] 做的一件事：拖动时顶部滑出“移除”“编辑”；停在网站中心 300ms 预览合并（放大并加光圈），放下即新建文件夹；拾起、合并、放下时触觉反馈
- [ ] 能看到的结果：拖到“移除”上，目标变红，放下后网站消失并弹出撤销提示；拖到另一个网站中心停住，两者合并成“新文件夹”，出现在文件夹区
- [ ] 单元：`applyEdit` 的 merge 和 remove 已在 PR1 覆盖；这里测 effect 执行：`navigator.vibrate` 缺失或抛异常时都不报错
- [ ] 实时（两种视口）：
  - [ ] 拖到移除 → 网站数减一 → 点撤销 → 布局与之前逐项相等
  - [ ] 拖到编辑 → 网站编辑对话框打开，焦点在名称输入框
  - [ ] 合并 → 多出一个组，含两个网站 → Ctrl+Z → 恢复
  - [ ] 静止和菜单打开状态下，没有 fixed 元素与 `.clock`、`.search`、`.bookmarks` 相交
  - [ ] `test:firefox` 跑一遍（`navigator.vibrate` 的行为在各浏览器不同）
- [ ] 性能：启动 JS，**额度 ≤ +3,000 B**

## PR4 · `feat(menus): site, group and background menus take over edit-mode actions` （需要审）

- [ ] 依赖：PR3
- [ ] 改动文件：`App.tsx`（`menuItems`；删掉 `moving` 移动对话框）、`ShortcutGridContent.tsx`（`GroupMenuTrigger` 菜单项）、`src/ui/ContextMenu.tsx`（危险项样式、分隔线）、`src/widgets/gesture/DragLayer.tsx`（`placing` 的插入标记和横幅）、i18n
- [ ] 做的一件事：
  - 网站菜单：新标签页打开、编辑、移动到…、移除
  - “移动到…”进入 `placing`：插入标记、文件夹、分组标题成为可点目标，点一下就放好，横幅上有“取消”，键盘方向键 + Enter 同样可用
  - 分组标题菜单：重命名、上移、下移、A–Z、折叠/展开、删除、打开全部
  - 背景菜单：添加网站、添加分组、添加组件、桌面设置
  - 删除旧的“重新排序”“管理分组”菜单项（它们会进入编辑模式）
- [ ] 能看到的结果：没有任何操作需要拖动，也没有任何操作需要先进入编辑模式
- [ ] 单元：`placeableTargets` 的顺序与视觉顺序一致；`menuItems` 对每种目标给出上面的列表
- [ ] 实时（两种视口）：
  - [ ] 只用点按（不拖）完成：重排一个网站、移进文件夹、移到另一组、删除；每一步之后撤销都能恢复
  - [ ] 只用键盘完成同样四件事（Shift+F10 → 方向键 → Enter）
  - [ ] `m3b-groups.spec.ts` 里的分组上移/下移/A–Z/重命名/删除改为通过标题菜单完成，断言不变
  - [ ] axe（`accessibility.spec.ts`）在菜单打开和 `placing` 状态下无新增违规
- [ ] 性能：启动 JS，**额度 ≤ +2,500 B**（菜单本身是懒加载的；删掉移动对话框会抵掉一部分）

## PR5 · `feat(grid): select several websites and move them together` （需要审）

- [ ] 依赖：PR4
- [ ] 改动文件：`src/widgets/gesture/{store,useTileGesture,DragLayer}`、`App.tsx`（菜单“选择”项）、`widgets.css`、i18n
- [ ] 做的一件事：菜单“选择（可多选）”；桌面 Shift/Ctrl/⌘+点击；有选中项时轻点切换选中；拖动任何一个已选中的网站，就带上全部（显示数量角标）；移除、合并、“移动到…”都作用于整组；Esc 或点空白处清空选择
- [ ] 能看到的结果：方向 C 原型里的多选流程
- [ ] 单元：选择项在同步或撤销后被过滤；`carry` 的顺序等于视觉顺序
- [ ] 实时（两种视口）：
  - [ ] 选 3 个 → 拖到另一组 → 3 个都在新组，顺序保持 → 撤销一次即全部恢复
  - [ ] 选 2 个 → 拖到“移除” → 撤销提示 → 撤销
  - [ ] 只用键盘完成多选移动
- [ ] 性能：启动 JS，**额度 ≤ +1,500 B**

## PR6 · `feat: remove edit mode` （需要审）

- [ ] 依赖：PR5
- [ ] 改动文件：删除 `EditingShortcutGrid.tsx`、`SortableShortcut.tsx`；从 `package.json` 移除 `@dnd-kit/*` 三个依赖；`App.tsx`（删除 `editMode`、`.edit-toolbar`、E 键、`mnt:add-group` 事件）；`ProfileWidgets.tsx`（删除 `editing` prop 和 `data-edit-mode`）；`ShortcutGrid.tsx`（删除编辑控件）；`SettingsDrawer`、`rows/shortcuts.tsx`、`rows/shared.tsx`（删除“编辑网站”按钮）；`KeyboardHelp.tsx`；`widgets.css`、`layout.css` 里所有 `[data-edit-mode]` 规则；i18n 里不再使用的键；`docs/features.md`、`docs/mobile.md`、`docs/accessibility.md`；`e2e/m3b-edit-mode.spec.ts` 改写为“E 键不再有任何效果”
- [ ] 做的一件事：删除编辑模式
- [ ] 能看到的结果：没有“完成”按钮，也没有工具栏
- [ ] 单元：`App.keydown.test.tsx` 断言 E 键无效果；`rg "editMode|data-edit-mode|@dnd-kit|EditingShortcutGrid" src e2e` 为空
- [ ] 实时：
  - [ ] PR2–PR5 的全部 e2e 再跑一遍，加上完整的 `npm run test:e2e` 和 `npm run test:firefox`
  - [ ] `modeless-phone.spec.ts` 通过（首屏网站数、无遮挡）
  - [ ] `npm run verify:ui` 的四张截图人工看过
- [ ] 性能：启动 JS 必须 ≤ PR5 合并后的数值（删除只会减少），且整体 ≤ 472,827 B。若首次测量超出，这个 PR 不合并

## 还没有证明的事

- 状态机和适配层合起来能否控制在 11,000 B 以内。这是估计，PR2 会实测；超了就走懒加载的退路。
- iOS Safari 上长按会触发系统的文字选择和放大镜。原型只在 Chromium 和 Firefox 上验证过。PR2 的实时框里需要你或者一台真机确认。
- `navigator.vibrate` 在 iOS 上不存在（静默即可），在 Chrome 桌面版上是空操作。是否真的震动，只能在 Android 真机上感受。
