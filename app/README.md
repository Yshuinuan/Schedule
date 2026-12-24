# 日程记录 · 应用工程

[项目首页](../README.md) · [更新日志](../CHANGELOG.md)

Windows 桌面应用使用 Electron、Vue、Pinia 和 TypeScript。主进程管理 SQLite、资源文件、计时和 AI 请求，渲染进程通过预加载桥调用业务接口。

## 当前实现

- 新手引导与离线手册位于 `src/renderer/guide/`。首次使用标记只保存在本机，示例练习没有业务写入。文章、关键词和配图对应关系见 `topics.ts`。
- 更新教程截图时，在本目录先执行 `npm run build`，然后执行 `npx --no-install electron scripts/guide-shots.cjs`。脚本在临时用户目录中创建虚构资料，通过界面自动标注和截图，覆盖 `src/renderer/guide/shots/` 下的同名图片。检查截图后重新构建。无需真实密钥或课表。

- 白板山景由 `src/renderer/components/BoardLandscape.vue` 绘制。`src/renderer/lib/shanghaiSky.ts` 按上海时间计算日照和月相，`landscape.ts` 负责山脊遮挡与日月轨迹。
- `TaskMenu.vue` 与 `TaskDetailPanel.vue` 分别负责任务选项和单项编辑。`src/renderer/lib/timeAxis.ts` 负责日历时间轴映射。
- `src/main/services/ai/deepseekCalls.ts` 统一解析原生和 DSML 工具调用。修改工具时需同步检查请求名称映射和确认流程。
- SQLite 当前版本为 v18。迁移 `0018_ai_message_actions.sql` 给 `ai_message` 增加 `actions`（助手消息的系统事实标记：`plan`/`query`/`none`，由主进程按本轮实际发生的事写入，不依赖模型措辞）。迁移 `0017_task_due_time.sql` 为任务增加可选本地截止时刻。迁移 `0016_courses.sql` 保存教学周、教师和地点。[课程导入](../03·系统与功能设计/课程与课表导入.md)使用 `courseVision.ts` 识别、`shared/courses.ts` 校验并换算日期、`courseService.ts` 批量写入。迁移 `0015_points_and_decor.sql` 增加时间点标记，放宽装饰边界约束。升级前的数据库备份位于 `db/backups/`。

## 环境要求（实测）

| 工具 | 版本 |
|---|---|
| Node.js | v24.21.0（jsdom 要求 ≥24.15.0，见 `package.json` 的 `engines`） |
| npm | 11.19.0 |
| Windows | Windows x64（打包目标） |

```bash
cd app
npm ci          # 从 package-lock.json 复现依赖
```

## 脚本

从 `app/` 执行：

| 脚本 | 作用 |
|---|---|
| `npm run dev` | electron-vite 开发模式，起 Vite 开发服务器 + Electron 窗口（热更新） |
| `npm run typecheck` | 主进程/preload/共享层用 `tsc`、渲染器用 `vue-tsc`，均为 strict 0 error |
| `npm run lint` | ESLint flat config（`eslint.config.mjs`） |
| `npm run test` | Vitest，用例在 `tests/**/*.test.ts`（jsdom 环境，P2 的组件测试可直接用） |
| `npm run build` | 产出 `out/main`、`out/preload`、`out/renderer` 三份构建产物 |
| `npm run dist:win` | 先 `electron-vite build`，再用 electron-builder 打 NSIS x64 安装包到 `release/` |
| `npm run preview` | 用构建产物启动（等价于打包后的运行形态，便于验证单实例/加载路径） |

## 目录约定

```
app/
  electron.vite.config.ts      # main / preload / renderer 三段构建配置
  electron-builder.yml         # NSIS x64 打包配置（appId、productName、artifactName）
  vitest.config.mts            # Vitest 配置（jsdom + Vue 插件；用 .mts 以 ESM 加载）
  tsconfig.base.json           # 公共 compilerOptions（strict）
  tsconfig.node.json           # main + preload + shared + tests/main
  tsconfig.web.json            # renderer + shared + preload 类型声明 + tests/renderer
  src/
    main/                      # 宿主进程：生命周期、IPC、数据库与业务服务
      index.ts                 # 入口：单实例锁 → bootstrap
      lifecycle/
        index.ts               # 启动编排：second-instance、whenReady、退出钩子
        window.ts              # 主窗口创建 / 激活（安全 webPreferences）
        steps/index.ts         # 启动步骤数组（含数据库初始化）
        steps/dirs.ts          # userData 下建 db/ assets/ staging/ logs/
      ipc/
        router.ts              # registerHandler：校验 + 信任窗口 + 异常包装
        handlers/index.ts      # handler 登记点
    preload/
      index.ts                 # contextBridge 逐项暴露 window.api（无业务逻辑）
      index.d.ts               # window.api 的 TypeScript 声明
    renderer/                  # Vue 3 渲染器
      index.html
      main.ts                  # createApp + Pinia
      App.vue                  # 应用外壳与全局交互
    shared/                    # 主进程与渲染器共享：契约与纯函数（唯一写者为 P0）
      api.ts                   # AppApi / DTO / AppError / Result（签名字节级固定）
      channels.ts              # IPC 通道名「域.动作」，与 AppApi 一一对应
      date.ts                  # Day 纯函数：isValidDay / todayOf / addDays（本地日期）
      validation.ts            # 统一入参校验入口（Zod）与 AppError 工具
  tests/                       # Vitest 用例（smoke + 后续 P1/P2 用例）
  out/                         # 构建产物（git 忽略）
  release/                     # 安装包产物（git 忽略）
```

## 数据位置

运行期数据在 Electron `userData` 下（产品名 `日程记录`），由宿主启动时创建：

```
%APPDATA%\日程记录\
  db\app.db               # SQLite 主库（WAL，阶段 1 起）
  db\backups\app-*.db     # 迁移前 SQLite 一致性备份（UTC 时间戳）
  assets\                 # 文件副本（P4）
  staging\                # 导入/提取临时区
  logs\                   # 诊断日志（只记关联 ID、阶段、错误码、耗时）
```

安装目录只放程序；数据库、资源、日志、开发临时库与正式库分开。

## 数据库与迁移（阶段 1）

- **连接**：主进程单写连接 `src/main/db/connection.ts`，打开即置 `foreign_keys=ON`、
  `journal_mode=WAL`、`synchronous=FULL`、`busy_timeout=5000`。写命令用
  `BEGIN IMMEDIATE` 短事务；锁超时映射为 `BUSY`（`retryable: true`），busy_timeout
  之外不重试。SQL、文件 IO、时钟分别封装。
