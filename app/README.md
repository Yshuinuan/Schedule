# 日程记录 · 应用工程（阶段 0）

个人日程管理软件 Windows 桌面端（Electron + TypeScript strict + Vue 3 + Pinia），
本目录是**阶段 0「工程地基与宿主契约」**的产物：可 `npm run dev` 起窗、可
`npm run dist:win` 出 NSIS 安装包的工程骨架，以及主进程 / preload / renderer 之间的
IPC 契约。业务（SQLite、白板、日历…）在后续阶段由 P1 / P2 实现。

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
    main/                      # 宿主进程：生命周期、IPC、后续的 DB/服务
      index.ts                 # 入口：单实例锁 → bootstrap
      lifecycle/
        index.ts               # 启动编排：second-instance、whenReady、退出钩子
        window.ts              # 主窗口创建 / 激活（安全 webPreferences）
        steps/index.ts         # 启动步骤数组（P1 在此登记数据库步骤）
        steps/dirs.ts          # userData 下建 db/ assets/ staging/ logs/
      ipc/
        router.ts              # registerHandler：校验 + 信任窗口 + 异常包装
        handlers/index.ts      # handler 登记点（阶段 0 空实现，P1 登记业务）
    preload/
      index.ts                 # contextBridge 逐项暴露 window.api（无业务逻辑）
      index.d.ts               # window.api 的 TypeScript 声明
    renderer/                  # Vue 3 渲染器（阶段 0 只有占位壳，P2 接管）
      index.html
      main.ts                  # createApp + Pinia
      App.vue                  # 占位壳 + 全局 CSS 变量（视觉稿第 08 节）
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
  db\        # SQLite（P1）
  assets\    # 文件副本（P4）
  staging\   # 导入/提取临时区
  logs\      # 诊断日志（只记关联 ID、阶段、错误码、耗时）
```

安装目录只放程序；数据库、资源、日志、开发临时库与正式库分开。

## IPC 契约（阶段 0 交付，改动须先报总控）

- **`src/shared/api.ts`**：唯一契约源。`AppApi` 的 `app.today / item.* / board.*` 签名与
  `ItemDto`、`BoardCardDto`、`BoardSnapshotDto`、`AppError`、`Result<T>` 由任务书固定，
  不得单方面改字段。
- **`src/shared/channels.ts`**：通道名常量（`app.today`、`item.createPlainNote`、
  `item.listTray`、`board.get/place/move/remove`）。禁止手写通道名字符串。
- **`src/shared/date.ts`**：本地日历日纯函数，禁用 UTC 偏移，避免跨时区串日。
- **`src/shared/validation.ts`**：统一校验入口；失败规范化为 `INVALID_INPUT`。
  业务 handler 用 `throwAppError(code, message, retryable?, conflict?)` 抛业务错误。
- **`src/main/ipc/router.ts`**：`registerHandler(channel, schema, handler)` 负责
  「只允许已注册通道 + 只信任主窗口主 frame + Zod 校验 + 任何 throw 变成 `{ ok:false, error }`」。
- **`src/main/ipc/handlers/index.ts`**：`registerAllHandlers()` 登记点；
  **阶段 0 空实现**，P1 在此登记 `app.today` / `item.*` / `board.*` 的真实 handler。
- **`src/preload/index.ts`**：逐项暴露 `window.api = { app, item, board }`，只桥接上述通道，
  不做业务逻辑；渲染器通过 `src/preload/index.d.ts` 得到 `window.api` 类型。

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

- 本轮**未安装** better-sqlite3（P1 在波 2 安装）。`electron-builder.yml` 中
  `npmRebuild: true`、`buildDependenciesFromSource: false` 是给原生模块预留的默认行为：
  - `npmRebuild: true`：打包时对 `dependencies` 里的原生模块按 Electron 的 ABI 重建；
  - 若预编译二进制下载失败或 ABI 不匹配，可改为 `buildDependenciesFromSource: true`
    从源码编译（需要本机 Visual Studio Build Tools / Python）。
- 安装包：NSIS x64，非一键安装（可选择安装目录），产物在 `release/`。
- 中文路径：程序与安装目录可含中文；验证时从含中文字符的路径启动并确认窗口显示。

## 已知限制（阶段 0）

- `registerAllHandlers()` 为空：在 P1 登记之前调用 `window.api.*` 会得到 Electron 的
  「No handler registered」拒绝；契约类型已就绪，P2b 波次再接线真实调用。
- 无业务数据库、无迁移、无白板/日历/资源/番茄钟/AI/设置页；正式图标为 Electron 默认图标。
- 未做代码签名与自动更新（阶段 7 交付范围）。
- 若在**已设置 `ELECTRON_RUN_AS_NODE=1`** 的环境里执行 `npm run dev`（部分 Electron 工具的
  内嵌终端会预设该变量），Electron 会以 Node 模式启动并报
  `Cannot read properties of undefined (reading 'requestSingleInstanceLock')`。
  这样的环境先清除该变量再跑，例如 PowerShell：`Remove-Item Env:ELECTRON_RUN_AS_NODE`；
  普通 Windows 终端 / 桌面快捷方式不受影响。

