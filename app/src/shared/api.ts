export type Day = string;                    // 'YYYY-MM-DD'，本地日期，无时分秒
export type ItemKind = 'plain' | 'task' | 'child' | 'repeat' | 'book';
export type TaskStatus = 'pending' | 'in_progress' | 'done' | 'cancelled';

export interface ItemDto {
  linkedEventId?: string;
  id: string;
  kind: ItemKind;
  title: string;
  bodyMd: string;
  version: number;
  originDay: Day;
  dueDay: Day | null;
  dueTime?: string | null;
  priority: number;                          // 0=未设置、1=低、2=中、3=高（D-010）
  estimateMin: number | null;                // 预计工作量，整数分钟；null = 未设置
  status: TaskStatus;
  archived: boolean;
  trayOrder: number;
  parentId: string | null;
  seriesId: string | null;                   // 仅 kind==='repeat' 有值：所属重复规则 series.id；其它情况为 null（重复实例的 parent_id 必须为 null）
  returnedFromDay: Day | null;               // 跨日整理把未完成独立任务放回框时，记录它「原来所在的那一天」（来源日，不是该做日，也不表示今天要重做）；只有独立任务 kind==='task' 可能有值，普通便签/子任务/重复实例恒为 null；未整理过为 null
}

export interface BoardCardDto {
  id: string;
  boardDay: Day;
  itemId: string | null;                     // 事项卡目标；与 docId **恰一非空**（数据库 board_card CHECK 同）
  docId: string | null;                      // 文档卡目标（document.id）；与 itemId **恰一非空**
  x: number;                                 // 相对坐标 [0,1]，左上角
  y: number;
  w: number;                                 // 相对宽高，> 0
  h: number;
  zOrder: number;
  version: number;                           // D-001
}

export interface BoardItemDto extends ItemDto {
  repeatSeries?: SeriesDto;
  workSummary?: { dayMin?: number; actualMin: number; workLogCount: number };
  statusOnDay: TaskStatus;                   // 该日生效状态：历史板显示“当天那次完成”，不是“现在已完成”
  statusChangeDay: Day | null;               // 决定该状态的变更发生在哪一天（可补记历史）；从未变更为 null
  parentTitle: string | null;                // 仅 kind==='child' 有值：所属便签本的名字；其它情况为 null
  repeatLabel: string | null;                // 仅 kind==='repeat' 有值：该实例的规则标签（如「每周一」），由 formatRepeatRule 生成；其它情况为 null
}

export interface BoardSnapshotDto {
  day: Day;
  cards: BoardCardDto[];                     // 按 zOrder, id 稳定排序；事项卡（itemId 非空）与文档卡（docId 非空）都在这里
  items: BoardItemDto[];                     // 只含**事项卡**（itemId 非空）对应的事项，按 itemId 去重；文档卡不在 items 里（正文用 document.detail 读）
}

/* --------------------------------------------------------------------- *
 * 分区与预设（D1，验收修复 D 第一段）
 *
 * 四条边界（p1y 实现、p2x 消费）：
 * 1. **分区按日独立**：zone 行带 `day`，只影响所选日期，不动其它日期。
 * 2. **预设只存分区属性**（数量/名称/颜色/位置/尺寸/层级，即 ZoneInput[]），**不含便签、装饰与日程**。
 * 3. **应用预设只替换该日分区**：其它日期、便签位置、日程、卡片都不动。
 * 4. **默认预设只决定「尚未建立的白板」初始化**：不回溯修改历史板（已建好的白板不会被默认预设重排）。
 * --------------------------------------------------------------------- */

/** 某日的一块分区（相对画布坐标 [0,1]）；zOrder 越小越先绘制（背景层）。 */
export interface ZoneDto {
  id: string;
  day: Day;
  name: string;
  color: string;                             // 颜色字符串（实现校验格式，如 #RRGGBB / 命名色）
  x: number; y: number; w: number; h: number; // 相对画布 [0,1]，板内夹紧由实现保证
  zOrder: number;
}

/** 分区预设中的一块分区（没有 id/day：应用时由服务端重新生成）。 */
export interface ZoneInput { name: string; color: string; x: number; y: number; w: number; h: number }

/**
 * 分区预设：一组分区属性（数量/名称/颜色/位置/尺寸/层级）。
 * **不含便签、装饰与日程**——应用预设只复制分区，不动任何便签/卡/日程。
 */
export interface ZonePresetDto { id: string; name: string; zones: ZoneInput[]; createdAt: string }

/** 应用设置（D1 仅默认预设一项）；`defaultPresetId = null` = 不指定默认（新板不套预设）。 */
export interface AppSettingsDto { defaultPresetId: string | null; closeToTray?: boolean }

/* --------------------------------------------------------------------- *
 * 装饰与图片协议（D2，验收修复 D 第二段）
 *
 * 三条边界（p1y2 实现、p2x 消费）：
 * 1. **装饰跨日期共享**：`decor.list({day})` 读 `effective_day <= day` 的**最近一版**；
 *    编辑只写「今天」的整版清单，所以历史板各自读到自己生效的旧版。
 * 2. **删除装饰只移除该日版本中的条目**，不动 `asset`（同一图片可能被资源或其它日期版本引用）；
 * 3. **`pickImage` 不创建 resource 行**：装饰图片只建/复用 `asset`，不进资源库列表。
 *
 * 图片显示唯一通道是主进程的 **`asset://` 协议**：`DecorEntryDto.url = 'asset://<storage_key>'`，
 * 渲染器 `<img src>` 直接使用；**不允许 `file://`**（渲染器不能直接读盘，协议只放行
 * `userData/assets/<storage_key>` 且 storage_key 必须是「sha256 + 图片扩展名」形态）。
 * --------------------------------------------------------------------- */

/** 一条装饰（图片贴纸）：`decorId` 跨版本稳定，用于识别「同一张图」。 */
export interface DecorEntryDto {
  decorId: string;                          // 稳定 id（跨版本保留，用于"同一张图"识别）
  assetId: string;                          // 指向 asset 表
  url: string;                              // 'asset://<storage_key>'，渲染器直接用于 <img src>
  x: number; y: number; w: number; h: number; // 相对画布 [0,1]
  zOrder: number;
}

/** `saveToday` 的装饰条目（无 url：服务端按 asset 生成）。 */
export interface DecorInput { decorId: string; assetId: string; x: number; y: number; w: number; h: number }

/** `pickImage` 的结果：已复制进 assets/ 的图片副本（**不建 resource 行**）。 */
export interface PickedImageDto {
  assetId: string;
  storageKey: string;                       // assets/ 下的文件名（sha256 + 图片扩展名）
  url: string;                              // 'asset://<storage_key>'
  width: number | null;                     // 图片像素尺寸（读不到则为 null）
  height: number | null;
}

export interface CreatePlainNoteInput { bodyMd: string }
export interface CreateTaskInput { title: string; bodyMd?: string; dueDay?: Day | null; dueTime?: string | null; priority?: number; estimateMin?: number | null }
export interface PlaceCardInput { day: Day; itemId: string; x: number; y: number; w: number; h: number }
export interface MoveCardInput { cardId: string; x: number; y: number; expectedVersion: number }
export interface RemoveCardInput { day: Day; itemId: string }

export interface RestoreInput { itemId: string; expectedVersion: number }
export interface DeleteInput { itemId: string; expectedVersion: number; trayDay?: Day; activeBookChildCount?: number }

/**
 * 任务端改/清期限（`item.updateDeadline`）：只改 `due_day` 并 `version + 1`，
 * **不动状态 / 归档 / 排期（board_card、plan_block、series 都保持原样）**；
 * `dueDay = null` = 清除期限；允许补记过去日期（合法本地日期即可），非法 → `INVALID_INPUT`。
 */
export interface UpdateDeadlineInput {
  dueTime?: string | null;
  priority?: number;
  itemId: string;
  dueDay: Day | null;
  expectedVersion: number;
}