- **编号迁移**：SQL 唯一真源在 `app/migrations/*.sql`（当前 0001–0018，schema v18）。
  迁移文件一经交付只读，结构调整必须新增 `NNNN_name.sql`。构建时用 Vite `?raw` +
  `import.meta.glob` 把源文本内联进 main bundle，打包后的 asar 里同样可用；checksum 按
  内联源文本（sha256，CRLF 归一化）计算，不按构建产物计算。
- **备份与登记**：迁移前用 SQLite 一致性备份接口 `db.backup()` 生成
  `db/backups/app-<UTC>.db`（不复制运行中的主文件）；`schema_migration(version,
  checksum, applied_at)` 逐版本在事务内登记，失败回滚并停止启动业务。
- **版本守护**：库版本高于程序、已登记迁移 checksum 变化、已登记迁移文件缺失 → 拒绝启动；
  启动失败弹窗显示错误码 `IO_FAILED`、数据库绝对路径与可展示原因，可「重试 / 退出」，
  不删库、不建空库覆盖。
- **领域服务与 IPC**：`src/main/services/{clock,itemService,boardService}.ts`；
  `src/main/ipc/handlers/**` 用 Zod schema 校验入参，错误统一包装成 `Result<T>`，
  覆盖 `app.today`、`item.createPlainNote`、`item.listTray`、`board.get/place/move/remove`。
- **集成测试**：`app/tests/main/**` 在系统临时目录建真实 SQLite 库，覆盖迁移幂等、
  外键、FTS5 探针、事务回滚、迁移失败回滚与备份可读、版本/checksum 守护、坐标夹紧、
  同日去重、版本冲突、收纳入框、查询计划命中索引、BUSY 映射、重启可读、启动步骤。
  不在项目目录留 `*.db`。

## IPC 契约与各阶段实现记录

以下保留各阶段的开发说明。最新接口以 [共享类型](src/shared/api.ts) 和 [通道定义](src/shared/channels.ts) 为准。

- **`src/shared/api.ts`**：唯一契约源。`AppApi` 的 `app.today / item.* / board.*` 签名与
  `ItemDto`、`BoardCardDto`、`BoardSnapshotDto`、`AppError`、`Result<T>` 由任务书固定，
  不得单方面改字段。
- **`BoardSnapshotDto.items`**（P0b 增补、P0e 收紧）：与 `cards` **同序**、按 `itemId` **去重**，
  **只含当日板上卡片对应的事项**（不含未上板事项）。`cards` 只回坐标，事项正文由 `items`
  一次带回，刷新或切日回看时板上便签无需逐条再查。P0e 起元素类型为 `BoardItemDto`
  （`ItemDto` + 按日生效状态），**必须带按日状态**：`statusOnDay` = 该日生效状态（历史板要显示
  「当天那次完成」，不是「现在已完成」）；`statusChangeDay` = 决定该状态那条变更发生在哪一天
  （允许补记历史，从未变更为 `null`）。`board.get` 若只回「当前状态」即视为契约违规。
- **独立任务契约（P0c 增补）**：新增 `CreateTaskInput { title; bodyMd?; dueDay?; priority?;
  estimateMin? }` 与通道 `item.createTask`（`AppApi.item.createTask` → `Result<ItemDto>`）。
  `ItemDto.priority` 取值为 `0 = 未设置、1 = 低、2 = 中、3 = 高`（D-010）；`ItemDto.estimateMin`
  为预计工作量（整数分钟，`null` = 未设置）。契约与通道由 P0c 交付，业务实现由 P1b 在
  `item.createTask` 中补齐，P2c 消费。
- **状态与执行记录契约（P0e 增补）**：`item.transition({ itemId, target, effectiveDay,
  expectedVersion, reason? })` → `TransitionResult { item, change: TaskChangeDto }`；
  `item.record({ itemId, workDay, minutes?, activity?, outcome?, difficulty?, nextStep? })`
  → `RecordResult { workLog: WorkLogDto, totals: WorkTotalsDto }`；`item.detail(itemId)` →
  `ItemDetailDto { item, changes, workLogs, totals }`（`changes` 按 effectiveDay, seq 升序，
  `workLogs` 按 workDay, createdAt 升序）。
  业务含义：`task_change` 是不可变的状态变更流水（支持补记历史，撤销用 `reversesId`
  指回被撤销那条）；`work_log` 是一条执行记录（实际投入分钟 + 成果 / 困难 / 下一步）。
  **`WorkLogInput.minutes` 与 `WorkLogDto.minutes` 中 `null` = 未填、`0` = 填了零分钟，
  读模型必须能区分（数据库规范要求），不得把未填归一成 0。**
  `target` 直接用 `TaskStatus` 联合类型，`pending` 即「撤销完成 / 撤销取消」，
  没有独立的 `undo` 枚举。由 P1d 实现、P2e 消费。
- **期限编辑与已安排时长契约（P0ac 增补，验收修复 B）**：
  - `item.updateContent({ itemId, title, bodyMd, expectedVersion })` 只更新名称、正文和版本。普通便签只更新正文，归档只读。
  - `series.updateTaskRule({ seriesId, rule, expectedVersion })` 在事务中增减重复任务卡，返回首个有效日期。重复日程不使用该命令。
  - `item.updateDeadline({ itemId, dueDay: Day | null, expectedVersion })` → `ItemDto`：
    `dueDay = null` = 清除期限；**只改 `due_day` 并 `version + 1`**，不动状态 / 归档 / 排期
    （board_card、plan_block、series 保持原样）；允许补记过去日期（合法本地日期即可）；
    非法日期 → `INVALID_INPUT`，版本不符 → `STALE_VERSION`。
  - `ItemDetailDto` 增 `plannedBlocks: PlanBlockDto[]`（该事项的弹性块，按 `startLocal` 升序，同时刻按 id）。
  - `WorkTotalsDto` 增 `plannedMin: number`：**已安排弹性块时长合计（分钟），不含实际投入**；
    块增删只影响 `plannedMin`，**`actualMin` 不受影响**（两个口径独立，UI 不要混用）。
    由 P1x 实现、P2v 消费。
