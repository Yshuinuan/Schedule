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

export interface BoardSnapshotDto {
  day: Day;
  cards: BoardCardDto[];                     // 按 zOrder, id 稳定排序
  items: ItemDto[];                          // 与 cards 同序、按 itemId 去重；只含当日板上卡片对应的事项（不含未上板事项）
}

export interface CreatePlainNoteInput { bodyMd: string }
export interface CreateTaskInput { title: string; bodyMd?: string; dueDay?: Day | null; priority?: number; estimateMin?: number | null }
export interface PlaceCardInput { day: Day; itemId: string; x: number; y: number; w: number; h: number }
export interface MoveCardInput { cardId: string; x: number; y: number; expectedVersion: number }
export interface RemoveCardInput { day: Day; itemId: string }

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
  };
  board: {
    get(day: Day): Promise<Result<BoardSnapshotDto>>;
    place(input: PlaceCardInput): Promise<Result<BoardCardDto>>;
    move(input: MoveCardInput): Promise<Result<BoardCardDto>>;
    remove(input: RemoveCardInput): Promise<Result<void>>;
  };
}