export interface TransitionInput {
  itemId: string;
  target: TaskStatus;                        // 'done' | 'cancelled' | 'pending'（pending = 撤销完成/撤销取消）
  effectiveDay: Day;                         // 发生日；可补记历史
  expectedVersion: number;
  reason?: string;
}
export interface TaskChangeDto {
  id: string; itemId: string; effectiveDay: Day; recordedAt: string;
  seq: number; fromState: TaskStatus; toState: TaskStatus;
  reason: string | null; reversesId: string | null;
}
export interface TransitionResult { item: ItemDto; change: TaskChangeDto }
export interface RestoreResult {
  item: ItemDto;
  change: TaskChangeDto | null;              // 状态回退时产生；未改状态为 null
}

export interface WorkLogInput {
  itemId: string; workDay: Day;
  minutes?: number | null;                   // null = 未填（区别于 0 = 填了零分钟）；读模型必须保留这两态
  activity?: string; outcome?: string; difficulty?: string; nextStep?: string;
}
export interface WorkLogDto {
  id: string; itemId: string; workDay: Day;
  minutes: number | null;                     // null = 未填，0 = 填了零分钟；读模型必须能区分
  activity: string; outcome: string; difficulty: string; nextStep: string;
  createdAt: string;
}
/**
 * 事项详情的工作量汇总。
 * - `actualMin`：实际投入分钟合计（来自 work_log，`minutes=null` 不计入、0 计 0）；
 * - `workLogCount`：记录条数；
 * - `plannedMin`：**已安排弹性块时长合计（分钟）**——只按 `plan_block` 计算，**不含实际投入**；
 *   块增删只影响 `plannedMin`，**不影响 `actualMin`**（两者独立口径，UI 不要混用）。
 */
export interface WorkTotalsDto { actualMin: number; workLogCount: number; plannedMin: number }
export interface RecordResult { workLog: WorkLogDto; totals: WorkTotalsDto }
export interface ItemDetailDto {
  linkedEvent?: FixedEventDto;
  item: ItemDto;
  changes: TaskChangeDto[];                  // 按 effectiveDay, seq 升序
  workLogs: WorkLogDto[];                    // 按 workDay, createdAt 升序
  totals: WorkTotalsDto;
  plannedBlocks: PlanBlockDto[];             // 该事项的弹性时间块，按 startLocal 升序（同时刻按 id 升序稳定）
}

export interface ArchivedItemsDto {
  items: ItemDto[];                          // archived=true 的独立事项（kind 为 'task' 或 'plain'）；按 version 倒序、同 version 按 id 倒序（近期更新/归档在前；库中暂无 archived_at，此为约定近似）
  books: BookSummaryDto[];                   // archived=true 的便签本（kind='book'）；排序同 items
}

export interface BookSummaryDto {
  id: string; title: string; bodyMd: string; version: number; trayOrder: number;
  dueDay: Day | null; priority: number; archived: boolean;
  childCount: number;                        // 全部子任务数（含已取消）
  doneCount: number;                         // status === 'done' 的子任务数
  cancelledCount: number;                    // status === 'cancelled' 的子任务数；单独计数，不计入 remainingCount
  remainingCount: number;                    // 仍需执行 = pending + in_progress（不含 cancelled 与 done）
  estimateMinTotal: number | null;           // 子任务预计之和；全部未设预计（均为 null）时为 null，而不是 0
  actualMinTotal: number;                    // 子任务实际投入分钟之和；必须先按子任务聚合 work_log 再求和，不得多表 join 直接 SUM（会把分钟重复累加）
}

export interface UpdateContentInput {
  itemId: string;
  title: string;
  bodyMd: string;
  expectedVersion: number;
}

export interface CreateBookInput {
  title: string;                             // trim 后 1–200
  bodyMd?: string;
  dueDay?: Day | null;
  priority?: number;
  children?: string[];                       // 快速列表：每个子任务名；上限 50 项，逐项 trim 非空
}
export interface AddChildInput { bookId: string; title: string }
export interface ConfirmBookDoneInput {
  bookId: string;
  expectedVersion: number;
  confirmedRemaining: number;                // 用户在确认框里看到的「仍需执行数」（即当时的 remainingCount）；与服务端重算不一致 → STALE_VERSION，防“看到 2 项未完成、实际已变 0 项”的陈旧确认
}
export interface BookDetailDto {
  book: BookSummaryDto;
  children: ItemDto[];                       // 按 childOrder, id 升序（本内叠放顺序与点标题翻页都依赖该顺序）
}

export type RepeatFrequency = 'daily' | 'weekly';

export interface RepeatRuleDto {
  startDay: Day;                    // 规则起始日
  untilDay: Day | null;             // 结束日（含）；null = 无限；非 null 时必须 >= startDay
  frequency: RepeatFrequency;
  intervalN: number;                // daily = 每 N 日；weekly = 每 N 周；必须是 >= 1 的整数
  weekdays: number[];               // 仅 weekly 有效：0=周日、1=周一…6=周六（注意 0 是周日，不是 1），至少 1 个、去重升序；frequency==='daily' 时必须为空数组
}

export interface CreateRepeatInput {
  title: string;                    // trim 后 1–200
  bodyMd?: string;
  priority?: number;                // 0=未设置、1=低、2=中、3=高（D-010）
  estimateMin?: number | null;      // null = 未设置
  rule: RepeatRuleDto;
}

/**
 * 创建重复日程（阶段 3 波 3；与重复任务**共用** `RepeatRuleDto` 与 `formatRepeatRule`，标签唯一来源）。
 * 三条边界：
 * 1. `allDay = true` 时 `startLocalTime/endLocalTime` **必须为空**；
 * 2. `allDay = false` 时两者**必填**，仅时刻 `'HH:mm'`，且 `endLocalTime > startLocalTime`（**同日**）；
 * 3. **本轮不支持跨午夜的重复日程**（不允许 `endLocalTime <= startLocalTime`，也不接受跨到次日）。
 */
export interface CreateEventSeriesInput {
  title: string;                    // trim 后 1–200
  description?: string;
  allDay: boolean;                  // true 时 startLocalTime/endLocalTime 必须为空
  startLocalTime?: string | null;   // 仅时刻 'HH:mm'（非全天必填）
  endLocalTime?: string | null;     // 必须 > startLocalTime（同日，跨午夜不支持）
  rule: RepeatRuleDto;              // 复用既有重复规则（weekdays 0=周日）
}

export interface UpdateTaskRuleInput {
  seriesId: string;
  expectedVersion: number;
  rule: RepeatRuleDto;
}

export interface SeriesDto {
  id: string;
  kind: 'task' | 'event';           // 'task' = 重复任务（物化 item 实例）；'event' = 重复日程（物化日历事件）；既有重复任务调用方仍按 'task' 使用
  rule: RepeatRuleDto;
  ruleLabel: string;                // 规则标签，由 shared/repeat.ts 的 formatRepeatRule 生成：「每日」「每 2 天」「每周一」「每周一、三」；无法解释的规则为「自定义」
  version: number;
}

/**
 * 固定日程（阶段 3 波 1，单次日程；重复日程实例由波 2 物化后同样用本 DTO 返回）。
 * 时间边界：`allDay = true` 时 `startLocal/endLocal` **必须为 null**（只按日期占位）；
 * `allDay = false` 时两者**必填**，本地时间 `YYYY-MM-DDTHH:mm`，且 `endLocal > startLocal`（半开区间，不含 endLocal 那一刻）。
 */
export interface FixedEventDto {
  course?: import('./courses').CourseInfo;
  isPoint?: boolean;
  id: string;
  seriesId: string | null;          // 来自重复日程时为 series.id；单次日程为 null
  originDay: Day;                   // 生成键里的原发生日（单次日程 = eventDay）
  title: string;
  description: string;
  eventDay: Day;                    // 该次所在的本地日期
  allDay: boolean;                  // true 时 startLocal/endLocal 必须为 null
  startLocal: string | null;        // 本地 'YYYY-MM-DDTHH:mm'，半开区间起点；allDay=true 时必须为 null
  endLocal: string | null;          // 半开区间终点，必须 > startLocal；allDay=true 时必须为 null
  cancelled: boolean;
  version: number;
}

/**
 * 新建日程联建便签的入参（R23）。
 * - `kind` **只允许 `plain` / `task`**（其它类型不得通过联建创建）；
 * - `task` 必须给 `title`（trim 后 1–200）；`plain` 忽略 `title`，正文用 `bodyMd`；
 * - 新建的便签**收入便签框**（不自动上板；由用户自己决定放到哪天的板上）。
 */