- **联建便签与卡片缩放契约（P0ad 增补，验收修复 C）**：
  - 固定日程联建便签（R23）——新增 `event` 域三条命令：
    `event.linkedNotes({ eventId })` → `LinkedNotesDto { eventId, notes: ItemDto[] }`（`notes` 按创建时间升序，同时刻按 id）；
    `event.createLinkedNote(CreateLinkedNoteInput)`：`kind` **只允许 `plain` / `task`**（`task` 必填 `title` 1–200，`plain` 忽略），
    新便签**收入便签框**（不自动上板，由用户决定放到哪天）；
    `event.unlinkNote({ eventId, itemId })`：**只解除关联、不删便签**（R23：删除仅解除联系、保留便签），未关联时幂等成功。
  - **删日程不做级联删除联建便签**：服务端在 `calendar.deleteEvent` 时不删除便签；UI 删除前先 `event.linkedNotes` 查数量并提示。
  - `board.resizeCard({ cardId, w, h, expectedVersion })` → `BoardCardDto`：**只改 `w`/`h` 并 `version + 1`**，
    `x`/`y` 与卡的目标（`itemId`/`docId`）不变；`w`/`h ∈ (0, 1]`，超出夹紧到板内（卡边不出板）；事项卡与文档卡都适用。
    由 P1z 实现、P2w 消费。
- **分区与预设契约（P0ae 增补，验收修复 D1）**：
  - 类型：`ZoneDto { id, day, name, color, x, y, w, h, zOrder }`（相对画布 [0,1]）、
    `ZoneInput { name, color, x, y, w, h }`（预设里的分区，无 id/day/zOrder）、
    `ZonePresetDto { id, name, zones: ZoneInput[], createdAt }`、`AppSettingsDto { defaultPresetId }`。
  - 命令（8 条）：
    - `zone.list({ day })` → `ZoneDto[]`（按 `zOrder, id` 升序）；
    - `zone.replaceDay({ day, zones })` → `ZoneDto[]`（**整天整体替换**，空数组 = 无分区；全部重新生成 id，zOrder 按传入顺序重排）；
    - `preset.list()` → `ZonePresetDto[]`（按 `name` 升序）；
    - `preset.save({ name, zones })` → `ZonePresetDto`：**同名覆盖**（以 `name` 为唯一键，存在则整体替换 `zones` 并保留原 id/createdAt；不存在则新建）；
    - `preset.remove({ id })`：若它是默认预设，**同时清空默认**；不存在幂等成功；
    - `preset.applyToDay({ presetId, day })` → `ZoneDto[]`：把预设复制成该日 `zone` 行；`presetId = null` = 清空该日分区；
    - `settings.get()` → `AppSettingsDto`；`settings.setDefaultPreset({ presetId })`（`null` = 清除默认；不存在 id → `INVALID_INPUT`）。
  - **四条边界**：
    1. **分区按日独立**：`zone` 行带 `day`，只影响所选日期；
    2. **预设只存分区属性**（数量/名称/颜色/位置/尺寸/层级），**不含便签、装饰与日程**；
    3. **应用预设只替换该日分区**：其它日期、便签位置、日程、卡片都不动；
    4. **默认预设只决定「尚未建立的白板」初始化**：不回溯修改历史板。
    由 P1y 实现、P2x 消费。
- **装饰与图片协议（P0af 增补，验收修复 D2）**：
  - 类型：`DecorEntryDto { decorId, assetId, url, x, y, w, h, zOrder }`（`url = 'asset://<storage_key>'`）、
    `DecorInput { decorId, assetId, x, y, w, h }`、`PickedImageDto { assetId, storageKey, url, width, height }`。
  - 命令（3 条）：`decor.list({ day })` 读 `effective_day <= day` 的**最近一版**（无版本 → 空数组）；
    `decor.pickImage()` 主进程弹图片选择器 → 流式复制 + sha256 去重进 `assets/`，
    **只建/复用 `asset`、不建 resource 行**（装饰图片不进资源库列表），返回 `PickedImageDto`；
    `decor.saveToday({ entries })` 只在**今天**写一版完整清单（空数组 = 今天起无装饰，覆盖今天版本）。
  - **三条边界**：① 装饰**跨日期共享**——编辑只写「今天」版本，历史板读各自生效的旧版；
    ② 删除装饰只移除该日版本中的条目，**不动 `asset`**（可能被资源或其它版本引用）；
    ③ `pickImage` 不创建 resource 行。
  - **`asset://` 协议（主进程，渲染器显示库内图片副本的唯一通道）**：
    在 app ready **之前**把 `asset` 注册为 privileged scheme（`standard: true, secure: true, supportFetchAPI: true`），
    ready 后 `protocol.handle('asset', …)`。**只允许**读 `userData/assets/<storage_key>`，其中 storage_key 必须是
    「64 位 sha256 + 图片扩展名（png/jpg/jpeg/webp/gif）」；拒绝 `..`、绝对路径/子路径、查询串/片段、凭据/端口、
    非图片扩展名，并用 `realpath` 校验最终路径仍在 assets 内（防符号链接逃逸）；**不允许 `file://`**。
    安全拒绝用例（已单测）：`asset://../db/app.db`、`asset:///etc/passwd`、`asset://x.exe` 均被拒（400/404，不返回内容）。
    由 P1y2 实现数据层（`decor.*`）、P2x 消费；协议模块在本契约交付时已落地并接线。
- **便签本契约（P0f 增补）**：新增 `book` 域五条命令——
  `book.create(CreateBookInput) → BookSummaryDto`（标题 trim 1–200，可选正文 / 截止 / 优先级，
  可带 `children: string[]` 快速列表，上限 50 项逐项 trim 非空）、`book.addChild({ bookId, title }) →
  ItemDto`、`book.listTray() → BookSummaryDto[]`（**无参数**：本不按日，不要为对称塞 `day`）、
  `book.detail(bookId) → BookDetailDto { book, children }`、`book.confirmDone(ConfirmBookDoneInput)
  → BookSummaryDto`。
  `BookDetailDto.children` 是 `ItemDto[]`，**按 `childOrder, id` 升序**——本内叠放顺序与点标题
  翻页都依赖它，读模型不要重排。
  `BookSummaryDto` 计数口径：`childCount` = 全部子任务（含已取消）；`doneCount` =
  `status === 'done'`；`cancelledCount` 单独计数；**`remainingCount` = `pending` + `in_progress`
  （不含 `cancelled` 与 `done`）**。`estimateMinTotal` = 子任务预计之和，**全部未设预计时为 `null`
  而不是 0**；`actualMinTotal` = 子任务实际投入之和，必须**先按子任务聚合 `work_log` 再求和**
  （不得多表 join 直接 `SUM`，否则分钟被重复累加）。
  `ConfirmBookDoneInput.confirmedRemaining` = 用户在确认框里看到的「仍需执行数」（即当时的
  `remainingCount`）；服务端重算与它不一致 → `STALE_VERSION`，用于拦住「看到 2 项未完成、
  实际已变 0 项」的陈旧确认。`BookDetailDto.book` 同样带 `remainingCount`，确认框展示与
  对账都用它。由 P1e 实现、P2f 消费。
- **`BoardItemDto.parentTitle`**（P0f 增补）：仅 `kind === 'child'` 有值，= 所属便签本的名字
  （`board.get` 读模型填充）；其它情况一律 `null`。
