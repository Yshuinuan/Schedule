/**
 * 独立任务的展示文案与新建表单校验（纯函数，供 StickyNoteCard / NoteTray /
 * CreateNoteDialog 与单测共用）。
 *
 * 规则来源：视觉 4.3 节（纸面两行属性）、P1b 契约（title 1–200、priority 0–3、
 * estimateMin 1–10000 的整数分钟、dueDay 合法本地日期或 null）。
 */
import type {
  CreateBookInput,
  CreateEventSeriesInput,
  CreateRepeatInput,
  CreateTaskInput,
  Day,
  ItemDto,
  SaveEventInput,
} from '../../shared/api'
import { isValidDay } from '../../shared/date'

export type NoteType =
  | 'plain'
  | 'task'
  | 'book'
  | 'repeat'
  | 'event'
  | 'eventSeries'
  | 'document'

/** 新建面板提交给页面的载荷：七条创建路径不混用。 */
export type CreateNotePayload =
  | { kind: 'plain'; bodyMd: string; onBoard?: boolean }
  | { kind: 'task'; input: CreateTaskInput; onBoard?: boolean }
  | { kind: 'book'; input: CreateBookInput }
  | { kind: 'repeat'; input: CreateRepeatInput }
  | { kind: 'event'; input: SaveEventInput }
  | { kind: 'eventSeries'; input: CreateEventSeriesInput }
  | { kind: 'document'; title: string; bodyMd: string }

export const TASK_TITLE_MAX = 200
export const ESTIMATE_MIN_MIN = 1
export const ESTIMATE_MIN_MAX = 10000

/** 优先级选项（D-010：0=未设置、1=低、2=中、3=高）。 */
export const PRIORITY_OPTIONS = [
  { value: 0, label: '未设置' },
  { value: 1, label: '低' },
  { value: 2, label: '中' },
  { value: 3, label: '高' },
] as const

const PRIORITY_LABELS: Record<number, string> = {
  0: '未设置',
  1: '低',
  2: '中',
  3: '高',
}

/** 截止日期展示：`2026-12-15` → `12 月 15 日`；null/非法 → `未设置`。 */
export function formatDueDay(day: Day | null | undefined): string {
  if (day === null || day === undefined || !isValidDay(day)) return '未设置'
  const month = Number(day.slice(5, 7))
  const date = Number(day.slice(8, 10))
  return `${month} 月 ${date} 日`
}

/** 预计工作量展示：60→`1 小时`、120→`2 小时`、30→`30 分钟`；null/非法 → `未设置`。 */
export function formatEstimateMin(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined) return '未设置'
  if (!Number.isInteger(minutes) || minutes <= 0) return '未设置'
  if (minutes % 60 === 0) return `${minutes / 60} 小时`
  return `${minutes} 分钟`
}

/** 优先级展示：0/1/2/3 → 未设置/低/中/高；其它值按未设置处理。 */
export function formatPriority(priority: number | null | undefined): string {
  if (priority === null || priority === undefined) return '未设置'
  return PRIORITY_LABELS[priority] ?? '未设置'
}

export interface TaskAttribute {
  key: 'due' | 'estimate' | 'priority' | 'resources'
  label: string
  value: string
}

/** 纸面两行属性（视觉 4.3）：截止 · 预计 / 优先级 · 关联资源。 */
export function taskAttributes(item: ItemDto, resourceCount = 0, boardDay?: Day): TaskAttribute[] {
  const result: TaskAttribute[] = []
  const due = item.dueDay
  if (due && isValidDay(due)) {
    const value = boardDay && due.slice(0, 4) !== boardDay.slice(0, 4)
      ? due.replaceAll('-', '/')
      : due.slice(5).replace('-', '/')
    result.push({ key: 'due', label: '截止', value: item.dueTime ? value + ' ' + item.dueTime : value })
  }
  const estimate = formatEstimateMin(item.estimateMin)
  if (estimate !== '未设置') result.push({ key: 'estimate', label: '预计', value: estimate })
  const priority = formatPriority(item.priority)
  if (priority !== '未设置') result.push({ key: 'priority', label: '优先级', value: priority })
  if (Number.isInteger(resourceCount) && resourceCount > 0) {
    result.push({ key: 'resources', label: '资源', value: String(resourceCount) })
  }
  return result
}

/** 新建面板里任务表单的原始输入（数字字段先按字符串保存，便于就地校验）。 */
export interface TaskFormValues {
  title: string
  bodyMd: string
  dueDay: string
  dueTime?: string
  /** 输入框可能是字符串；`<input type="number">` 的 v-model 会给出数字，两种都接受。 */
  estimateMin: string | number
  priority: number
}

export interface TaskFormResult {
  canCreate: boolean
  titleError: string | null
  dueDayError: string | null
  estimateError: string | null
  priorityError: string | null
  /** 全部通过时给出规范化后的创建入参；否则 null。 */
  input: CreateTaskInput | null
}

/**
 * 校验并规范化任务表单。
 * 错误原因均可直接展示在对应字段下方；创建按钮由 `canCreate` 控制禁用。
 */
export function validateTaskForm(values: TaskFormValues): TaskFormResult {
  const title = values.title.trim()
  let titleError: string | null = null
  if (title.length === 0) {
    titleError = '任务名不能为空'
  } else if (title.length > TASK_TITLE_MAX) {
    titleError = `任务名最多 ${TASK_TITLE_MAX} 字，当前 ${title.length} 字`
  }

  let dueDayError: string | null = null
  const dueDayText = values.dueDay.trim()
  if (dueDayText !== '' && !isValidDay(dueDayText)) {
    dueDayError = '截止日期格式不正确'
  } else if (values.dueTime && (!dueDayText || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(values.dueTime))) {
    dueDayError = '请先选择截止日期，再设置有效时刻'
  }

  let estimateError: string | null = null
  let estimateMin: number | null = null
  const estimateText = String(values.estimateMin).trim()
  if (estimateText !== '') {
    const parsed = Number(estimateText)
    if (!Number.isInteger(parsed)) {
      estimateError = '预计工作量需为整数分钟'
    } else if (parsed < ESTIMATE_MIN_MIN) {
      estimateError = '预计工作量需大于 0'
    } else if (parsed > ESTIMATE_MIN_MAX) {
      estimateError = `预计工作量最多 ${ESTIMATE_MIN_MAX} 分钟`
    } else {
      estimateMin = parsed
    }
  }

  const priorityError =
    Number.isInteger(values.priority) && values.priority >= 0 && values.priority <= 3
      ? null
      : '优先级取值不合法'

  const priority = priorityError === null ? values.priority : 0
  const canCreate =
    titleError === null && dueDayError === null && estimateError === null && priorityError === null

  return {
    canCreate,
    titleError,
    dueDayError,
    estimateError,
    priorityError,
    input: canCreate
      ? {
          title,
          bodyMd: values.bodyMd,
          dueDay: dueDayText === '' ? null : dueDayText,
          ...(values.dueTime ? { dueTime: values.dueTime } : {}),
          priority,
          estimateMin,
        }
      : null,
  }
}