export interface CreateLinkedNoteInput {
  eventId: string;
  kind: 'plain' | 'task';
  title?: string;                   // task 必填（trim 1–200）；plain 忽略
  bodyMd?: string;
}

/** 某固定日程的联建便签（R23）；`notes` 按创建时间升序（同时刻按 id 升序，稳定）。 */
export interface LinkedNotesDto { eventId: string; notes: ItemDto[] }

/**
 * 截止提醒：只是 `item.due_day` 的**投影**，用于在日历上标截止（划线/提示）。
 * **不占时间轴、不参与空闲时间计算**；`statusOnDay` 沿用 `board.get` 的按日折叠口径（该日生效状态）。
 */export interface DeadlineDto {
  dueTime?: string | null;
  itemId: string;
  dueDay: Day;
  title: string;
  kind: ItemKind;                   // task / child / book / repeat（只有带 due_day 的事项会出现）
  statusOnDay: TaskStatus;          // 该日的生效状态，用于划线
}

/**
 * 日历区间查询结果。
 * 区间语义：`startDay` 与 `endDay` 两端都**含**（等价于查询 `[startDay, endDay + 1 天)` 的本地日期闭区间）。
 */
export interface CalendarRangeDto {
  blockTitles?: Record<string, string>;
  startDay: Day;                    // 含
  endDay: Day;                      // 含（查询语义为 [startDay, endDay + 1 天)）
  events: FixedEventDto[];
  deadlines: DeadlineDto[];
  blocks: PlanBlockDto[];           // 该区间内的弹性时间块（按 startLocal, id 升序；跨日块按与区间的交集出现）
}

/**
 * 可排期候选（`calendar.candidates` 的返回元素）。
 * **全库未归档可排期项**：所有 `kind` 为 `task` / `child` / `repeat` 且 `archived=false` 的事项，
 * **不受「今天板上」限制**（可跨日期、跨板面选任务；拖选排期必用它，而不是只看今日板/框）。
 * 排序：按 `kind`（固定顺序 task → child → repeat）、`title` 升序，便于 UI 分组。
 */
export interface SchedulableItemDto {
  id: string;
  kind: 'task' | 'child' | 'repeat';
  title: string;                    // 子任务用子标题
  parentTitle: string | null;       // 子任务所属本名；其它为 null
  status: TaskStatus;               // 当前状态
  archived: boolean;                // 恒 false（归档项不可排期），保留字段便于 UI 分组
}

/**
 * 白板 Markdown 文档（R13）与共享正文（R26）。
 * 四条边界：
 * 1. **一张卡的目标恰一非空**：`BoardCardDto.itemId` 与 `docId` 二者恰一非空（文档卡 `itemId=null`）。
 * 2. **正文只存 Markdown 源文**：唯一真源是 `bodyMd`，渲染在渲染器（主进程不存 HTML）。
 * 3. **未归档只能在所属白板读写/放置**：`homeDay` 是首次创建所在的白板日；`archived=false` 时
 *    只能在 `homeDay` 那块板读写；`archived=true`（已存入资源库）后才能跨日/跨卡引用。
 * 4. **归档不删除原卡**（R26）：`document.archive` 只置 `archived=1`，原白板卡原位保留。
 */
export interface DocumentDto {
  id: string;
  homeDay: Day;                     // 首次创建所在的白板日；归档后仍保留
  title: string;                    // trim 后可空（允许无标题）
  bodyMd: string;                   // Markdown 源文（唯一真源）
  version: number;
  archived: boolean;                // false = 只在所属白板可读写；true = 已存入资源库，可跨日引用
}

/** 文档历史版本（`document.save` 时把旧版本保留进去；`detail` 按 version 倒序返回）。 */
export interface DocumentRevisionDto { docId: string; version: number; title: string; bodyMd: string; savedAt: string }

/**
 * 新建/保存文档（新建与保存共用）。
 * - `id` 省略 = 新建（`homeDay` 必填 = 所属白板日；卡由 `board.placeDocument` 单独建）；
 * - 带 `id` 时必须带 `expectedVersion`（版本不符 → `STALE_VERSION`；保存成功会把旧版本保留为 revision）；
 * - `title` trim 后可空；`bodyMd` 是 Markdown 源文。
 */
export interface SaveDocumentInput {
  id?: string;
  homeDay: Day;
  title: string;
  bodyMd: string;
  expectedVersion?: number;
}

/** 文档详情：`doc` + 历史版本（`revisions` 按 version 倒序，最新在前）。 */
export interface DocumentDetailDto { doc: DocumentDto; revisions: DocumentRevisionDto[] }

export type ResourceKind = 'file' | 'url' | 'markdown';

/**
 * 资源库条目（R09）。`kind` 决定哪些字段有效——**按 kind 取字段，不要假设都存在**：
 * - `kind='file'`：`sizeBytes` / `mediaType` 有值，`canonicalUrl` / `docId` 为 null；
 * - `kind='url'`：`canonicalUrl` 有值（仅 http/https），其余字段为 null；
 * - `kind='markdown'`：`docId` 有值（指向 document），其余字段为 null。
 *
 * 四条边界（p1n/p2o 以此实现）：
 * 1. 文件**只存一份副本**：按**内容哈希**复用既有副本，同内容不新建文件；**用户源文件永不进入删除队列**
 *    （副本落在资源目录，导入与删除都不碰用户原始文件）。
 * 2. 导入是「**选定即复制**」：主进程弹系统选择器，用户确认后复制；中断可重来，不产生半成品条目。
 * 3. `linkedItemCount` **含归档事项**（删除前核对要用全部引用，不能只看活动项）。
 * 4. 本轮**不含删除资源与全文检索**（波 3/4）。
 */
export interface ResourceDto {
  id: string;
  kind: ResourceKind;
  name: string;                     // 显示名；文件默认原名，网址可自定义
  // 各 kind 的有效字段（其余为 null）
  sizeBytes: number | null;         // 仅 kind='file'
  mediaType: string | null;         // 仅 kind='file'
  canonicalUrl: string | null;      // 仅 kind='url'（仅 http/https）
  docId: string | null;             // 仅 kind='markdown'（指向 document）
  createdAt: string;
  linkedItemCount: number;          // 关联事项数（含归档），供列表显示与删除前核对
}

/** 一次文件导入的结果：`deduped=true` 表示命中已有同内容副本（未新建文件），`resource` 为已有条目。 */
export interface ImportedResourceDto {
  resource: ResourceDto;
  deduped: boolean;
}

export type ResourceFilter = 'all' | 'file' | 'url' | 'markdown' | 'unlinked';

export interface LinkResourceInput { resourceId: string; itemId: string }

/**
 * 资源检索命中（`resource.search`）。
 * 检索口径：**先按名称匹配（NFKC 归一化 + 大小写折叠），再合并正文（FTS5）命中**；
 * **中文按二元词切分**（不要按空格切），拉丁按词。排序「完全匹配 → 前缀 → 子串 → 二元组相似度」，
 * 再合并正文命中。`snippet` 由主进程生成（≤120 字，命中词可用 «» 标记）。
 */
export interface ResourceSearchHitDto {
  resource: ResourceDto;
  snippet: string;                  // 命中片段（≤120 字，命中词可加 «» 标记，由主进程生成）
  matchedIn: 'name' | 'content' | 'both';
}

/**
 * 一条资源引用（`resource.listLinks` 的元素）。
 * 引用必须**包含归档事项与文档卡**：删除前核对要列出全部引用，不能只看活动项。
 */
export interface ResourceLinkDto {
  itemId: string;
  title: string;
  kind: ItemKind;                   // task/child/repeat/book/plain
  parentTitle: string | null;
  archived: boolean;                // 归档事项也算引用（删除前必须列出）
  cardDays: Day[];                  // 该事项被放在哪些日期的板上（文档卡引用用空数组）
}

/**
 * 删除资源的影响清单（`REFERENCED` 错误的 `error.conflict` 载荷）。
 * - `links`：事项引用（**含归档事项**）；`docCardDays`：文档卡引用（markdown 资源）；
 * - `assetShared`：磁盘副本是否仍被装饰历史等其它用途使用——**本轮恒 false**。
 *   该字段给阶段 5+ 装饰引用预留，**p1o 本轮不要实现，恒返回 false**。
 */