- **重复任务契约（P0g 增补）**：新增 `series` 域两条命令——
  `series.create(CreateRepeatInput) → SeriesDto`（`title` trim 1–200，可选正文 / 优先级 / 预计，
  `rule: RepeatRuleDto`）、`series.skip({ seriesId, originDay }) → void`（删除该次实例并保留
  屏蔽键，避免再生成；`originDay` 是该次实例的原始日期，不是「今天」）。
  `RepeatRuleDto` 校验口径：`intervalN` 必须是 `>= 1` 的整数；`untilDay` 非 null 时必须
  `>= startDay`；**`weekdays` 仅在 `frequency === 'weekly'` 时有效**——至少 1 个、去重、严格升序，
  **取值 `0 = 周日`、`1 = 周一` … `6 = 周六`（不是 1 = 周日，注意别错一周）**；
  `frequency === 'daily'` 时 `weekdays` 必须为空数组。以上是契约口径，p1f 在数据层做严格校验。
  `BoardItemDto.repeatLabel` = 该实例的规则标签，仅 `kind === 'repeat'` 有值，其它 `null`。
  **`ruleLabel` / `repeatLabel` 的唯一来源是 `src/shared/repeat.ts` 的纯函数
  `formatRepeatRule(rule)`**（P0g 决定放在 shared）：p1f 在数据层算实例标签、p2g 在新建面板预览
  标签都调它，避免「预览」和「板上」不一致；输出「每日」「每 2 天」「每周一」「每周一、三」
  （weekly 且 `intervalN > 1` 时为「每 2 周的周一、周三」），无法解释的规则统一输出「自定义」。
  **标签里的星期按「周一→周日」显示（D-018）**：如 `weekdays: [0, 6]` 显示「每周六、日」，
  与新建面板的星期按钮顺序一致；`weekdays` 的存储与校验仍是数值升序（0=周日在前），不要改存储顺序。
  由 P1f 实现、P2g 消费。
- **`ItemDto.seriesId`**（P0h 补丁）：仅 `kind === 'repeat'` 有值，= 所属重复规则 `series.id`；
  其它情况 `null`。`BoardItemDto extends ItemDto`，所以 `board.get` 与 `item.detail` 的返回自动带上；
  p2g 用详情里的 `seriesId` + 该次实例的 `originDay` 调 `series.skip`。注意重复实例的
  `parent_id` 必须为 `null`（`0001_init.sql` 的 CHECK 约束），**不要复用 `parent_id` 存 seriesId**。
- **跨日整理与归档入口契约（P0i 增补）**：
  - `ItemDto.returnedFromDay`（`Day | null`）：跨日整理把**未完成独立任务**放回便签框时，记录它
    「原来所在的那一天」。两个易误会点：① 它是**来源日**，不是「该做日」，也**不表示今天要重做**；
    ② **只有独立任务（`kind==='task'`）可能有值**，普通便签 / 子任务 / 重复实例恒为 `null`；
    未整理过为 `null`。真实写入（整理）由 P1g 实现。
  - `ArchivedItemsDto { items, books }` + `item.listArchived()`（**无参数**）：归档入口只读。
    `items` = `archived=true` 的独立事项（`kind` 为 `'task'` 或 `'plain'`）；`books` = `archived=true`
    的便签本。两者排序：**按 `version` 倒序、同 `version` 按 `id` 倒序**（库中暂无 `archived_at`，
    暂以「近期更新/归档在前」的约定近似；以后加时间列须走迁移并报总控）。
    本轮不做恢复/取消归档命令（记 Q20），由 P1g 实现、P2h 消费。
- **归档恢复与删除契约（P0l 增补）**（回答三件事：谁能恢复 / 恢复后状态怎么变 / 删除范围到哪）：
  - `item.restore({ itemId, expectedVersion })` → `RestoreResult { item, change: TaskChangeDto | null }`。
    **仅 `archived=true` 的事项可恢复**（活动项 → `INVALID_INPUT`，不静默成功）；成功后 `archived=0`。
    **若 `status` 为 `'done'` 或 `'cancelled'`，同时写一条状态变更回 `'pending'`**
    （`effectiveDay = 今天`、`reason = '从归档恢复'`、`reversesId = null`），并通过 `change` 带回；
    未改状态时 `change = null`。`work_log` 与既有状态变更历史**全部保留**，恢复不删任何记录。
    版本不符 → `STALE_VERSION`。
  - `item.delete({ itemId, expectedVersion })` → `void`。**仅 `archived=true` 的事项可删除**——
    活动项不给删（`INVALID_INPUT`），这是防误删的最后一道闸，界面只能对归档项显示删除入口。
  - **永久删除、不可撤销、无回收站**：级联删除该事项的 `board_card`（所有日期）、`task_change`、
    `work_log`；`kind='book'` 时连带其全部子任务（及其卡片与记录）。版本不符 → `STALE_VERSION`。
    本轮不做批量恢复/批量删除。由 P1h 实现、P2i 消费。
- **日历区间与固定日程契约（P0n 增补，阶段 3 波 1）**：
  - `calendar.range({ startDay, endDay })` → `CalendarRangeDto { startDay, endDay, events, deadlines, blocks }`。
    **区间两端都含**：`startDay` 与 `endDay` 均包含（查询语义等价 `[startDay, endDay + 1 天)`）。
  - `FixedEventDto`：单次固定日程（重复日程实例由波 2 物化后同 DTO 返回）。**全天日程
    `allDay=true` 时 `startLocal/endLocal` 必须为 `null`**；非全天必填，本地
    `YYYY-MM-DDTHH:mm`，半开区间，`endLocal > startLocal`。`seriesId` 单次为 null，重复实例为 series.id；
    `originDay` 是生成键里的原发生日（单次 = eventDay）。
  - `DeadlineDto`：只是 `item.due_day` 的**投影**（截止提醒），**不占时间轴、不参与空闲时间计算**；
    `statusOnDay` 沿用 `board.get` 的按日折叠口径，用于日历划线。
  - `calendar.saveEvent(SaveEventInput)`：新建/修改/改期共用（单次改期保留 id）；省略 `id` = 新建，
    带 `id` 时 `expectedVersion` 必填（不符 → `STALE_VERSION`）。
    `calendar.deleteEvent({ id, expectedVersion })` → `void`。
  - 重复日程物化留到阶段 3 波 3，本契约不含。由 P1i 实现、P2j 消费。
