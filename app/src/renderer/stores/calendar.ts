/**
 * 日历页唯一状态源：周/月视图、当前期间、区间数据、日程表单/编辑状态。
 *
 * 数据语义（P0n）：`range({ startDay, endDay })` 两端都含——本 store 只把
 * `rangeFor(view, anchorDay)` 的结果原样传出，**不再减一天**；`deadlines` 只是投影，
 * 不参与时间轴/空闲计算（只在全天行与月格摘要使用）。
 */
import { computed, ref } from 'vue'
import { defineStore } from 'pinia'

import type { CalendarRangeDto, Day, DeadlineDto, FixedEventDto, SaveEventInput } from '../../shared/api'
import { todayOf } from '../../shared/date'
import type { CalendarDataSource } from '../data/CalendarDataSource'
import { calendarDataSource } from '../data'
import { isBoardDataError } from '../data/errors'
import {
  indexCalendarRange,
  monthGrid,
  periodLabel,
  rangeFor,
  shiftPeriod,
  startOfMonth,
  weekDays,
  type CalendarViewMode,
} from '../lib/calendar'

/** 日历写入遇到 STALE_VERSION 的固定提示（随后重拉，不关闭表单）。 */
export const CALENDAR_STALE_MESSAGE = '日程已在别处更新，已刷新'

function mapCalendarError(error: unknown): string {
  if (!isBoardDataError(error)) {
    return error instanceof Error ? error.message : String(error)
  }
  switch (error.code) {
    case 'STALE_VERSION':
      return CALENDAR_STALE_MESSAGE
    case 'BUSY':
      return '数据库忙，请重试'
    case 'IO_FAILED':
      return `数据库不可用：${error.message}`
    default:
      return error.message
  }
}

export const useCalendarStore = defineStore('calendar', () => {
  let dataSource: CalendarDataSource = calendarDataSource

  const view = ref<CalendarViewMode>('week')
  const anchorDay = ref<Day>(todayOf(new Date()))
  const today = ref<Day>(todayOf(new Date()))
  const range = ref<CalendarRangeDto | null>(null)
  const loading = ref(false)
  const saving = ref(false)
  const error = ref<string | null>(null)
  /** 新建面板（新建日程走同一「新建」面板的「日程」类型）。 */
  const createOpen = ref(false)
  const createDay = ref<Day>(todayOf(new Date()))
  /** 编辑既有日程的悬浮表单。 */
  const editorOpen = ref(false)
  const editingEvent = ref<FixedEventDto | null>(null)

  const queryRange = computed(() => rangeFor(view.value, anchorDay.value))
  const periodText = computed(() => periodLabel(anchorDay.value, view.value))
  const weekDates = computed<Day[]>(() => (view.value === 'week' ? weekDays(anchorDay.value) : []))
  const monthDates = computed<Day[]>(() =>
    view.value === 'month' ? monthGrid(anchorDay.value).days : [],
  )
  const indexed = computed(() => indexCalendarRange(range.value))

  function eventsOf(day: Day): FixedEventDto[] {
    return indexed.value.eventsByDay.get(day) ?? []
  }

  function deadlinesOf(day: Day): DeadlineDto[] {
    return indexed.value.deadlinesByDay.get(day) ?? []
  }

  function setSource(source: CalendarDataSource): void {
    dataSource = source
  }

  /** 拉取当前期间的整屏数据（闭区间原样传给数据层）。 */
  async function load(): Promise<void> {
    loading.value = true
    error.value = null
    try {
      range.value = await dataSource.range(queryRange.value)
    } catch (caught) {
      error.value = mapCalendarError(caught)
    } finally {
      loading.value = false
    }
  }

  /** 默认周视图；用于「返回日历」或首次进入。 */
  function setView(next: CalendarViewMode): void {
    if (view.value === next) return
    view.value = next
    if (next === 'month') anchorDay.value = startOfMonth(anchorDay.value)
    void load()
  }

  function prevPeriod(): void {
    anchorDay.value = shiftPeriod(anchorDay.value, view.value, -1)
    void load()
  }

  function nextPeriod(): void {
    anchorDay.value = shiftPeriod(anchorDay.value, view.value, 1)
    void load()
  }

  /** 双击日期跳白板前把日历锚点留在该日，返回日历时仍停在原期间。 */
  function focusDay(day: Day): void {
    anchorDay.value = day
  }

  function openCreate(day?: Day): void {
    createDay.value = day ?? today.value
    createOpen.value = true
    error.value = null
  }

  function closeCreate(): void {
    createOpen.value = false
  }

  function openEditor(event: FixedEventDto): void {
    editingEvent.value = event
    editorOpen.value = true
    error.value = null
  }

  function closeEditor(): void {
    editorOpen.value = false
    editingEvent.value = null
  }

  /** 保存日程：新建无 id；改期/改时间带 id + expectedVersion。成功后重拉区间。 */
  async function saveEvent(input: SaveEventInput): Promise<boolean> {
    saving.value = true
    error.value = null
    try {
      await dataSource.saveEvent(input)
      const isEdit = input.id !== undefined
      closeCreate()
      if (isEdit) closeEditor()
      await load()
      return true
    } catch (caught) {
      if (isBoardDataError(caught) && caught.code === 'STALE_VERSION') {
        const message = CALENDAR_STALE_MESSAGE
        error.value = message
        await load()
        if (createOpen.value || editorOpen.value) error.value = message
      } else {
        error.value = mapCalendarError(caught)
      }
      return false
    } finally {
      saving.value = false
    }
  }

  /** 删除日程：成功后关闭编辑表单并重拉区间。 */
  async function deleteEvent(event: FixedEventDto): Promise<boolean> {
    saving.value = true
    error.value = null
    try {
      await dataSource.deleteEvent({ id: event.id, expectedVersion: event.version })
      closeEditor()
      await load()
      return true
    } catch (caught) {
      if (isBoardDataError(caught) && caught.code === 'STALE_VERSION') {
        const message = CALENDAR_STALE_MESSAGE
        error.value = message
        await load()
        if (editorOpen.value) error.value = message
      } else {
        error.value = mapCalendarError(caught)
      }
      return false
    } finally {
      saving.value = false
    }
  }

  return {
    view,
    anchorDay,
    today,
    range,
    loading,
    saving,
    error,
    createOpen,
    createDay,
    editorOpen,
    editingEvent,
    queryRange,
    periodText,
    weekDates,
    monthDates,
    setSource,
    load,
    setView,
    prevPeriod,
    nextPeriod,
    focusDay,
    openCreate,
    closeCreate,
    openEditor,
    closeEditor,
    saveEvent,
    deleteEvent,
    eventsOf,
    deadlinesOf,
  }
})
