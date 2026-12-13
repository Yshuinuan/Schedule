/** 任务端排期与已安排块展示的纯函数。 */
import type { Day, PlanBlockDto } from '../../shared/api'
import { isValidDay } from '../../shared/date'

export function blockCrossDay(block: PlanBlockDto): boolean {
  return block.startLocal.slice(0, 10) !== block.endLocal.slice(0, 10)
}

/** 与日历页一致：同日 `MM-DD HH:mm – HH:mm`，跨日两端都带日期。 */
export function formatBlockTimeLabel(block: PlanBlockDto): string {
  const startDay = block.startLocal.slice(5, 10)
  const startTime = block.startLocal.slice(11, 16)
  const endDay = block.endLocal.slice(5, 10)
  const endTime = block.endLocal.slice(11, 16)
  if (blockCrossDay(block)) {
    return `${startDay} ${startTime} – ${endDay} ${endTime}`
  }
  return `${startDay} ${startTime} – ${endTime}`
}

function minutesOf(local: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local)
  if (match === null) return Number.NaN
  const day = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  return day / 60000 + Number(match[4]) * 60 + Number(match[5])
}

/** 弹性块时长（分钟）；跨日按绝对时刻差。 */
export function blockDurationMinutes(block: PlanBlockDto): number {
  const start = minutesOf(block.startLocal)
  const end = minutesOf(block.endLocal)
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 0
  return Math.round(end - start)
}

export interface ScheduleFormValues {
  day: string
  startTime: string
  endTime: string
}

export interface ScheduleValidation {
  canSubmit: boolean
  error: string | null
  /** 仅在 canSubmit=true 时有效。 */
  input: { startLocal: string; endLocal: string } | null
}

function validTime(value: string): boolean {
  return /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)
}

/** 任务端排期表单：日期合法、起止精确到分钟、结束必须晚于开始（同日）。 */
export function validateScheduleForm(
  values: ScheduleFormValues,
  itemId: string,
): ScheduleValidation {
  if (itemId === '') return { canSubmit: false, error: '事项不存在', input: null }
  if (!isValidDay(values.day)) {
    return { canSubmit: false, error: '日期不合法', input: null }
  }
  if (!validTime(values.startTime) || !validTime(values.endTime)) {
    return { canSubmit: false, error: '时间格式应为 HH:mm', input: null }
  }
  if (values.endTime <= values.startTime) {
    return { canSubmit: false, error: '结束时间必须晚于开始时间', input: null }
  }
  return {
    canSubmit: true,
    error: null,
    input: {
      startLocal: `${values.day}T${values.startTime}`,
      endLocal: `${values.day}T${values.endTime}`,
    },
  }
}

/** 默认排期日期：事项所在板日，缺省用今天。 */
export function defaultScheduleDay(day: Day): Day {
  return isValidDay(day) ? day : new Date().toLocaleDateString('sv-SE')
}