export interface ResourceDeleteImpactDto {
  links: ResourceLinkDto[];         // 事项引用
  docCardDays: Day[];               // 文档卡引用（markdown 资源）
  assetShared: boolean;             // 磁盘副本是否仍被装饰历史等其它使用（本轮恒 false，字段留给波 5+）
}

export type TimerPhase = 'focus' | 'shortBreak';
export type TimerRunState = 'idle' | 'running' | 'paused';

/**
 * 番茄钟快照（**计时只在主进程**，主进程是唯一真源；渲染器只订阅/读快照，
 * 用 `serverNowMs` 做本地插值刷新字幕，避免每 250ms 一次 IPC）。
 *
 * 五条铁律（p1q 实现依据，勿改口径）：
 * 1. **只有专注计时进入今日累计**：`todayFocusMs` 只累加 `phase='focus'` 且 `state='running'` 的实际运行时长；
 *    暂停、待开始、短休息都不计。
 * 2. **阶段切换后等用户手动开始**：专注结束（自然完成或 `stop`）进入下一阶段 `idle`，**不自动启动**。
 * 3. **调时长只对下一次开始生效**：`setDurations` 只改 `focusMin/restMin` 设置值；当前 `durationMs` 是开始那一刻
 *    冻结的时长，运行中/暂停中不变。
 * 4. **跨午夜按实际发生日期拆、跨日归零**：`todayFocusMs` 用本地日期口径；跨过午夜后的专注时长只计入新的一天，
 *    旧一天的量归零（不把前一天的累计带到今天）。
 * 5. **睡眠/退出不累计，重开回「专注待开始」**：主进程不按墙上时钟补算；应用重启后 `phase='focus'`、`state='idle'`，
 *    `todayFocusMs` 从当天已落库的累计重新读出（当天先前已落库的部分保留）。
 */
export interface TimerSnapshotDto {
  phase: TimerPhase;                 // 'focus' 专注 / 'shortBreak' 短休息
  state: TimerRunState;              // 'idle' 待开始 / 'running' 运行中 / 'paused' 已暂停
  durationMs: number;                // 本阶段冻结时长（开始那一刻确定；暂停继续不变；调设置不影响本阶段）
  remainingMs: number;               // 剩余；idle 时 = durationMs
  focusMin: number;                  // 设置值（1–180），只对下一次开始生效
  restMin: number;                   // 设置值（1–60），只对下一次开始生效
  soundEnabled: boolean;
  animationEnabled: boolean;
  todayFocusMs: number;              // 今日累计专注（本地日期口径；跨午夜按实际日期拆，跨日归零）
  serverNowMs: number;               // 快照生成时刻（单调时钟口径），渲染器用它插值刷新字幕
}

export interface TimerDurationsInput { focusMin: number; restMin: number }   // 1–180 / 1–60
export interface TimerTogglesInput { soundEnabled?: boolean; animationEnabled?: boolean }

/** 主进程 → 渲染器单向事件（`timer.changed`）的监听函数。 */
export type TimerListener = (snapshot: TimerSnapshotDto) => void;

/**
 * 计时命令（全部 invoke；计时本身在主进程跑，渲染器不持有计时器）。
 * 状态机与错误（`INVALID_INPUT` = 当前状态不允许该操作）：
 * - `start`：仅 `state='idle'` 可开始当前 `phase`（专注待开始 → 专注；短休息待开始 → 短休息）。
 * - `pause`：仅 `state='running'`；`resume`：仅 `state='paused'`；暂停/恢复不重算 `durationMs`。
 * - `stop`：仅专注阶段运行中/暂停时可提前结束——按**实际运行时长**计入今日累计（暂停段不计），回到「专注待开始」。
 * - `skip`：仅短休息可跳过（任意 run state），回到「专注待开始」；专注阶段调用 → `INVALID_INPUT`。
 * - `setDurations` / `setToggles`：只改设置值并返回快照；不影响当前阶段冻结时长（铁律 3）。
 * - 主进程推送 `timer.changed` 允许 250ms–5s 节流；状态变化必须立即推。
 */
export interface TimerApi {
  get(): Promise<Result<TimerSnapshotDto>>;
  start(): Promise<Result<TimerSnapshotDto>>;
  pause(): Promise<Result<TimerSnapshotDto>>;
  resume(): Promise<Result<TimerSnapshotDto>>;
  stop(): Promise<Result<TimerSnapshotDto>>;
  skip(): Promise<Result<TimerSnapshotDto>>;
  setDurations(input: TimerDurationsInput): Promise<Result<TimerSnapshotDto>>;
  setToggles(input: TimerTogglesInput): Promise<Result<TimerSnapshotDto>>;
}

/* --------------------------------------------------------------------- *
 * AI 助手（阶段 6，R10/R19）
 *
 * 三条铁律（p1r 实现、p2s 消费）：
 * 1. **API Key 只在主进程使用 safeStorage 加密存到 userData**；契约里只有 `setApiKey` / `keyStatus` /
 *    `clearApiKey` 三条命令，**Key 明文不进任何 DTO、不进日志、不进仓库**（`keyStatus` 只回
 *    `configured` 与 `model`，绝不回 Key）。
 * 2. **写操作必须先预览、用户确认后才执行**；查询与页面导航可直接执行（R10）。
 * 3. `confirm` 必须按**预览锁定的版本**执行——目标被改过就返回 `STALE_VERSION` 并要求重新预览；
 *    **同一操作 ID（stepId）重放返回同一结果（幂等）**，不同载荷复用同一 ID 要拒绝。
 * --------------------------------------------------------------------- */

export type ChatRole = 'user' | 'assistant';

/** 助手消息的系统事实标记（主进程按本轮实际发生的事写入，见 ChatMessageDto.actions）。 */
export type ChatMessageAction = 'plan' | 'query' | 'none';

export interface ChatMessageDto {
  id: string;
  seq: number;                       // 会话内自增顺序（升序展示）
  role: ChatRole;
  body: string;                      // Markdown 文本
  requestState: 'done' | 'failed' | 'pending';  // pending = 模型请求进行中（本轮同步调用，UI 可显示占位）
  createdAt: string;
  retryText?: string;                // 旧回复没有实际计划时，供用户手动重发
  planId: string | null;             // 该条回复产生的计划；无计划为 null
  /**
   * 系统事实标记（仅助手消息）：由主进程按这一轮**实际**发生了什么写入，不依赖模型措辞。
   * - `plan`：生成了待确认计划（用户确认后才会执行写操作）；
   * - `query`：只调用了查询工具（未修改任何数据）；
   * - `none`：只回复了文字、未调用任何工具（未修改任何数据；正文由主进程加「未执行任何操作：」前缀）。
   * 旧消息无此字段（undefined）。
   */
  actions?: ChatMessageAction;
}

