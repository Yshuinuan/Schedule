/**
 * 重复日程表单（阶段 3 波 3）：名称/描述/全天/起止时刻 + 重复规则。
 *
 * 规则标签与重复任务共用 `shared/repeat.ts` 的 `formatRepeatRule`（唯一来源）；
 * 校验与 `CreateEventSeriesInput` 契约一致：非全天必须 `HH:mm` 且 `endLocalTime > startLocalTime`
 *（同日，不支持跨午夜）；名称 trim 后 1–200。
 */
import type { CreateEventSeriesInput, RepeatFrequency, RepeatRuleDto } from '../../shared/api'
import { formatRepeatRule } from '../../shared/repeat'
import { buildRepeatRule, validateRepeatForm } from './repeatNote'

export const EVENT_TITLE_MAX = 200

export interface EventSeriesFormValues {
  title: string
  description: string
  allDay: boolean
  startTime: string
  endTime: string
  frequency: RepeatFrequency
  intervalN: string | number
  weekdays: number[]
  startDay: string
  untilDay: string
}

export interface EventSeriesFormResult {
  canCreate: boolean
  titleError: string | null
  startTimeError: string | null
  endTimeError: string | null
  intervalError: string | null
  weekdaysError: string | null
  startDayError: string | null
  untilDayError: string | null
  input: CreateEventSeriesInput | null
  /** 供预览的规则（即使校验未通过也尽量构造）。 */
  rule: RepeatRuleDto
  preview: string
}

const TIME_PATTERN = /^(\d{2}):(\d{2})$/

function validTime(value: string): boolean {
  const match = TIME_PATTERN.exec(value)
  if (!match) return false
  const hour = Number(match[1])
  const minute = Number(match[2])
  return hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59
}

export function validateEventSeriesForm(values: EventSeriesFormValues): EventSeriesFormResult {
  const title = values.title.trim()
  let titleError: string | null = null
  if (title.length === 0) titleError = '日程名称不能为空'
  else if (title.length > EVENT_TITLE_MAX) {
    titleError = `日程名称最多 ${EVENT_TITLE_MAX} 字，当前 ${title.length} 字`
  }

  // 重复规则的校验复用重复任务表单的纯函数（不重复写 interval/weekday/day 规则）。
  const repeat = validateRepeatForm({
    title: values.title,
    bodyMd: values.description,
    priority: 0,
    estimateMin: '',
    frequency: values.frequency,
    intervalN: values.intervalN,
    weekdays: values.weekdays,
    startDay: values.startDay,
    untilDay: values.untilDay,
  })
  const rule = buildRepeatRule({
    title: values.title,
    bodyMd: values.description,
    priority: 0,
    estimateMin: '',
    frequency: values.frequency,
    intervalN: values.intervalN,
    weekdays: values.weekdays,
    startDay: values.startDay,
    untilDay: values.untilDay,
  })

  let startTimeError: string | null = null
  let endTimeError: string | null = null
  let startLocalTime: string | null = null
  let endLocalTime: string | null = null
  if (!values.allDay) {
    if (!validTime(values.startTime)) {
      startTimeError = '开始时刻格式应为 HH:mm'
    } else if (!validTime(values.endTime)) {
      endTimeError = '结束时刻格式应为 HH:mm'
    } else {
      startLocalTime = values.startTime
      endLocalTime = values.endTime
      if (endLocalTime <= startLocalTime) {
        endTimeError = '结束时刻必须晚于开始时刻（暂不支持跨午夜）'
      }
    }
  }

  const canCreate =
    titleError === null &&
    startTimeError === null &&
    endTimeError === null &&
    repeat.intervalError === null &&
    repeat.weekdaysError === null &&
    repeat.startDayError === null &&
    repeat.untilDayError === null

  return {
    canCreate,
    titleError,
    startTimeError,
    endTimeError,
    intervalError: repeat.intervalError,
    weekdaysError: repeat.weekdaysError,
    startDayError: repeat.startDayError,
    untilDayError: repeat.untilDayError,
    rule,
    preview: formatRepeatRule(rule),
    input: canCreate
      ? {
          title,
          description: values.description,
          allDay: values.allDay,
          startLocalTime: values.allDay ? null : startLocalTime,
          endLocalTime: values.allDay ? null : endLocalTime,
          rule,
        }
      : null,
  }
}

export function defaultEventSeriesFormValues(day: string): EventSeriesFormValues {
  return {
    title: '',
    description: '',
    allDay: false,
    startTime: '09:00',
    endTime: '10:00',
    frequency: 'weekly',
    intervalN: '1',
    weekdays: [],
    startDay: day,
    untilDay: '',
  }
}
