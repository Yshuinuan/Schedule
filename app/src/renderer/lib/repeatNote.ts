/**
 * 重复任务的新建表单：字段值、校验、payload 规范化与预览文案。
 *
 * 规则标签**不在这里拼**：预览与最终 `ruleLabel` 一律调用 `shared/repeat.ts` 的
 * `formatRepeatRule(rule)`（P0g 契约的唯一来源），避免「预览」和「板上」不一致。
 *
 * 取值约定：`weekdays` 的 **0 = 周日**、1 = 周一 … 6 = 周六；仅 weekly 有效，
 * 提交前去重并按数值升序（0 会排在最前）。按钮显示顺序为「一 二 三 四 五 六 日」。
 */
import type { CreateRepeatInput, Day, RepeatFrequency, RepeatRuleDto } from '../../shared/api'
import { isValidDay } from '../../shared/date'
import { formatRepeatRule } from '../../shared/repeat'
import { ESTIMATE_MIN_MAX, ESTIMATE_MIN_MIN, TASK_TITLE_MAX } from './taskNote'

export const REPEAT_INTERVAL_MIN = 1
export const REPEAT_INTERVAL_MAX = 30

/** 星期按钮（中文习惯：周一打头，周日在最后；值仍是 0=周日）。 */
export const WEEKDAY_OPTIONS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 1, label: '一' },
  { value: 2, label: '二' },
  { value: 3, label: '三' },
  { value: 4, label: '四' },
  { value: 5, label: '五' },
  { value: 6, label: '六' },
  { value: 0, label: '日' },
]

/** 某个本地日历日的星期（0 = 周日）。 */
export function weekdayOf(day: Day): number {
  if (!isValidDay(day)) return 1
  return new Date(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10))).getDay()
}

export interface RepeatFormValues {
  title: string
  bodyMd: string
  priority: number
  /** 数字字段允许字符串（`<input type="number">` 的 v-model 会给出数字）。 */
  estimateMin: string | number
  frequency: RepeatFrequency
  intervalN: string | number
  weekdays: number[]
  startDay: string
  untilDay: string
}

export interface RepeatFormResult {
  canCreate: boolean
  titleError: string | null
  estimateError: string | null
  priorityError: string | null
  intervalError: string | null
  weekdaysError: string | null
  startDayError: string | null
  untilDayError: string | null
  /** 校验通过时的规范化创建入参；否则 null。 */
  input: CreateRepeatInput | null
  /** 供预览/展示的规则（即使校验未通过也尽量构造；非法值交给 formatRepeatRule 显示「自定义」）。 */
  rule: RepeatRuleDto
}

/** 把表单值规范化成 `RepeatRuleDto`（不校验，供预览用）。 */
export function buildRepeatRule(values: RepeatFormValues): RepeatRuleDto {
  const interval = Number(String(values.intervalN).trim())
  const weekdays =
    values.frequency === 'weekly'
      ? [...new Set(values.weekdays)]
          .filter((weekday) => Number.isInteger(weekday) && weekday >= 0 && weekday <= 6)
          .sort((a, b) => a - b)
      : []
  return {
    startDay: values.startDay.trim(),
    untilDay: values.untilDay.trim() === '' ? null : values.untilDay.trim(),
    frequency: values.frequency,
    intervalN: Number.isFinite(interval) ? interval : 0,
    weekdays,
  }
}

/** 底部实时预览：直接调用 shared 的 formatRepeatRule（唯一文案来源）。 */
export function formatRepeatPreview(values: RepeatFormValues): string {
  return formatRepeatRule(buildRepeatRule(values))
}

/** 校验并规范化重复任务表单；错误原因均可就地展示。 */
export function validateRepeatForm(values: RepeatFormValues): RepeatFormResult {
  const title = values.title.trim()
  let titleError: string | null = null
  if (title.length === 0) {
    titleError = '任务名不能为空'
  } else if (title.length > TASK_TITLE_MAX) {
    titleError = `任务名最多 ${TASK_TITLE_MAX} 字，当前 ${title.length} 字`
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

  let intervalError: string | null = null
  const intervalNumber = Number(String(values.intervalN).trim())
  const intervalValid =
    Number.isInteger(intervalNumber) &&
    intervalNumber >= REPEAT_INTERVAL_MIN &&
    intervalNumber <= REPEAT_INTERVAL_MAX
  if (!intervalValid) {
    intervalError =
      values.frequency === 'daily'
        ? `每 ${REPEAT_INTERVAL_MIN}–${REPEAT_INTERVAL_MAX} 天`
        : `每 ${REPEAT_INTERVAL_MIN}–${REPEAT_INTERVAL_MAX} 周`
  }

  const weekdays = buildRepeatRule(values).weekdays
  const weekdaysError =
    values.frequency === 'weekly' && weekdays.length === 0 ? '至少选择一个星期' : null

  const startDayText = values.startDay.trim()
  let startDayError: string | null = null
  if (startDayText === '') {
    startDayError = '起始日不能为空'
  } else if (!isValidDay(startDayText)) {
    startDayError = '起始日格式不正确'
  }

  let untilDayError: string | null = null
  const untilDayText = values.untilDay.trim()
  if (untilDayText !== '') {
    if (!isValidDay(untilDayText)) {
      untilDayError = '结束日期格式不正确'
    } else if (isValidDay(startDayText) && untilDayText < startDayText) {
      untilDayError = '结束日期不能早于起始日'
    }
  }

  const canCreate =
    titleError === null &&
    estimateError === null &&
    priorityError === null &&
    intervalError === null &&
    weekdaysError === null &&
    startDayError === null &&
    untilDayError === null
  const rule = buildRepeatRule(values)

  return {
    canCreate,
    titleError,
    estimateError,
    priorityError,
    intervalError,
    weekdaysError,
    startDayError,
    untilDayError,
    rule,
    input: canCreate
      ? {
          title,
          bodyMd: values.bodyMd,
          priority: values.priority,
          estimateMin,
          rule: {
            ...rule,
            intervalN: intervalNumber,
          },
        }
      : null,
  }
}

/** 列表/详情里展示的规则标签（重复实例自带 repeatLabel 时优先用它）。 */
export function repeatLabelOf(item: {
  kind: string
  repeatLabel?: string | null
}): string | null {
  if (item.kind !== 'repeat') return null
  return item.repeatLabel ?? null
}