/**
 * AI 可调用的工具名（**共 24 个**，按「查询 / 写」两组；E 波验收 #7 扩展；后补重命名/删除、
 * 期限/优先级、删时间块、任务详情、文档修改与入库、网址入库、空闲时间）。
 *
 * **查询类（可直接执行，无需确认）**：
 * - `board.get`：读某日白板（事项卡/文档卡）；
 * - `calendar.range`：读日历区间（日程/截止/弹性块）；
 * - `calendar.free`：查某天（默认今天）的空闲时段（扣除定时日程与弹性块）；
 * - `item.listTray`：读便签框；
 * - `item.detail`：读某事项详情（状态/截止/预计/已安排/实际投入/时间块）；
 * - `resource.search`：检索资源库。
 *
 * **写类（必须先生成 `pending` 计划、用户确认后才执行；不接受"直接执行"）**：
 * - `item.createPlainNote`（新建便签）
 * - `item.createTask`（新建任务）
 * - `item.transition`（改任务状态）
 * - `item.record`（记投入/复盘）
 * - `item.rename`（重命名任务：只改标题；复用既有 `item.updateContent`）
 * - `item.delete`（删除独立任务/普通便签：未归档的先移出白板卡片再删除；已归档的直接永久删除；
 *   复用既有 `board.remove` + `item.delete`；不对便签本/子任务/重复实例开放）
 * - `item.updateDeadline`（改/清截止日期、截止时刻与优先级；复用既有 `item.updateDeadline`）
 * - `block.save`（新建/改弹性块）
 * - `block.delete`（删除弹性时间块；只删计划时段，不动任务与投入；复用既有 `block.delete`）
 * - `document.create`（新建文档）
 * - `document.save`（改文档标题/正文；复用既有 `document.save`）
 * - `document.archive`（把文档存入资源库；复用既有 `document.archive`）
 * - `calendar.saveEvent`（新建/改期固定日程；复用既有 `calendar.saveEvent` 命令）
 * - `calendar.deleteEvent`（删除单次日程；复用既有命令；**仍遵 R23：不删联建便签**）
 * - `event.createLinkedNote`（给日程联建便签；复用既有命令）
 * - `resource.link`（资源关联到事项；复用既有命令）
 * - `resource.unlink`（解除资源关联；复用既有命令）
 * - `resource.addUrl`（把 http/https 网址存入资源库；复用既有 `resource.addUrl`）
 *
 * 约束：
 * 1. 新增工具**只允许调用既有业务服务**（与 IPC 命令同一套 service），**不新写 SQL**、不绕过版本锁；
 * 2. 写类工具在 `preview` 里必须带**目标当前 `expectedVersion`**（新建类为 `null`）以及人类可读的
 *    `before` / `after`；`calendar.deleteEvent` 的 preview **额外带 `linkedNoteCount`**
 *    （R23：删除前要知道会影响几张联建便签，便于 UI 提示）；
 * 3. **不提供删除资源工具**（破坏性过大，需单独决策，不进本轮）；`resource.delete` 不是合法 `AiToolName`。
 * 4. 文档类写工具（`document.save` / `document.archive`）锁的是**文档版本**（`preview.docId` +
 *    `expectedVersion`）；`block.delete` 锁的是**块版本**（`preview.blockId`）。
 */
export type AiToolName =
  // 查询类（直接执行）
  | 'board.get'
  | 'calendar.range'
  | 'calendar.free'
  | 'item.listTray'
  | 'item.detail'
  | 'resource.search'
  // 写类（预览 + 确认后执行）
  | 'item.createPlainNote'
  | 'item.createTask'
  | 'item.transition'
  | 'item.record'
  | 'item.rename'
  | 'item.delete'
  | 'item.updateDeadline'
  | 'block.save'
  | 'block.delete'
  | 'document.create'
  | 'document.save'
  | 'document.archive'
  | 'calendar.saveEvent'
  | 'calendar.deleteEvent'
  | 'event.createLinkedNote'
  | 'resource.link'
  | 'resource.unlink'
  | 'resource.addUrl';

/**
 * 计划中的一步（一个工具调用）。
 * - `id` 是**稳定的操作 ID**：`confirm`/`cancelStep`/`retryStep` 都按它定位；**重放同一 ID 返回同一结果**
 *   （幂等，p1r 用操作表记录已执行结果）；不同载荷复用同一 ID → `INVALID_INPUT`。
 * - `argsPreview` 是人类可读的一行摘要；`preview` 是拟议变更（前后值 + 用于版本锁定的 `expectedVersion` 等）。
 * - `state='pending'` 表示等待用户确认；查询类步骤可直接 `running→done`。
 * - **`preview` 形状约定（写类工具）**：必须包含 `expectedVersion`（目标当前版本；**新建类为 `null`**）
 *   与人类可读的 `before` / `after`；`calendar.deleteEvent` 额外含 `linkedNoteCount`（该日程的联建便签数）。
 */
export interface AiStepDto {
  id: string;
  planId: string;
  ordinal: number;
  tool: AiToolName;
  argsPreview: string;               // 人类可读的一行摘要（如「把『复习』标记完成于 12-13」）
  preview: Record<string, unknown>;  // 拟议变更（写类：expectedVersion + before/after；deleteEvent 另带 linkedNoteCount）
  state: 'pending' | 'running' | 'done' | 'failed' | 'cancelled';
  errorMessage: string | null;
}

export interface AiPlanDto {
  id: string;
  messageId: string;                 // 产生该计划的 assistant 消息
  state: 'pending' | 'done' | 'partial' | 'cancelled';
  steps: AiStepDto[];
}

export interface MemoryDto {
  id: string;
  text: string;
  topic: string;
  updatedAt: string;
}

export interface MemoryCandidateDto {
  id: string;
  summary: string;
  topic: string;
  observationCount: number;
  lastOfferedAt: string | null;
}

export interface DailyBriefDto {
  day: Day;
  state: 'pending' | 'done' | 'failed';
  message: ChatMessageDto | null;    // 当天简报（未生成/失败时 null）
}

export interface AiStateDto {
  plans?: AiPlanDto[];              // 按创建顺序，历史计划仍可独立处理
  messages: ChatMessageDto[];        // 按 seq 升序
  plan: AiPlanDto | null;            // 当前会话里的计划（无则 null）
  memories: MemoryDto[];
  candidates: MemoryCandidateDto[];
}

/** `ai.send` 的结果：用户消息 + 助手回复（可能多条）+ 产生的计划。 */
export interface AiSendResult {
  userMessage: ChatMessageDto;
  replies: ChatMessageDto[];
  plan: AiPlanDto | null;
}

/** `ai.retryMessage` 的结果：重新生成得到的助手回复。 */
export interface AiRetryMessageResult { replies: ChatMessageDto[] }

/** `ai.keyStatus`：**绝不含 Key 明文**，只回是否已配置与当前模型名。 */
export interface AiKeyStatusDto { configured: boolean; model: string | null }

/**
 * 创建/修改固定日程（新建与修改共用；改期也走这里，单次改期保留 id）。
 * - `id` 省略 = 新建；id 存在时必须带 `expectedVersion`（版本不符 → `STALE_VERSION`）。
 * - `allDay = true`：`startLocal/endLocal` 必须为 null（或省略）。
 * - `allDay = false`：`startLocal/endLocal` 必填，本地 `YYYY-MM-DDTHH:mm`，且 `endLocal > startLocal`。
 */
export interface SaveEventInput {
  course?: import('./courses').CourseInfo;
  isPoint?: boolean;
  id?: string;
  eventDay: Day;
  title: string;                    // trim 后 1–200
  description?: string;
  allDay: boolean;
  startLocal?: string | null;
  endLocal?: string | null;
  expectedVersion?: number;         // id 存在时必填
}

/**
 * 弹性时间块（`plan_block`）：把一个任务在日历上安排成一段可执行时间。
 * 同一任务可以有多段块，允许跨日（例如 22:00 → 次日 01:00）。
 *
 * 五条边界（阶段 3 波 2 契约，p1k/p2k 以此实现）：
 * 1. **只有 `task` / `child` / `repeat` 可排期**；`plain` / `book` 排期 → `INVALID_INPUT`。
 * 2. `endLocal` 必须 **> `startLocal`**；允许跨到次日（跨午夜）。
 * 3. **交集为正长度才算重叠**：端点相接（一方的 endLocal == 另一方的 startLocal）**不算**重叠。
 * 4. 冲突**不阻止保存**：与固定日程/其它块重叠时保存仍成功，只在 `SaveBlockResult.overlaps` 里上报。
 * 5. **修改块不改变任务内容与完成状态**（R04）：不动 item 的 title/bodyMd/status/archived。
 */
export interface PlanBlockDto {
  id: string;
  itemId: string;                   // 仅可排期类型：task / child / repeat
  startLocal: string;               // 本地 'YYYY-MM-DDTHH:mm'
  endLocal: string;                 // 必须 > startLocal；允许落在次日（跨午夜）
  version: number;
}

/**
 * 保存弹性时间块（新建与修改共用）。
 * - `id` 省略 = 新建；带 id 时 `expectedVersion` 必填（版本不符 → `STALE_VERSION`）。
 * - 校验：仅 `task`/`child`/`repeat` 可排期（`plain`/`book` → `INVALID_INPUT`）；
 *   `endLocal > startLocal`（允许跨日）。
 */
export interface SaveBlockInput {
  id?: string;
  itemId: string;
  startLocal: string;
  endLocal: string;
  expectedVersion?: number;
}

