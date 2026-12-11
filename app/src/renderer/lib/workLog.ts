/**
 * 执行记录（实际投入 + 复盘）的展示文案与录入表单校验（纯函数）。
 *
 * 规则来源：P1d 契约——发生日 ≤ 今天；分钟为 null（未填）或 0–1440 整数；文本 trim 后
 * 上限 2000；至少一项有效内容（分钟 != null 或任一文本非空）才可提交。
 */
import type { Day, WorkLogInput } from '../../shared/api'
import { isValidDay } from '../../shared/date'

export const MINUTES_MAX = 1440
export const TEXT_MAX = 2000

/** 实际投入汇总文案：105 → `1 小时 45 分钟`；30 → `30 分钟`；0 → `0 分钟`。 */
export function formatDuration(totalMinutes: number): string {
  const minutes =
    Number.isFinite(totalMinutes) && totalMinutes > 0 ? Math.round(totalMinutes) : 0
  if (minutes === 0) return '0 分钟'
  if (minutes < 60) return `${minutes} 分钟`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest === 0 ? `${hours} 小时` : `${hours} 小时 ${rest} 分钟`
}

/** 发生日展示：`2026-12-11` → `12 月 11 日`；非法原样返回。 */
export function formatWorkDayLabel(day: Day): string {
  if (!isValidDay(day)) return day
  return `${Number(day.slice(5, 7))} 月 ${Number(day.slice(8, 10))} 日`
}

export interface RecordFormValues {
  workDay: string
  /** 输入框可能是字符串；`<input type="number">` 的 v-model 会给出数字，两种都接受。 */
  minutes: string | number
  outcome: string
  difficulty: string
  nextStep: string
}

export interface RecordFormResult {
  canSubmit: boolean
  workDayError: string | null
  minutesError: string | null
  contentError: string | null
  /** 全部通过时给出可直接提交的入参；否则 null。 */
  input: WorkLogInput | null
}

/** 校验并规范化「记录投入」表单；错误原因均可直接展示在对应字段下方。 */
export function validateRecordForm(
  itemId: string,
  values: RecordFormValues,
  today: Day,
): RecordFormResult {
  let workDayError: string | null = null
  const workDay = values.workDay.trim()
  if (workDay === '' || !isValidDay(workDay)) {
    workDayError = '请选择有效的发生日'
  } else if (today !== '' && workDay > today) {
    workDayError = '发生日不能晚于今天'
  }

  let minutesError: string | null = null
  let minutes: number | null = null
  const minutesText = String(values.minutes).trim()
  if (minutesText !== '') {
    const parsed = Number(minutesText)
    if (!Number.isInteger(parsed)) {
      minutesError = '分钟需为整数'
    } else if (parsed < 0 || parsed > MINUTES_MAX) {
      minutesError = `分钟需在 0–${MINUTES_MAX} 之间`
    } else {
      minutes = parsed
    }
  }

  const outcome = values.outcome.trim()
  const difficulty = values.difficulty.trim()
  const nextStep = values.nextStep.trim()
  let contentError: string | null = null
  const tooLong = [outcome, difficulty, nextStep].some((text) => text.length > TEXT_MAX)
  const hasContent = minutes !== null || outcome !== '' || difficulty !== '' || nextStep !== ''
  if (tooLong) {
    contentError = `文字内容最多 ${TEXT_MAX} 字`
  } else if (!hasContent) {
    contentError = '至少填写分钟、成果、困难或下一步中的一项'
  }

  const canSubmit =
    workDayError === null && minutesError === null && contentError === null && workDay !== ''

  return {
    canSubmit,
    workDayError,
    minutesError,
    contentError,
    input: canSubmit
      ? {
          itemId,
          workDay,
          minutes,
          outcome,
          difficulty,
          nextStep,
        }
      : null,
  }
}