- **弹性时间块与冲突契约（P0o 增补，阶段 3 波 2）**：
  - `PlanBlockDto { id, itemId, startLocal, endLocal, version }`：把一个任务安排成一段可执行时间，
    同一任务可有多段、可跨日。`CalendarRangeDto.blocks` 返回区间内的块（按 `startLocal, id` 升序，
    跨日块按与区间的交集出现）。
  - `block.save(SaveBlockInput)` → `SaveBlockResult { block, overlaps }`；
    `block.delete({ id, expectedVersion })` → `void`（只删块，不动任务本身）。
  - **五条边界（实现与测试依据）**：
    1. **只有 `task` / `child` / `repeat` 可排期**；`plain` / `book` 排期 → `INVALID_INPUT`；
    2. `endLocal > startLocal`，**允许跨到次日**（跨午夜）；
    3. **交集为正长度才算重叠**：端点相接（一方 `endLocal == 另一方 startLocal`）**不算**重叠；
    4. **冲突不阻止保存**：保存仍成功，重叠只在 `SaveBlockResult.overlaps` 上报
       （`BlockOverlapDto.kind` 区分 `'event'` 固定日程 / `'block'` 其它弹性块，并带交集区间）；
    5. **修改块不改变任务内容与完成状态**（R04）：不动 `title/bodyMd/status/archived`。
  - `id` 省略 = 新建；带 `id` 时 `expectedVersion` 必填（不符 → `STALE_VERSION`）。
    由 P1k 实现、P2k 消费；空闲时间计算留到波 3。
- **可排期候选与重复日程契约（P0p 增补，阶段 3 波 3）**：
  - `calendar.candidates()`（无参）→ `SchedulableItemDto[]`：**全库未归档可排期项**——所有
    `kind` 为 `task` / `child` / `repeat` 且 `archived=false` 的事项，**不受「今天板上」限制**
    （跨日期、跨板面都能选到）。排序：按 `kind`（task → child → repeat）、`title` 升序。
    `SchedulableItemDto { id, kind, title, parentTitle, status, archived }`，其中 `archived` 恒 false
    （归档项不可排期），保留字段便于 UI 分组；子任务 `title` 用子标题、`parentTitle` 为所属本名。
  - `series.createEvent(CreateEventSeriesInput)` → `SeriesDto`（`SeriesDto.kind` 从 `'task'` 放宽为
    `'task' | 'event'`；既有重复任务调用方仍按 `'task'` 使用，类型不受影响）。
    `CreateEventSeriesInput { title, description?, allDay, startLocalTime?, endLocalTime?, rule }`：
    **与重复任务共用 `RepeatRuleDto` 与 `formatRepeatRule`**（规则标签唯一来源，不要另写一套）。
    边界：`allDay=true` 时 `startLocalTime/endLocalTime` 必须为空；非全天必填，仅时刻 `'HH:mm'`，
    且 `endLocalTime > startLocalTime`（**同日**）；**本轮不支持跨午夜的重复日程**。
    重复日程物化由 P1l 实现、P2l 消费。
- **白板文档与共享正文契约（P0q 增补，阶段 4 波 1）**：
  - **`BoardCardDto.itemId` 变为 `string | null`，新增 `docId: string | null`；一张卡的目标
    「事项 **或** 文档，恰一非空」**（与数据库 `board_card` CHECK 同）：事项卡 `itemId` 非空、
    文档卡 `docId` 非空。`BoardSnapshotDto.items` 只含**事项卡**对应事项（文档卡不在 items 里，
    正文用 `document.detail` 读）。
  - `DocumentDto { id, homeDay, title, bodyMd, version, archived }`；`DocumentDetailDto { doc, revisions }`
    （`revisions` 按 version 倒序）。四条边界：
    1. 一张卡的目标**恰一非空**（`itemId` 与 `docId`）；
    2. **正文只保存 Markdown 源文**（`bodyMd` 是唯一真源，渲染在渲染器，主进程不存 HTML）；
    3. **未归档文档只能在所属白板读写/放置**（`homeDay` = 该板日，`archived=false`）；
       归档（`archived=true`，存入资源库）后才能跨日/跨卡引用；
    4. **归档不删除原卡**（R26）：`document.archive` 只置 `archived=1`，原白板卡原位保留。
  - `document.create(SaveDocumentInput)`：新建文档（**不建卡**；卡由 `board.placeDocument` 建）；
    `document.save`：带 `id` + `expectedVersion` 保存新版本（旧版本进 `revisions` 历史）；
    `document.detail(docId)`；`document.archive({ id, expectedVersion })`。
  - `board.placeDocument({ day, docId, x, y, w, h })`：在指定日放文档卡（`itemId=null`、`docId=docId`）；
    未归档文档只能放其 `homeDay` 那块板，归档后可跨日引用；同日同文档重复摆放幂等返回原卡。
  - `board.removeDocument({ day, docId })`（P0r 补丁）：从该日白板移除那张**文档卡**——
    **只移除该日的卡，文档本身与版本历史不动**（R26：移除引用不删原文），归档文档被移除后仍可从资源库引用；
    该日没有这张卡时**幂等成功**（与 `board.remove` 的事项语义一致）。不删文档（删除共享正文属后续「删除影响核对」）。
    由 P1m 实现、P2m 消费。
- **资源导入与资源库契约（P0s 增补，阶段 4 波 2）**：
  - `ResourceDto { id, kind, name, sizeBytes, mediaType, canonicalUrl, docId, createdAt, linkedItemCount }`，
    `kind: 'file' | 'url' | 'markdown'`。**按 kind 取字段，不要假设都存在**：`file` 只有
    `sizeBytes/mediaType`，`url` 只有 `canonicalUrl`（仅 http/https），`markdown` 只有 `docId`，
    其余字段为 `null`。
  - 五条命令：`resource.pickAndImport()`（无参，**主进程弹系统选择器，renderer 不传路径**）、
    `addUrl({ name, url })`、`list({ filter?, query? })`、`link({ resourceId, itemId })`、
    `unlink({ resourceId, itemId })`。
  - 四条边界：
    1. **文件只存一份副本**：按内容哈希复用，同内容不新建文件；**用户源文件永不进入删除队列**；
    2. 导入是「**选定即复制**」（主进程选择器 → 复制），中断可重来；
    3. `linkedItemCount` **含归档事项**（删除前核对要算全部引用）；
    4. 本轮**不含删除资源与全文检索**（波 3/4）；`list.query` 仅按名称子串（大小写与 NFKC 归一化）。
  - `ImportedResourceDto { resource, deduped }`：`deduped=true` = 命中已有同内容副本。
    `ResourceFilter = 'all' | 'file' | 'url' | 'markdown' | 'unlinked'`；`link`/`unlink` 幂等。
    由 P1n 实现、P2o 消费。