/**
 * 一次保存后与该块重叠的对方：固定日程（`kind='event'`）或其它弹性块（`kind='block'`）。
 * - **交集只有正长度才上报**：端点相接不算重叠。
 * - `overlapStartLocal/overlapEndLocal` 是交集区间（半开，正长度）。
 * - `itemId` 仅 `kind='block'` 有值（块所属任务）；固定日程为 `null`。
 */
export interface BlockOverlapDto {
  kind: 'event' | 'block';          // 与固定日程重叠 / 与其它弹性块重叠
  id: string;                       // 对方 id
  title: string;                    // 日程标题或块所属任务标题
  itemId: string | null;            // 块的重叠对象才有
  startLocal: string;               // 对方完整区间起点
  endLocal: string;                 // 对方完整区间终点
  overlapStartLocal: string;        // 交集区间（正长度才会上报）
  overlapEndLocal: string;
}

/**
 * 保存弹性块的结果。
 * **冲突不阻止保存**：除校验/版本失败外保存总是成功；`overlaps` 只是保存后要展示给用户的冲突提示。
 * 排序约定：按 `overlapStartLocal`、`kind`、`id` 升序（稳定，便于 UI 渲染与测试断言）。
 */
export interface SaveBlockResult {
  block: PlanBlockDto;
  overlaps: BlockOverlapDto[];
}

export type AppErrorCode =
  | 'INVALID_INPUT' | 'STALE_VERSION' | 'REFERENCED' | 'BUSY' | 'IO_FAILED' | 'API_FAILED'
  | 'NOT_IMPLEMENTED';                       // 本轮 P0 桩用，P1 实现后不再返回

export interface AppError {
  code: AppErrorCode;
  message: string;                           // 可直接展示给用户的中文原因
  retryable: boolean;
  conflict?: unknown;                        // 冲突对象，例如最新 version 或重叠项
}

export type Result<T> = { ok: true; data: T } | { ok: false; error: AppError };

