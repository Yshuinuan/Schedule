export type Day = string;                    // 'YYYY-MM-DD'，本地日期，无时分秒
export type ItemKind = 'plain' | 'task' | 'child' | 'repeat' | 'book';
export type TaskStatus = 'pending' | 'in_progress' | 'done' | 'cancelled';

export interface ItemDto {
  id: string;
  kind: ItemKind;
  title: string;
  bodyMd: string;
  version: number;
  originDay: Day;
  dueDay: Day | null;
  priority: number;                          // 0=未设置、1=低、2=中、3=高（D-010）
  estimateMin: number | null;                // 预计工作量，整数分钟；null = 未设置
  status: TaskStatus;
  archived: boolean;
  trayOrder: number;
  parentId: string | null;
}

export interface BoardCardDto {
  id: string;
  boardDay: Day;
  itemId: string;
  x: number;                                 // 相对坐标 [0,1]，左上角
  y: number;
  w: number;                                 // 相对宽高，> 0
  h: number;
  zOrder: number;
  version: number;                           // D-001
}

export interface BoardItemDto extends ItemDto {
  statusOnDay: TaskStatus;                   // 该日生效状态：历史板显示“当天那次完成”，不是“现在已完成”
  statusChangeDay: Day | null;               // 决定该状态的变更发生在哪一天（可补记历史）；从未变更为 null
}

export interface BoardSnapshotDto {
  day: Day;
  cards: BoardCardDto[];                     // 按 zOrder, id 稳定排序
  items: BoardItemDto[];                     // 与 cards 同序、按 itemId 去重；只含当日板上卡片对应的事项（不含未上板事项）
}

export interface CreatePlainNoteInput { bodyMd: string }
export interface CreateTaskInput { title: string; bodyMd?: string; dueDay?: Day | null; priority?: number; estimateMin?: number | null }
export interface PlaceCardInput { day: Day; itemId: string; x: number; y: number; w: number; h: number }
export interface MoveCardInput { cardId: string; x: number; y: number; expectedVersion: number }
export interface RemoveCardInput { day: Day; itemId: string }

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
export interface WorkTotalsDto { actualMin: number; workLogCount: number }
export interface RecordResult { workLog: WorkLogDto; totals: WorkTotalsDto }
export interface ItemDetailDto {
  item: ItemDto;
  changes: TaskChangeDto[];                  // 按 effectiveDay, seq 升序
  workLogs: WorkLogDto[];                    // 按 workDay, createdAt 升序
  totals: WorkTotalsDto;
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
  };
  board: {
    get(day: Day): Promise<Result<BoardSnapshotDto>>;
    place(input: PlaceCardInput): Promise<Result<BoardCardDto>>;
    move(input: MoveCardInput): Promise<Result<BoardCardDto>>;
    remove(input: RemoveCardInput): Promise<Result<void>>;
  };
}