- **资源检索、引用清单与删除契约（P0t 增补，阶段 4 波 3+4）**：
  - `resource.search({ query, filter? })` → `ResourceSearchHitDto[] { resource, snippet, matchedIn }`：
    **先按名称（NFKC + 大小写折叠）再合并正文（FTS5）命中**；`snippet` ≤120 字（命中词可加 «»）；
    **中文按二元词切分**（不按空格切）；排序「完全匹配 → 前缀 → 子串 → 二元组相似度」；空查询 → `INVALID_INPUT`。
  - `resource.listLinks({ resourceId })` → `ResourceLinkDto[]`：全部引用，**含归档事项与文档卡**
    （`cardDays` 为该事项被放在哪些日期的板上；文档卡引用在 `docCardDays`/`cardDays` 用空数组）。
  - `resource.listForItem({ itemId })`（P0z 验收补丁）→ `ResourceDto[]`：**按事项反向查其关联资源**
    （`listLinks` 的反方向，任务卡「关联资源 · N」用）；**按 `createdAt` 升序**（同时刻再按 id）；
    **无关联 → 空数组（不是错误）**；事项不存在 → `INVALID_INPUT`。
  - `resource.delete({ resourceId, expectedVersion? })`：**有引用时拒绝**，返回 `REFERENCED`（**预期错误**），
    `error.conflict` 为 `ResourceDeleteImpactDto { links, docCardDays, assetShared }`，UI 应展示清单而不是崩溃。
    **只有零引用**才删库内记录；**用户源文件永不删除**；磁盘副本按引用计数进入**回收队列**
    （后台清理，命令返回前不删除）。`assetShared` **本轮恒 false**（阶段 5+ 装饰引用预留，p1o 本轮不实现）。
    示例：`{ ok:false, error:{ code:'REFERENCED', message:'还有 2 处引用，先解除关联再删除', retryable:false,
    conflict:{ links:[{ itemId:'i1', title:'复习', kind:'task', parentTitle:null, archived:true,
    cardDays:['2026-12-01'] }], docCardDays:['2026-12-03'], assetShared:false } } }`。
    由 P1o 实现、P2p 消费。
  - `resource.open({ resourceId })`（P0aa 验收补丁）→ `void`：交给系统默认程序/浏览器打开，应用内不预览。
    `file` 打开**库内副本**（`assets/<storage_key>`，**绝不用用户原始路径**），副本缺失 → `IO_FAILED`（「副本已丢失，请重新导入」）；
    `url` 用系统浏览器打开 `canonicalUrl`（**再校验一次只允许 http/https**，其它 → `INVALID_INPUT`）；
    `markdown` 本轮 → `INVALID_INPUT`（文档走全文窗）。
- **番茄钟与设置契约（P0w 增补，阶段 5）**：
  - **计时只在主进程**（唯一真源）；渲染器只读快照/订阅事件，用 `TimerSnapshotDto.serverNowMs`
    做本地插值刷新字幕，避免每 250ms 一次 IPC。主进程通过单向通道 **`timer.changed`** 推送快照
    （允许 250ms–5s 节流；状态变化立即推），preload 暴露 **`api.timer.onChange(listener): () => void`**（返回退订）。
  - `TimerApi`（8 条 invoke）：`get` / `start` / `pause` / `resume` / `stop` / `skip` / `setDurations` / `setToggles`。
    状态机：`start` 仅 `idle`；`pause` 仅 `running`；`resume` 仅 `paused`；`stop` 仅专注阶段运行中/暂停时提前结束
    （按实际运行时长计入今日累计，暂停段不计），回「专注待开始」；`skip` 仅短休息（回「专注待开始」），
    专注阶段跳过 → `INVALID_INPUT`；`setDurations`/`setToggles` 只改设置值。计时命令均返回最新 `TimerSnapshotDto`。
  - `TimerSnapshotDto { phase, state, durationMs, remainingMs, focusMin, restMin, soundEnabled, animationEnabled,
    todayFocusMs, serverNowMs }`；`phase: 'focus'|'shortBreak'`、`state: 'idle'|'running'|'paused'`。
  - **五条铁律**（p1q 实现依据）：
    1. **只有专注计时进入今日累计**（暂停/待开始/短休息不计）；
    2. **阶段切换后等用户手动开始**（不自动启动下一阶段）；
    3. 调时长（`setDurations`）**只对下一次开始生效**，运行中/已暂停沿用开始那刻冻结的 `durationMs`；
    4. **跨午夜按实际发生日期拆、跨日归零**（`todayFocusMs` 本地日期口径）；
    5. **睡眠/退出不累计**，重开回「专注待开始」（不按墙上时钟补算；当天已落库的累计保留）。
  - 设置页本轮**不做**（依赖分区与 AI 记忆，等阶段 6 之后一起）；本轮只有 `setDurations`/`setToggles` 两条命令。
    由 P1q 实现、P2r 消费。