export interface AppApi {
  app: { today(): Promise<Result<Day>> };
  item: {
    createPlainNote(input: CreatePlainNoteInput): Promise<Result<ItemDto>>;
    createTask(input: CreateTaskInput): Promise<Result<ItemDto>>;
    listTray(day: Day): Promise<Result<ItemDto[]>>;
    transition(input: TransitionInput): Promise<Result<TransitionResult>>;
    record(input: WorkLogInput): Promise<Result<RecordResult>>;
    detail(itemId: string): Promise<Result<ItemDetailDto>>;
    listArchived(): Promise<Result<ArchivedItemsDto>>;
    /**
     * 恢复归档项。
     * - **仅 `archived=true` 的事项可恢复**；活动项（archived=false）返回 `INVALID_INPUT`，不得静默成功。
     * - 成功：`archived` 置回 `false`；若 `status` 为 `'done'` 或 `'cancelled'`，**同时写一条状态变更回 `'pending'`**
     *   （`effectiveDay = 今天`、`reason = '从归档恢复'`、`reversesId = null`），并通过返回值的 `change` 带回；
     *   未改状态时 `change = null`。
     * - `work_log` 与既有状态变更历史**全部保留**，恢复不删除任何记录。
     * - `expectedVersion` 与服务端版本不符 → `STALE_VERSION`，`conflict` 带最新事项。
     */
    restore(input: RestoreInput): Promise<Result<RestoreResult>>;
    /**
     * 永久删除（不可撤销、无回收站）。
     * - 默认仅允许归档项。显式提供 trayDay 时，仅允许该日便签框内的独立便签或任务。
     * - **级联删除**该事项的 `board_card`（所有日期）、`task_change`、`work_log`；
     *   `kind='book'` 时连带其全部子任务（及其卡片与记录）。
     * - `expectedVersion` 与服务端版本不符 → `STALE_VERSION`，`conflict` 带最新事项。
     */
    delete(input: DeleteInput): Promise<Result<void>>;
    /**
     * 改/清事项期限（任务端排期入口）。
     * - `dueDay = null` = 清除期限；允许补记过去的日期。
     * - **只改 `due_day` 并 `version + 1`**：不动状态、归档、板上卡片、弹性块、重复规则；
     *   返回更新后的 `ItemDto`（详情里的 work_log / 排期不变）。
     * - `dueDay` 非法 → `INVALID_INPUT`；`expectedVersion` 不符 → `STALE_VERSION`（`conflict` 带最新事项）。
     */
    updateDeadline(input: UpdateDeadlineInput): Promise<Result<ItemDto>>;
    updateContent(input: UpdateContentInput): Promise<Result<ItemDto>>;
  };
  board: {
    get(day: Day): Promise<Result<BoardSnapshotDto>>;
    place(input: PlaceCardInput): Promise<Result<BoardCardDto>>;
    move(input: MoveCardInput): Promise<Result<BoardCardDto>>;
    remove(input: RemoveCardInput): Promise<Result<void>>;
    /**
     * 在指定日的白板上放一张**文档卡**（目标为文档：`itemId=null`、`docId=docId`）。
     * - 未归档文档（`archived=false`）**只能放在其 `homeDay` 那块板**；已归档文档可跨日引用（R26）。
     * - 同日同文档重复摆放应幂等返回原卡（与事项卡一致），坐标夹紧规则同 `board.place`。
     */
    placeDocument(input: { day: Day; docId: string; x: number; y: number; w: number; h: number }): Promise<Result<BoardCardDto>>;
    /**
     * 从某日的白板上移除一张**文档卡**（`docId` 那张卡）。
     * - **只移除该日的那张卡**；**文档本身与版本历史不动**（R26：移除引用不删原文）；
     *   已归档文档被移除后仍可从资源库引用。
     * - 该日没有这张卡（或本来就没放过）→ **幂等成功**，与 `board.remove` 的事项语义一致，不报错。
     * - 不删除文档：删除共享正文属于后续“删除影响核对”范围，本命令不含。
     */
    removeDocument(input: { day: Day; docId: string }): Promise<Result<void>>;
    /**
     * 改卡片**尺寸**（事项卡与文档卡都适用）。
     * - **只改 `w`/`h` 并 `version + 1`**：`x`/`y` 不动、卡的目标（`itemId`/`docId`）不变；
     * - `w`/`h` 必须在 `(0, 1]`（相对板面比例）；**超出夹紧到板内（卡边不出板）**；
     * - 版本不符 → `STALE_VERSION`（`conflict` 带最新卡）。
     */
    resizeCard(input: { cardId: string; w: number; h: number; expectedVersion: number }): Promise<Result<BoardCardDto>>;
  };
  book: {
    create(input: CreateBookInput): Promise<Result<BookSummaryDto>>;
    addChild(input: AddChildInput): Promise<Result<ItemDto>>;
    listTray(): Promise<Result<BookSummaryDto[]>>;
    detail(bookId: string): Promise<Result<BookDetailDto>>;
    confirmDone(input: ConfirmBookDoneInput): Promise<Result<BookSummaryDto>>;
  };
  series: {
    updateTaskRule(input: UpdateTaskRuleInput): Promise<Result<Day>>;
    create(input: CreateRepeatInput): Promise<Result<SeriesDto>>;
    skip(input: { seriesId: string; originDay: Day }): Promise<Result<void>>;
    /**
     * 创建重复日程（返回 `kind='event'` 的 SeriesDto）。
     * 标签统一由 `shared/repeat.ts` 的 `formatRepeatRule` 生成；本轮不支持跨午夜。
     */
    createEvent(input: CreateEventSeriesInput): Promise<Result<SeriesDto>>;
  };
  calendar: {
    /**
     * 取区间内的固定日程与截止提醒。
     * - **`startDay` 与 `endDay` 两端都含**；实现按 `[startDay, endDay + 1 天)` 查询。
     * - `deadlines` 只是 `item.due_day` 的投影，**不占时间轴、不参与空闲计算**；
     *   其 `statusOnDay` 沿用 `board.get` 的按日折叠口径。
     */
    range(input: { startDay: Day; endDay: Day }): Promise<Result<CalendarRangeDto>>;
    recognizeCourses(input: import('./courses').CourseRequest): Promise<Result<import('./courses').CoursePreview>>;
    importCourses(input: import('./courses').CourseImport): Promise<Result<import('./courses').CourseResult>>;
    saveEvent(input: SaveEventInput): Promise<Result<FixedEventDto>>;
    /**
     * 删除固定日程。
     * **不做级联删除联建便签**（R23）：日程删除后便签保留；UI 在删除前先 `event.linkedNotes` 查数量并提示。
     * 版本不符 → `STALE_VERSION`。
     */
    deleteEvent(input: { id: string; expectedVersion: number }): Promise<Result<void>>;
    /**
     * 全部可排期候选：未归档的 `task`/`child`/`repeat`（**不受「今天板上」限制**，全库范围）。
     * 按 `kind`（task → child → repeat）、`title` 升序；无参数。
     */
    candidates(): Promise<Result<SchedulableItemDto[]>>;
  };
  event: {
    /** 某固定日程的联建便签（R23）；`notes` 按创建时间升序（同时刻按 id）。日程不存在 → `INVALID_INPUT`。 */
    linkCandidates(input: { query: string }): Promise<Result<ItemDto[]>>;
    linkNote(input: { eventId: string; itemId: string }): Promise<Result<void>>;
    linkedNotes(input: { eventId: string }): Promise<Result<LinkedNotesDto>>;
    /**
     * 新建联建便签并关联到固定日程（R23）。
     * - `kind` 仅 `plain`/`task`；`task` 必填 `title`（1–200），`plain` 忽略 `title`；
     * - **新便签收入便签框**（不自动上板；用户自己决定放到哪天）；
     * - 返回创建出的 `ItemDto`（含 id/version）。
     */
    createLinkedNote(input: CreateLinkedNoteInput): Promise<Result<ItemDto>>;
    /**
     * 解除日程与便签的关联（R23）。
     * - **只解除关联、不删便签**（便签仍留在便签框/板上；R23：删除仅解除联系、保留便签）；
     * - 未关联时**幂等成功**；日程或事项不存在 → `INVALID_INPUT`。
     */
    unlinkNote(input: { eventId: string; itemId: string }): Promise<Result<void>>;
  };
  block: {
    /**
     * 保存弹性时间块（新建/修改）。
     * - **冲突不阻止保存**：`overlaps` 只是保存后的冲突提示（与固定日程/其它块）。
     * - 仅 `task`/`child`/`repeat` 可排期；`endLocal > startLocal`（允许跨日）。
     * - **修改块不改变任务内容与完成状态**（R04）；带 id 时 `expectedVersion` 必填。
     */
    save(input: SaveBlockInput): Promise<Result<SaveBlockResult>>;
    /** 删除弹性时间块（只删块，不动任务本身）；版本不符 → `STALE_VERSION`。 */
    delete(input: { id: string; expectedVersion: number }): Promise<Result<void>>;
  };
  document: {
    /**
     * 新建文档（**不建卡**；卡由 `board.placeDocument` 建）。
     * `homeDay` = 所属白板日；正文只存 Markdown 源文；`archived=false`。
     */
    create(input: SaveDocumentInput): Promise<Result<DocumentDto>>;
    /**
     * 保存正文新版本：必须带 `id` + `expectedVersion`（不符 → `STALE_VERSION`）；
     * 旧版本保留为 revision；只存 Markdown 源文。
     */
    save(input: SaveDocumentInput): Promise<Result<DocumentDto>>;
    /** 文档详情：`doc` + 历史版本（`revisions` 按 version 倒序，最新在前）。 */
    detail(docId: string): Promise<Result<DocumentDetailDto>>;
    /**
     * 归档到资源库：`archived=1`，**不删除原卡**（R26，原白板卡原位保留）。
     * 归档后才能跨日/跨卡引用；版本不符 → `STALE_VERSION`。
     */
    archive(input: { id: string; expectedVersion: number }): Promise<Result<DocumentDto>>;
  };
  resource: {
    /**
     * 弹系统文件选择器并把选中的文件导入资源库。
     * - **由主进程弹选择器，renderer 不传路径**（技术路线：preload 只桥接允许的调用）。
     * - 选定即复制；中断可重来；同内容（内容哈希）只存一份副本，命中时 `deduped=true`。
     * - 用户源文件永不进入删除队列。
     */
    pickAndImport(): Promise<Result<ImportedResourceDto[]>>;
    /** 添加网址资源（仅 `http`/`https`；其它协议 → `INVALID_INPUT`）。 */
    addUrl(input: { name: string; url: string }): Promise<Result<ResourceDto>>;
    /**
     * 资源列表：`filter` 省略 = `'all'`；`query` 按名称子串匹配（大小写与 NFKC 归一化）。
     * 本轮不做全文检索（波 3 再做）；`unlinked` = 尚未关联任何事项的资源。
     */
    list(input: { filter?: ResourceFilter; query?: string }): Promise<Result<ResourceDto[]>>;
    /**
     * 资源检索：名称（NFKC 归一化 + 大小写折叠）+ 正文（FTS5）合并。
     * - **空查询（trim 后为空）→ `INVALID_INPUT`**；`filter` 省略 = `'all'`。
     * - **中文按二元词切分**（不要按空格切），拉丁按词；排序「完全匹配 → 前缀 → 子串 → 二元组相似度」，
     *   再合并正文命中；正文命中不给正文全文，只给 `snippet`。
     */
    search(input: { query: string; filter?: ResourceFilter }): Promise<Result<ResourceSearchHitDto[]>>;
    /** 列出资源的全部引用（**含归档事项与文档卡**），供解除关联与删除前核对。 */
    listLinks(input: { resourceId: string }): Promise<Result<ResourceLinkDto[]>>;
    /**
     * 按**事项**查它关联的全部资源（`listLinks` 的反方向；任务卡「关联资源 · N」用）。
     * - 返回该事项关联的全部资源，**按 `createdAt` 升序**（同时刻再按 id 升序，稳定）；
     * - **无关联 → 空数组**（`ok: []`），**不是错误**；
     * - 事项不存在（或已永久删除）→ `INVALID_INPUT`。
     */
    listForItem(input: { itemId: string }): Promise<Result<ResourceDto[]>>;
    /** 把资源关联到事项；已关联时幂等成功。 */
    link(input: LinkResourceInput): Promise<Result<void>>;
    /** 解除资源与事项的关联；未关联时幂等成功（不报错）。 */
    unlink(input: LinkResourceInput): Promise<Result<void>>;
    /**
     * 删除资源。
     * - **有引用时拒绝**：返回 `REFERENCED`（**预期错误，不是崩溃**），`error.conflict` 携带
     *   `ResourceDeleteImpactDto` 清单，UI 应展示清单而非报错崩溃。示例：
     *   `{ ok:false, error:{ code:'REFERENCED', message:'还有 2 处引用，先解除关联再删除', retryable:false,
     *      conflict:{ links:[{ itemId:'i1', title:'复习', kind:'task', parentTitle:null,
     *      archived:true, cardDays:['2026-12-01'] }], docCardDays:['2026-12-03'], assetShared:false } } }`
     * - 只有**零引用**才删除库内记录；**用户源文件永不删除**；磁盘副本按引用计数进入**回收队列**
     *   （后台清理，本命令返回前不删除）。
     * - `expectedVersion` 可选：传入则校验，不符 → `STALE_VERSION`。
     */
    delete(input: { resourceId: string; expectedVersion?: number }): Promise<Result<void>>;
    /**
     * 打开资源（交给系统默认程序 / 系统浏览器；应用内不做预览）。
     * - `kind='file'` → 打开**库内副本**（`assets/<storage_key>`），**绝不使用用户原始路径**
     *   （用户移动/删除源文件不影响打开）；**副本缺失 → `IO_FAILED`**，message 要给可读原因
     *   （如「副本已丢失，请重新导入」）。
     * - `kind='url'` → 用系统浏览器打开 `canonicalUrl`；**只允许 `http`/`https`**
     *   （导入时已校验，这里**再校验一次**；其它协议 → `INVALID_INPUT`）。
     * - `kind='markdown'` → 本轮返回 `INVALID_INPUT`（文档走全文窗，不打开系统程序）。
     * - 其它打开失败（文件关联缺失、系统调用失败等）→ `IO_FAILED`（可读 message）。
     */
    open(input: { resourceId: string }): Promise<Result<void>>;
    /** 系统另存为，用户取消时返回 false。 */
    export(input: { resourceId: string }): Promise<Result<boolean>>;
  };
  timer: TimerApi;
  ai: {
    /** 拉取 AI 会话状态：消息（按 seq 升序）、当前计划、长期记忆、记忆候选。 */
    state(): Promise<Result<AiStateDto>>;
    /**
     * 发送一条用户消息并**同步**调模型。
     * - 失败 → `API_FAILED`（用户消息保留，`requestState='failed'`），UI 可重试；
     * - 写操作只生成 `plan`（步骤 `pending`）等用户确认；查询/导航类步骤可直接执行并回填结果；
     * - 返回 `userMessage` 与本次 `replies`（assistant 回复可能多条）。
     */
    send(input: { text: string }): Promise<Result<AiSendResult>>;
    /**
     * 确认执行计划中的步骤（写操作必须经过这里）。
     * - 省略 `stepIds` = 确认全部 `pending` 步骤；传了则只处理其中仍为 `pending` 的项；
     * - **按每个步骤 `preview` 里锁定的版本执行**：目标（事项/块/文档等）在预览后被改过 →
     *   `STALE_VERSION`（`conflict` 带最新对象），并要求用户**重新预览**，不得强写；
     * - **幂等**：同一 `stepId` 重放返回同一结果（不重复执行）；不同载荷复用同一 `stepId` → `INVALID_INPUT`；
     * - 返回最新 `AiPlanDto`（步骤状态 + 各步骤错误）。
     */
    confirm(input: { planId: string; stepIds?: string[] }): Promise<Result<AiPlanDto>>;
    /** 取消一个仍为 `pending` 的步骤（`state='cancelled'`）；已执行步骤不可取消。返回最新计划。 */
    cancelStep(input: { stepId: string }): Promise<Result<AiPlanDto>>;
    /** 重试一个 `failed` 步骤（重新按原 `preview` 执行；仍走版本校验与幂等）。返回最新计划。 */
    retryStep(input: { stepId: string }): Promise<Result<AiPlanDto>>;
    /**
     * 清空当前会话：移除消息、计划、未确认操作。
     * **不删除业务结果**（已确认执行的写操作产物保留）、**不删长期记忆**、**不删当日简报标记**。
     */
    clearSession(): Promise<Result<void>>;
    /** 重试一条失败的 assistant 请求（按原用户消息重新生成）；返回新回复。 */
    retryMessage(input: { messageId: string }): Promise<Result<AiRetryMessageResult>>;
    /** 取当日简报：当天已有则返回，无则生成（生成失败 `state='failed'` + 可重试）。 */
    brief(): Promise<Result<DailyBriefDto>>;
    /**
     * 设置 API Key（覆盖已有）。
     * **主进程只用 safeStorage 加密存到 userData**；`key` 明文仅出现在本命令入参，
     * **不进任何 DTO、不进日志、不进仓库**。返回 `{ configured: true }`（不回 Key）。
     */
    setApiKey(input: { key: string }): Promise<Result<{ configured: boolean }>>;
    /** Key 是否已配置 + 当前模型名（**绝不返回 Key 明文**）。 */
    keyStatus(): Promise<Result<AiKeyStatusDto>>;
    /** 清除本地保存的 Key（safeStorage 密文一并删除）。 */
    clearApiKey(): Promise<Result<void>>;
    memoryList(): Promise<Result<MemoryDto[]>>;
    /** 新增一条长期记忆（trim 后非空；topic 可空字符串）。 */
    memoryAdd(input: { text: string; topic: string }): Promise<Result<MemoryDto>>;
    memoryUpdate(input: { id: string; text: string }): Promise<Result<MemoryDto>>;
    memoryRemove(input: { id: string }): Promise<Result<void>>;
    /** 清空全部长期记忆（不可撤销）。 */
    memoryClear(): Promise<Result<void>>;
    /** 确认一条候选记忆：转正为 MemoryDto（候选移除）。 */
    memoryConfirmCandidate(input: { id: string }): Promise<Result<MemoryDto>>;
    /** 跳过一条候选记忆（候选移除；不转正）。 */
    memorySkipCandidate(input: { id: string }): Promise<Result<void>>;
  };
  zone: {
    /** 某日分区：按 `zOrder, id` 升序；**分区按日独立**，只返回该日期。 */
    list(input: { day: Day }): Promise<Result<ZoneDto[]>>;
    /**
     * **整天整体替换**该日分区（空数组 = 该日无分区）：传入的分区全部重新生成 id。
     * - **只替换该日分区**：其它日期、便签/卡片位置、日程都不动；
     * - 坐标/尺寸沿用板内夹紧口径（`x+w<=1`、`y+h<=1` 等由实现保证）。
     * - `zOrder` 由实现按传入顺序重排（从 0 起），避免调用方自行维持。
     */
    replaceDay(input: { day: Day; zones: ZoneInput[] }): Promise<Result<ZoneDto[]>>;
  };
  preset: {
    /** 全部预设；按 `name` 升序（同时刻按 createdAt、id 稳定）。 */
    list(): Promise<Result<ZonePresetDto[]>>;
    /**
     * 保存预设：**同名覆盖**（以 `name` 为唯一键——存在则整体替换 `zones` 并保留原 `id/createdAt`，
     * 不存在则新建）；只存分区属性，**不含便签、装饰与日程**。
     * 名称 trim 后 1–50，非法 → `INVALID_INPUT`。
     */
    save(input: { name: string; zones: ZoneInput[] }): Promise<Result<ZonePresetDto>>;
    /** 删除预设；**若它是默认预设，同时清空默认**（`settings.defaultPresetId = null`）。不存在 → 幂等成功。 */
    remove(input: { id: string }): Promise<Result<void>>;
    /**
     * 把预设复制成该日 `zone` 行，返回该日最新分区。
     * - `presetId = null` = 无分区：**清空该日分区**；
     * - **只替换该日分区**，不动其它日期与便签/卡片位置（边界 ③）。
     */
    applyToDay(input: { presetId: string | null; day: Day }): Promise<Result<ZoneDto[]>>;
  };
  settings: {
    /**
     * 应用设置（D1 只有默认预设）。
     * `defaultPresetId` **只决定「尚未建立的白板」初始化**：不回溯修改历史板（边界 ④）。
     */
    get(): Promise<Result<AppSettingsDto>>;
    setCloseToTray(enabled: boolean): Promise<Result<void>>;
    /**
     * 设置默认预设；`presetId = null` 清除默认。
     * 只影响**之后新建立的白板**，已存在的白板（含今日已有分区/卡片的板）不会被重排。
     * 传入不存在的预设 id → `INVALID_INPUT`。
     */
    setDefaultPreset(input: { presetId: string | null }): Promise<Result<void>>;
  };
  decor: {
    /**
     * 该日生效的装饰清单：读 `effective_day <= day` 的**最近一版**（无版本 → 空数组）。
     * 装饰**跨日期共享**；返回项的 `url` 为 `asset://<storage_key>`，渲染器直接给 `<img src>`。
     */
    list(input: { day: Day }): Promise<Result<DecorEntryDto[]>>;
    /**
     * 主进程弹图片选择器 → 复制进 `assets/`（流式复制 + sha256 去重，与资源导入同机制），
     * **只建/复用 `asset`，不建 resource 行**（装饰图片不进资源库列表）。
     * 返回 `PickedImageDto`（含 `asset://` url 与像素尺寸）。
     */
    pickImage(): Promise<Result<PickedImageDto>>;
    /**
     * 在**今天**写一版完整装饰清单（覆盖今天的版本；`entries` 为空 = 今天起无装饰）。
     * - 只写「今天」这一版，历史板各自读旧版（边界 ①）；
     * - 被移除的条目只从该日版本中消失，**不动 `asset`**（边界 ②）；
     * - 条目里的 `decorId` 由调用方提供并跨版本稳定。
     */
    saveToday(input: { entries: DecorInput[] }): Promise<Result<DecorEntryDto[]>>;
  };
}

/**
 * preload 暴露给渲染器的 `window.api` 形状：`timer` 在 8 条 invoke 命令之外，
 * 另有**单向事件订阅** `onChange(listener)`（返回退订函数；主进程用 `timer.changed` 推送）。
 */
export interface WindowApi extends AppApi {
  timer: TimerApi & { onChange(listener: TimerListener): () => void };
}