- **AI 助手契约（P0x 增补，阶段 6，R10/R19）**：
  - **三条铁律**：
    1. **API Key 只在主进程用 safeStorage 加密存 userData**；契约只有 `setApiKey` / `keyStatus` / `clearApiKey`，
       **Key 明文不进任何 DTO、不进日志、不进仓库**（`keyStatus` 只回 `configured` 与 `model`）。P1s 修正：使用**同步** `safeStorage`
      （`isEncryptionAvailable/encryptString/decryptString`）——Electron 45 的异步变体在 Windows 存在
      「写入后下次启动解密失败」差异；同步版跨重启可解密（已两次独立进程启动实测）。同步 API 在
      Electron 45 已标记 deprecated、46 移除，升级 Electron 前需重新验证。
    2. **写操作必须先预览、用户确认后才执行**；查询与页面导航可直接执行。
    3. `confirm` 必须按**预览锁定的版本**执行——目标被改过 → `STALE_VERSION` 并要求重新预览；
       **同一操作 ID（stepId）重放返回同一结果（幂等）**，不同载荷复用同一 ID → `INVALID_INPUT`。
  - **工具清单（`AiToolName`，共 24 个；E 波验收 #7 扩展；后补重命名/删除、期限/优先级、删时间块、任务详情、文档修改与入库、网址入库、空闲时间）**：
    - **查询类（可直接执行，无需确认）**：`board.get`、`calendar.range`、`calendar.free`（某天空闲时段）、`item.listTray`、
      `item.detail`（状态/截止/预计/已安排/实际投入/时间块）、`resource.search`；
    - **写类（必须先生成 `pending` 计划、用户确认后才执行）**：`item.createPlainNote`、`item.createTask`、
      `item.transition`、`item.record`、`item.rename`（重命名任务，只改标题，复用既有 `item.updateContent`）、
      `item.delete`（删除独立任务/普通便签；未归档的先逐日 `board.remove` 移出白板回框再 `item.delete(trayDay)`，
      已归档的直接永久删除；便签本/子任务/重复实例不支持）、`item.updateDeadline`（改/清截止日期与时刻、优先级）、
      `block.save`、`block.delete`（删时间块，只删计划时段）、`document.create`、`document.save`（改标题/正文）、
      `document.archive`（存入资源库）、`calendar.saveEvent`、`calendar.deleteEvent`、`event.createLinkedNote`、
      `resource.link`、`resource.unlink`、`resource.addUrl`（网址存入资源库）。
      查询可直执行；写操作生成 `AiPlanDto` 待 `ai.confirm`（省略 `stepIds` = 全部 pending）。
      文档类写工具锁文档版本（`preview.docId` + `expectedVersion`）；`block.delete` 锁块版本（`preview.blockId`）。
    - **写类预览约定**：`preview` 必须含目标当前 `expectedVersion`（**新建类为 `null`**）与人类可读的
      `before` / `after`；`calendar.deleteEvent` 额外带 **`linkedNoteCount`**（R23：删日程前要知道影响几张联建便签）。
    - 新增工具**只调用既有业务服务**（与 IPC 命令同一套，不新写 SQL、不绕过版本锁）；
      `calendar.deleteEvent` 仍遵 R23（不删联建便签）。
    - **不提供删除资源工具**（破坏性过大，单独决策，不进本轮）：`resource.delete` **不是**合法 `AiToolName`。
  - 类型：`ChatMessageDto`（seq 升序、`requestState: 'done'|'failed'|'pending'`、`planId`）、
    `AiPlanDto { id, messageId, state: 'pending'|'done'|'partial'|'cancelled', steps }`、
    `AiStepDto { id, planId, ordinal, tool, argsPreview, preview, state, errorMessage }`、
    `MemoryDto` / `MemoryCandidateDto` / `DailyBriefDto` / `AiStateDto`。
  - 命令（18 条）：`state` / `send` / `confirm` / `cancelStep` / `retryStep` / `clearSession` /
    `retryMessage` / `brief` / `setApiKey` / `keyStatus` / `clearApiKey` / `memoryList` / `memoryAdd` /
    `memoryUpdate` / `memoryRemove` / `memoryClear` / `memoryConfirmCandidate` / `memorySkipCandidate`。
  - **`clearSession` 语义**：只移除消息/计划/未确认操作，**不删业务结果、不删长期记忆、不删当日简报标记**。
  - **系统事实标记（`ChatMessageDto.actions`，迁移 0018）**：主进程按本轮**实际**发生的事写入，不看模型措辞：
    `plan`（生成了待确认计划）、`query`（只查询，未改数据）、`none`（纯文字，未调用任何工具）。
    `none` 的正文由主进程强制加「未执行任何操作：」前缀（模型改不掉）；面板对 `none`/`query` 显示系统标记。
    模型只回文字却声称「已执行/已新建…」：先自动纠正一轮，仍不调用工具则 `API_FAILED` 且不落库（绝不保存假成功）。
  - 错误码沿用既有六种 + `API_FAILED`（模型调用失败时保留用户消息）。
    由 P1r 实现、P2s 消费；真实 API 验收由用户填 Key 后单独跑。

### 填了 DeepSeek Key 之后如何自检（P1r 交付说明）

主进程把 Key 用 Electron `safeStorage` 加密后存到
`%APPDATA%\<应用名>\secrets\deepseek.bin`（dev 下为临时 `--user-data-dir` 内），
**Key 明文不落库、不进 DTO/日志、不写进仓库**；`ai.keyStatus` 只回 `{configured, model}`。

1. 启动应用（PowerShell，避免 Electron 被当成 Node 运行）：
   ```powershell
   cd app
   Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
   npm run dev
   ```
2. 在 AI 面板填 Key（或临时用 devtools 调 `window.api.ai.setApiKey({ key: 'sk-...' })`），
   然后确认状态（**不要在终端里回显 Key 本身**）：
   ```js
   await window.api.ai.keyStatus()      // => { configured: true, model: 'deepseek-chat' }
   await window.api.ai.state()          // 消息/计划/记忆
   await window.api.ai.memoryAdd({ text: '我在晚上效率更高', topic: '习惯' })
   ```
3. 发一条只读消息验证连通与工具调用（不会写业务数据）：
   ```js
   await window.api.ai.send({ text: '今天板上有什么？' })
   // replies[0].body 应包含当天白板摘要；plan === null
   ```
4. 发一条写命令验证「预览 → 确认」链路（confirm 前不会写库）：
   ```js
   const r = await window.api.ai.send({ text: '新建一个任务：整理第三章错题' })
   // r.plan.steps[0].preview.expectedVersion / after 为拟议变更
   await window.api.ai.confirm({ planId: r.plan.id })   // 确认后才真正创建
   ```
5. 验证 Key 清除与失败提示：
   ```js
   await window.api.ai.clearApiKey()
   await window.api.ai.send({ text: '你好' })  // => API_FAILED：尚未配置 DeepSeek API Key（不含 Key 明文）
   ```
6. 自动化的离线回归（**不联网、不需要 Key**）：
   ```powershell
   cd app; npx vitest run tests/main/services/ai
   ```
   这组用例全部用确定性 `mockAdapter`，覆盖查询直执/写操作只出计划、版本锁
   `STALE_VERSION`、同 step 幂等重放、`clearSession` 不碰记忆与简报、Key 脱敏等。

- **`src/shared/channels.ts`**：86 个通道名常量（`app.today`、`item.createPlainNote`、
  `item.createTask`、`item.listTray`、`item.transition`、`item.record`、`item.detail`、
  `item.listArchived`、`item.restore`、`item.delete`、`item.updateDeadline`、`item.updateContent`、
  `board.get/place/move/remove/placeDocument/removeDocument/resizeCard`、
  `book.create/addChild/listTray/detail/confirmDone`、`series.create/skip/createEvent`、
  `calendar.range/saveEvent/deleteEvent/candidates`、`event.linkedNotes/createLinkedNote/unlinkNote`、`block.save/delete`、
  `document.create/save/detail/archive`、
  `resource.pickAndImport/addUrl/list/search/listLinks/listForItem/link/unlink/delete/open`、
  `timer.get/start/pause/resume/stop/skip/setDurations/setToggles`、
  `ai.state/send/confirm/cancelStep/retryStep/clearSession/retryMessage/brief/setApiKey/keyStatus/clearApiKey/
  memoryList/memoryAdd/memoryUpdate/memoryRemove/memoryClear/memoryConfirmCandidate/memorySkipCandidate`、`zone.list/replaceDay`、`preset.list/save/remove/applyToDay`、`settings.get/setDefaultPreset`、`decor.list/pickImage/saveToday`）。
  另有单向事件通道 **`TIMER_CHANGED = 'timer.changed'`**（不在 invoke 白名单 `ALL_CHANNELS` 里）。禁止手写通道名字符串。
- **`src/shared/date.ts`**：本地日历日纯函数，禁用 UTC 偏移，避免跨时区串日。
- **`src/shared/validation.ts`**：统一校验入口；失败规范化为 `INVALID_INPUT`。
  业务 handler 用 `throwAppError(code, message, retryable?, conflict?)` 抛业务错误。
- **`src/main/ipc/router.ts`**：`registerHandler(channel, schema, handler)` 负责
  「只允许已注册通道 + 只信任主窗口主 frame + Zod 校验 + 任何 throw 变成 `{ ok:false, error }`」。
- **`src/main/ipc/handlers/index.ts`**：`registerAllHandlers()` 登记点；
  **阶段 0 空实现**，P1 在此登记 `app.today` / `item.*` / `board.*` 的真实 handler。
- **`src/preload/index.ts`**：逐项暴露 `window.api = { app, item, board, book, series, calendar, block, document, resource, timer, ai }`，只桥接上述通道，
  不做业务逻辑；`timer` 额外含单向事件订阅 `timer.onChange(listener): () => void`（`WindowApi` 类型）。
  渲染器通过 `src/preload/index.d.ts` 得到 `window.api` 类型。

### 校验库选择：Zod

理由：契约里的 DTO/入参是分层对象，Zod 的 schema 推导（`z.infer`）能同时产出运行期校验与
静态类型，`safeParse` 可直接映射成 `Result<T>`；生态成熟、与 TypeScript 契合度高。
校验失败一律转成 `INVALID_INPUT`，不把 Zod 内部错误结构传给渲染器。

### 登记权移交

阶段 0 交付后：

- `src/main/lifecycle/steps/index.ts` 的步骤数组、`src/main/ipc/handlers/index.ts` 的登记段落
  → **P1** 编辑（数据库步骤、业务 handler）。
- `src/renderer/**`（`index.html`、`main.ts`、`App.vue` 及后续页面）
  → **P2** 编辑（P2 会重写 `App.vue`）。
- `src/shared/**` 仍只由 P0 写；P1/P2 需要新增字段/类型先报总控。

## 宿主与安全

- `contextIsolation: true`、`sandbox: true`、`nodeIntegration: false`；
  preload 指向构建产物 `out/preload/index.js`。
- 单实例锁：第二次启动不新开窗口，由已有实例的 `second-instance` 事件激活主窗口。
- 启动顺序：取得单实例锁 → `whenReady` → `lifecycle/steps`（本轮只有建目录）→ 建主窗口
  → 注册 IPC handler。`before-quit` / `window-all-closed` 保留退出钩子（计时结算在阶段 5）。
- 渲染器不允许开新窗口或任意跳转（`setWindowOpenHandler` 拒绝）；外链后续经宿主校验协议后打开。

## 原生模块与打包

- `better-sqlite3@13.2.0` 放在 `dependencies`（electron-builder 只收集生产依赖），
  `@types/better-sqlite3` 在 devDependencies；`@electron/rebuild` 仅作 `ensure-abi`
  的兜底工具保留在 devDependencies。
- **ABI 现状**：13.2.0 起改为 N-API 预编译包（`gypfile: false`、`NAPI_VERSION=10`，
  npm 包自带 `prebuilds/win32-x64.node` 等 8 个平台二进制）。N-API 跨 Node/Electron 稳定，
  Node 24.21 与 Electron 45.7.0 加载同一份 `.node`，正常无需 electron-rebuild：
  - Node：`require('better-sqlite3')` + `:memory:` 开库成功；
  - Electron 45.7.0（`ELECTRON_RUN_AS_NODE=1 electron -e`）：`PROBE_OK napi=10 modules=150`。
- `scripts/ensure-abi.mjs` 是幂等守卫：`pretest` 用 `node` 探测，`predev`/`prebuild`/
  `predist:win` 用 `electron` 探测（都实际打开 `:memory:` 库）。已匹配时毫秒级跳过
  （实测 Node ≈0.01s、Electron ≈0.09s）；只有探测失败才重建：Node →
  `npm rebuild better-sqlite3 --build-from-source`；Electron → `npx @electron/rebuild`，
  失败回退同一 N-API 源码构建。探测失败会打印可读原因与手工处理建议并以非 0 退出；
  当前环境未触发过重建路径（上两条重建命令是配置好的兜底）。
- `electron-builder.yml` 保持 `npmRebuild: true`：electron-builder 会调用
  `@electron/rebuild`，但 better-sqlite3 的 binding.gyp 在预编译存在时不产出新二进制，
  实际仍是 no-op。打包时 electron-builder 的 smartUnpack 自动把 better-sqlite3（含
  `prebuilds/*.node`）放进 `app.asar.unpacked`，**无需手写 `asarUnpack`**；实测打包版
  `release/win-unpacked/日程记录.exe` 用临时 `--user-data-dir` 启动可打开库并完成迁移。
- 安装包：NSIS x64，非一键安装（可选择安装目录），产物在 `release/`。
- 中文路径：程序与安装目录可含中文；验证时从含中文字符的路径启动并确认窗口显示。

## 已知限制

- 未做代码签名与自动更新（阶段 7 交付范围）；正式图标仍为 Electron 默认图标。
- 若在**已设置 `ELECTRON_RUN_AS_NODE=1`** 的环境里执行 `npm run dev` / 打包 / 启动安装包
  （部分 Electron 工具的内嵌终端会预设该变量），Electron 会以 Node 模式启动并报
  `Cannot read properties of undefined (reading 'requestSingleInstanceLock')`。
  这样的环境先清除该变量再跑，例如 PowerShell：`Remove-Item Env:ELECTRON_RUN_AS_NODE`；
  在本项目也可直接双击 `app/dev.cmd`（或在 cmd 里 `set "ELECTRON_RUN_AS_NODE="` 后跑
  `npm run dev`），`dev.cmd` 会在启动前清除该变量；普通 Windows 终端 / 桌面快捷方式不受影响。
- 原生模块 ABI：当前 better-sqlite3 为 N-API 预编译，Node/Electron 通用。后续升级 Electron
  大版本或替换 better-sqlite3 版本时，先跑 `npm test` / `npm run dev` 让
  `scripts/ensure-abi.mjs` 探测并给结论；不要在缺 Visual Studio Build Tools（C++ 工作负载）
  与 Python 的机器上强行源码编译。

