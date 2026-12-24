<script setup lang="ts">
/**
 * 日历页（阶段 3 波 1/2）：周/月视图共用一页；周视图支持弹性块拖选、整体移动、
 * 拖边调整与冲突提示。固定日程实线；弹性块虚线；全天行在小时轴之前。
 *
 * 冲突纪律（R24）：`overlaps` 只提示与高亮，**不阻止/不回滚保存**。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'

import type {
  Day,
  FixedEventDto,
  PlanBlockDto,
} from '../../shared/api'
import { createTimeAxis } from '../lib/timeAxis'
import { createWeekScroll } from '../lib/weekScroll'
import { calendarHint } from '../lib/calendarHints'
import { todayOf } from '../../shared/date'
import BlockOverlapNotice from '../components/BlockOverlapNotice.vue'
import BlockPanel from '../components/BlockPanel.vue'
import BlockTaskPicker from '../components/BlockTaskPicker.vue'
import CourseDialog from '../components/CourseDialog.vue'
import CalendarToolDock from '../components/CalendarToolDock.vue'
import CreateNoteDialog from '../components/CreateNoteDialog.vue'
import {
  allDayRowEntries,
  blockSegmentsByDay,
  buildSnappedBlockRange,
  deadlineDone,
  deadlineLabel,
  eventTimeLabel,
  formatMinutesLabel,
  freeSegmentsForDay,
  headerDateLabel,
  monthCellSummary,
  moveBlockEdgeByDelta,
  overlapMarkers,
  shiftBlockByDelta,
  startOfMonth,
  layoutConcurrent, weekDeadlines, type WeekDeadlineBlock,
  weekEventLayout,
  weekdayFullLabel,
  WEEKDAY_SHORT,
  type BlockSegment,
  type MonthCellItem,
  type OverlapMarker,
  type WeekEventBlock,
} from '../lib/calendar'
import { useBoardStore } from '../stores/board'
import { useCalendarStore } from '../stores/calendar'
import { usePageStore } from '../stores/page'
import type { CreateNotePayload } from '../lib/taskNote'

const props = defineProps<{ active: boolean }>()

const calendar = useCalendarStore()
const page = usePageStore()
const board = useBoardStore()
const {
  view,
  loading,
  saving,
  error,
  periodText,
  weekDates,
  monthDates,
  createOpen,
  createDay,
  blockPickerOpen,
  draftBlock,
  blockCandidates,
  candidatesLoading,
  blockPanelOpen,
  panelBlock,
  overlapNotice,
} = storeToRefs(calendar)

const HOURS = Array.from({ length: 24 }, (_, index) => index)
const now = ref(new Date())
let tick: ReturnType<typeof setInterval>
const courseOpen = ref(false)
const compact = ref(true)
const viewport = ref(540)
const scale = computed(() => createTimeAxis(compact.value, viewport.value))
const axisBackground = computed(() => {
  const { four, dawn, dusk, day, night, early } = scale.value
  return {
    '--four': four + 'px', '--early': early * (compact.value ? 4 : 1) + 'px',
    '--dawn': dawn + 'px', '--dusk': dusk + 'px',
    '--day': day * (compact.value ? 2 : 1) + 'px', '--night': night * (compact.value ? 4 : 1) + 'px',
  }
})
function toggleCompact(): void {
  const el = axis.value
  const middle = el ? scale.value.minuteAt(el.scrollTop + el.clientHeight / 2, scale.value.height) : 0
  compact.value = !compact.value
  void nextTick(() => {
    if (el) el.scrollTop = scale.value.y(middle) - el.clientHeight / 2
  })
}

const axis = ref<HTMLElement>()
watch(axis, (el, _, cleanup) => {
  if (!el || typeof ResizeObserver === 'undefined') return
  const observer = new ResizeObserver(() => {
    if (el.clientHeight) viewport.value = Math.max(216, el.clientHeight - 1)
  })
  observer.observe(el)
  cleanup(() => observer.disconnect())
})
const positions = createWeekScroll()
const visibleWeek = computed(() => props.active ? weekDates.value[0] : undefined)
let displayedWeek: string | undefined

function rememberScroll(): void {
  if (displayedWeek && axis.value?.clientHeight) {
    positions.save(displayedWeek, axis.value.scrollTop)
  }
}

watch(visibleWeek, () => {
  rememberScroll()
  displayedWeek = undefined
}, { flush: 'pre' })

watch([visibleWeek, axis, loading], ([week, element, busy], _, onCleanup) => {
  if (!week || !element || busy || displayedWeek === week) return
  function restore(): void {
    if (!element || !week || displayedWeek === week) return
    const now = new Date()
    const minute = weekDates.value.includes(todayOf(now)) ? now.getHours() * 60 + now.getMinutes() : null
    const projection = scale.value
    const hour = projection.height / 24
    const focusMinute = minute ?? 480
    const top = positions.resolve(week, projection.y(focusMinute) * 60 / hour, element.clientHeight, hour)
    if (top === null) return
    element.scrollTop = top
    displayedWeek = week
  }
  restore()
  if (!displayedWeek && typeof ResizeObserver !== 'undefined') {
    const observer = new ResizeObserver(restore)
    observer.observe(element)
    onCleanup(() => observer.disconnect())
  }
}, { flush: 'post' })

onMounted(() => {
  if (props.active) void calendar.load()
  tick = setInterval(() => {
    if (!props.active) return
    now.value = new Date()
    calendar.today = todayOf(now.value)
  }, 15000)
})

watch(
  () => props.active,
  (active) => {
    if (active) {
      now.value = new Date()
      calendar.today = todayOf(now.value)
      // 每次回到日历都重拉：白板上新建/改期的截止与日程要能立即反映。
      void calendar.load()
    }
  },
)

const weekTimed = computed(() =>
  weekDates.value.map((day) => ({
    day,
    blocks: layoutConcurrent([...calendar
      .eventsOf(day)
      .map((event) => weekEventLayout(event))
      .filter((block): block is WeekEventBlock => block !== null), ...weekDeadlines(calendar.deadlinesOf(day))]),
  })),
)

const weekAllDay = computed(() =>
  weekDates.value.map((day) => ({
    day,
    entries: allDayRowEntries(calendar.eventsOf(day), calendar.deadlinesOf(day)),
  })),
)

/** 空闲时段（R25）：日程与块的并集补集；全天日程与截止不参与。 */
const weekFree = computed(() =>
  weekDates.value.map((day) => ({
    day,
    segments: freeSegmentsForDay(calendar.eventsOf(day), calendar.blocks, day),
  })),
)

function freeSegmentsFor(day: Day) {
  return weekFree.value.find((cell) => cell.day === day)?.segments ?? []
}

function freeStyle(segment: { topPercent: number; heightPercent: number }): Record<string, string> {
  return scale.value.style(segment.topPercent * 14.4, (segment.topPercent + segment.heightPercent) * 14.4)
}

const weekHeaders = computed(() => weekDates.value.map(day => ({ day, hint:calendarHint(day) })))
const monthCells = computed(() => {
  const first = startOfMonth(calendar.anchorDay)
  return monthDates.value.map((day) => ({
    day,
    hint: calendarHint(day),
    outside: day.slice(0, 7) !== first.slice(0, 7),
    isToday: day === calendar.today,
    summary: monthCellSummary(calendar.eventsOf(day), calendar.deadlinesOf(day)),
  }))
})

/* ------------------------- 弹性块交互（波 2） ------------------------- */

/** 拖选状态：分钟数 + 本次指针起点（用于判断“只是点了一下”）。 */
interface SelectionState {
  day: Day
  startMinutes: number
  endMinutes: number
  pointerId: number
  startY: number
  columnHeight: number
  moved: boolean
}

interface BlockDragState {
  mode: 'move' | 'resize-start' | 'resize-end'
  block: PlanBlockDto
  day: Day
  startY: number
  top: number
  height: number
  previewStart: string
  previewEnd: string
  moved: boolean
  pointerId: number
}

const selection = ref<SelectionState | null>(null)
const blockDrag = ref<BlockDragState | null>(null)
const suppressBlockClick = ref(false)

/** 拖动中的块用预览时段参与分段，原块暂时隐藏（同一元素不会被重建掉）。 */
const displayBlocks = computed<PlanBlockDto[]>(() => {
  const active = blockDrag.value
  const list = calendar.blocks.filter((block) => block.id !== active?.block.id)
  if (active !== null) {
    list.push({ ...active.block, startLocal: active.previewStart, endLocal: active.previewEnd })
  }
  return list
})
const weekBlockMap = computed(() =>
  blockSegmentsByDay(displayBlocks.value, weekDates.value),
)

function blockSegmentsFor(day: Day): BlockSegment[] {
  return weekBlockMap.value.get(day) ?? []
}

const overlapMarkersByDay = computed(() => {
  const map = new Map<Day, OverlapMarker[]>()
  for (const marker of overlapMarkers(overlapNotice.value ?? [])) {
    map.set(marker.day, [...(map.get(marker.day) ?? []), marker])
  }
  return map
})

function markerStyle(marker: OverlapMarker): Record<string, string> {
  return freeStyle(marker)
}

function blockSegmentStyle(segment: BlockSegment): Record<string, string> {
  return freeStyle(segment)
}

function segmentTime(segment: BlockSegment): string {
  return `${formatMinutesLabel(segment.startMinutes)} – ${formatMinutesLabel(segment.endMinutes)}`
}

function selectionStyle(day: Day): Record<string, string> | null {
  const state = selection.value
  if (state === null || state.day !== day || state.columnHeight <= 0) return null
  const start = Math.min(state.startMinutes, state.endMinutes)
  const end = Math.max(state.startMinutes, state.endMinutes)
  return scale.value.style(start, Math.max(end, start + 2))
}

function minutesAt(event: PointerEvent, rect: DOMRect): number {
  const minute = Math.min(1440, Math.max(0, scale.value.minuteAt(event.clientY - rect.top, rect.height)))
  const tick = Math.round(minute / 15) * 15
  return Math.abs(scale.value.y(tick) - scale.value.y(minute)) < 1 ? tick : minute
}

function onDayPointerDown(event: PointerEvent, day: Day): void {
  if (event.button !== 0 || blockDrag.value !== null) return
  const target = event.target as HTMLElement | null
  if (target?.closest('[data-event-block],[data-block],button')) return
  const column = event.currentTarget as HTMLElement
  const rect = column.getBoundingClientRect()
  if (rect.height <= 0) return
  const minutes = minutesAt(event, rect)
  selection.value = {
    day,
    startMinutes: minutes,
    endMinutes: minutes,
    pointerId: event.pointerId,
    startY: event.clientY,
    columnHeight: rect.height,
    moved: false,
  }
  try {
    column.setPointerCapture(event.pointerId)
  } catch {
    // 合成事件（单测/自动化）没有活动指针；窗口/列上的 pointermove 仍然够用。
  }
}

function onDayPointerMove(event: PointerEvent, day: Day): void {
  const state = selection.value
  if (state === null || state.day !== day || state.pointerId !== event.pointerId) return
  const column = event.currentTarget as HTMLElement
  state.endMinutes = minutesAt(event, column.getBoundingClientRect())
  if (Math.abs(event.clientY - state.startY) >= 4) state.moved = true
}

function onDayPointerUp(event: PointerEvent, day: Day): void {
  const state = selection.value
  if (state === null || state.day !== day || state.pointerId !== event.pointerId) return
  selection.value = null
  try {
    ;(event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId)
  } catch {
    // 合成事件没有捕获，忽略。
  }
  if (!state.moved) return
  const snapped = buildSnappedBlockRange(day, state.startMinutes, state.endMinutes)
  calendar.beginBlockCreation(snapped.startLocal, snapped.endLocal)
}

function onDayPointerCancel(): void {
  selection.value = null
}

function onBlockPointerDown(
  event: PointerEvent,
  segment: BlockSegment,
  mode: 'move' | 'resize-start' | 'resize-end',
): void {
  if (event.button !== 0) return
  event.preventDefault()
  event.stopPropagation()
  const column = (event.currentTarget as HTMLElement).closest('[data-week-day]') as HTMLElement | null
  if (column === null) return
  const rect = column.getBoundingClientRect()
  blockDrag.value = {
    mode,
    block: segment.block,
    day: segment.day,
    startY: event.clientY,
    top: rect.top, height: rect.height,
    previewStart: segment.block.startLocal,
    previewEnd: segment.block.endLocal,
    moved: false,
    pointerId: event.pointerId,
  }
  window.addEventListener('pointermove', onBlockPointerMove)
  window.addEventListener('pointerup', onBlockPointerUp)
  window.addEventListener('pointercancel', onBlockPointerCancel)
}

function onBlockPointerMove(event: PointerEvent): void {
  const drag = blockDrag.value
  if (drag === null || drag.pointerId !== event.pointerId) return
  const deltaPx = event.clientY - drag.startY
  if (Math.abs(deltaPx) >= 3) drag.moved = true
  const deltaMinutes = scale.value.minuteAt(event.clientY - drag.top, drag.height) -
    scale.value.minuteAt(drag.startY - drag.top, drag.height)
  if (drag.mode === 'move') {
    const shifted = shiftBlockByDelta(drag.block, deltaMinutes)
    drag.previewStart = shifted.startLocal
    drag.previewEnd = shifted.endLocal
  } else {
    const edge = drag.mode === 'resize-start' ? 'start' : 'end'
    const moved = moveBlockEdgeByDelta(drag.block, edge, deltaMinutes)
    drag.previewStart = moved.startLocal
    drag.previewEnd = moved.endLocal
  }
}

function cleanupBlockDragListeners(): void {
  window.removeEventListener('pointermove', onBlockPointerMove)
  window.removeEventListener('pointerup', onBlockPointerUp)
  window.removeEventListener('pointercancel', onBlockPointerCancel)
}

function finishBlockDrag(commit: boolean): void {
  cleanupBlockDragListeners()
  const drag = blockDrag.value
  blockDrag.value = null
  if (drag === null || !commit || !drag.moved) return
  if (drag.previewStart === drag.block.startLocal && drag.previewEnd === drag.block.endLocal) return
  suppressBlockClick.value = true
  window.setTimeout(() => {
    suppressBlockClick.value = false
  }, 0)
  void calendar.moveBlock(drag.block, drag.previewStart, drag.previewEnd)
}

function onBlockPointerUp(): void {
  finishBlockDrag(true)
}

function onBlockPointerCancel(): void {
  finishBlockDrag(false)
}

function onBlockClick(segment: BlockSegment): void {
  if (suppressBlockClick.value) {
    suppressBlockClick.value = false
    return
  }
  calendar.openBlockPanel(segment.block)
}

async function onPickerConfirm(payload: {
  itemId: string
  startLocal: string
  endLocal: string
}): Promise<void> {
  await calendar.createBlock(payload.itemId, payload.startLocal, payload.endLocal)
}

async function onPanelDelete(): Promise<void> {
  if (panelBlock.value === null) return
  await calendar.deleteBlock(panelBlock.value)
}

onBeforeUnmount(() => {
  clearInterval(tick)
  cleanupBlockDragListeners()
})

function blockStyle(block: WeekEventBlock | WeekDeadlineBlock): Record<string, string> {
  const style = freeStyle(block)
  if (block.laneCount && block.laneCount > 1) {
    const lane = block.lane ?? 0
    style.left = 'calc(' + (100 * lane / block.laneCount) + '% + 2px)'
    style.right = 'calc(' + (100 * (block.laneCount - lane - 1) / block.laneCount) + '% + 2px)'
  }
  // 只对接近午夜且剩余空间不足的条目上移，其他时间沿用时间轴的百分比。
  const point = 'deadline' in block || block.event.isPoint
  const minimum = point ? 20 : 18
  const limit = scale.value.height - minimum
  if (scale.value.y(block.topPercent * 14.4) > limit) {
    style.top = (limit / scale.value.height) * 100 + '%'
  }
  if (point) style.height = '20px'
  return style
}

function hourLabel(hour: number): string {
  return `${String(hour).padStart(2, '0')}:00`
}

function jumpToDay(day: Day): void {
  calendar.focusDay(day)
  void board.openDay(day)
  page.goBoard()
}

function openEvent(event: FixedEventDto): void {
  calendar.openEditor(event)
}

function openMonthItem(item: MonthCellItem): void {
  if (item.kind === 'event' && item.eventId !== undefined) {
    const event = calendar.range?.events.find((candidate) => candidate.id === item.eventId)
    if (event) openEvent(event)
    return
  }
  if (item.kind === 'deadline' && item.deadlineItemId !== undefined) {
    openDeadline(item.deadlineItemId)
  }
}

/** 截止旗标：打开任务详情。详情面板在白板页，因此同时切到该日白板。 */
function openDeadline(itemId: string): void {
  void board.openDetail(itemId, { section: '期限' })
  page.goBoard()
}

/** 时间块「查看原任务」：打开任务详情并回到白板页（详情面板所在页）。 */
function onOpenBlockTask(itemId: string): void {
  calendar.closeBlockPanel()
  void board.openDetail(itemId)
  page.goBoard()
}

function openCreate(): void {
  calendar.openCreate(calendar.today)
}

async function onCreateSubmit(payload: CreateNotePayload): Promise<void> {
  if (payload.kind === 'event') {
    await calendar.saveEvent(payload.input)
    return
  }
  if (payload.kind === 'eventSeries') {
    await calendar.createEventSeries(payload.input)
    return
  }
  if (payload.kind === 'document') {
    const ok = await board.createDocumentOn(createDay.value, payload.title, payload.bodyMd)
    if (ok) calendar.closeCreate()
  }
}

</script>

<template>
  <main class="calendar-page" :class="{ 'is-active': active }" data-calendar-page>
    <section class="calendar" aria-label="日历">
      <header class="calendar__header">
        <p class="calendar__brand mast-title">日历<span aria-hidden="true">CALENDAR</span></p>
        <nav class="calendar__paging" aria-label="日历翻页">
          <button type="button" data-calendar-prev :title="view === 'week' ? '上一周' : '上个月'"
            :aria-label="view === 'week' ? '上一周' : '上个月'" @click="calendar.prevPeriod()">
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M12.5 4.5 6.5 10l6 5.5"/></svg>
          </button>
          <p class="calendar__period" data-calendar-period aria-live="polite">{{ periodText }}</p>
          <button type="button" data-calendar-next :title="view === 'week' ? '下一周' : '下个月'"
            :aria-label="view === 'week' ? '下一周' : '下个月'" @click="calendar.nextPeriod()">
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M7.5 4.5 13.5 10l-6 5.5"/></svg>
          </button>
        </nav>
        <span class="calendar__header-tail">
          <button class="axis-toggle course-toggle" type="button" data-course-open @click="courseOpen = true">＋ 课程</button>
          <button v-if="view === 'week'" class="axis-toggle" type="button" data-axis-toggle
            :aria-pressed="compact" @click="toggleCompact">{{ compact ? '逐小时' : '全天总览' }}</button>
          <span v-if="loading" class="calendar__state" data-calendar-loading>读取中…</span>
          <span v-else-if="error !== null" class="calendar__state calendar__state--error" data-calendar-error>
            {{ error }}
          </span>
        </span>
      </header>

      <!-- 周视图：表头为日期与星期；全天行在小时轴之前 -->
      <div v-if="view === 'week'" class="cal-week" data-calendar-week>
        <div class="cal-week__head">
          <div class="cal-week__gutter cal-week__gutter--head" aria-hidden="true"></div>
          <button
            v-for="{ day, hint } in weekHeaders"
            :key="`head-${day}`"
            class="cal-week__day-head"
            :class="{ 'is-today': day === calendar.today }"
            data-week-day-header
            :data-day="day"
            type="button"
            :title="[hint, `打开${headerDateLabel(day)}的白板`].filter(Boolean).join(' · ')"
            :aria-label="`${headerDateLabel(day)} ${weekdayFullLabel(day)} ${hint}，打开当天白板`"
            @click="jumpToDay(day)"
          >
            <span class="cal-week__day-info">
              <span class="cal-week__day-date">{{ headerDateLabel(day) }}</span>
              <span v-if="hint" class="day-hint" data-day-hint>{{ hint }}</span>
            </span>
            <span class="cal-week__day-weekday">{{ weekdayFullLabel(day) }}</span>
          </button>
        </div>

        <div class="cal-week__allday">
          <div class="cal-week__gutter cal-week__gutter--allday">全天</div>
          <div
            v-for="cell in weekAllDay"
            :key="`allday-${cell.day}`"
            class="cal-week__allday-cell"
            data-allday-cell
            :data-day="cell.day"
          >
            <template v-for="entry in cell.entries" :key="entry.kind === 'event' ? `e-${entry.event.id}` : `d-${entry.deadline.itemId}`">
              <button
                v-if="entry.kind === 'event'"
                class="cal-week__allday-event"
                data-allday-event
                :data-event-id="entry.event.id"
                type="button"
                @click="openEvent(entry.event)"
              >
                {{ entry.event.title }}
              </button>
              <button
                v-else
                class="cal-week__deadline"
                :class="{ 'is-done': deadlineDone(entry.deadline) }"
                data-deadline
                :data-deadline-id="entry.deadline.itemId"
                :data-deadline-done="deadlineDone(entry.deadline)"
                type="button"
                @click="openDeadline(entry.deadline.itemId)"
              >
                <span class="cal-week__deadline-text">{{ deadlineLabel(entry.deadline) }}</span>
                <span v-if="deadlineDone(entry.deadline)" class="cal-week__deadline-check" data-deadline-check>
                  ✓
                </span>
              </button>
            </template>
          </div>
        </div>

        <div ref="axis" class="cal-week__scroll" data-calendar-time-axis @scroll="rememberScroll">
          <div class="cal-week__hours">
            <div class="cal-week__gutter cal-week__gutter--hours">
              <span
                v-for="hour in HOURS"
                :key="`hour-${hour}`"
                class="cal-week__hour-label"
                :style="{ top: scale.y(hour * 60) + 'px' }"
              >
                {{ compact && hour % (hour < 8 || hour >= 20 ? 4 : 2) ? '' : hourLabel(hour) }}
              </span>
            </div>
            <div class="cal-week__grid" :style="axisBackground">
              <div
                v-for="cell in weekTimed"
                :key="`day-${cell.day}`"
                class="cal-week__day-col"
                :class="{ 'is-today': cell.day === calendar.today }"
                data-week-day
                :data-day="cell.day"
                :style="{ height: `${scale.height}px` }"
                @pointerdown="onDayPointerDown($event, cell.day)"
                @pointermove="onDayPointerMove($event, cell.day)"
                @pointerup="onDayPointerUp($event, cell.day)"
                @pointercancel="onDayPointerCancel"
              >
                <div v-if="cell.day === todayOf(now)" class="cal-week__now" aria-hidden="true"
                  :style="{ top: scale.y(now.getHours() * 60 + now.getMinutes()) + 'px' }"></div>
                <!-- 空闲时段：日程/块未占用的区间（全天日程与截止不参与） -->
                <div
                  v-for="segment in freeSegmentsFor(cell.day)"
                  :key="`free-${cell.day}-${segment.startMinutes}`"
                  class="cal-week__free"
                  data-free-segment
                  :data-day="cell.day"
                  :data-start-minute="segment.startMinutes"
                  :data-end-minute="segment.endMinutes"
                  :style="freeStyle(segment)"
                ></div>

                <!-- 冲突标识：仅最近一次保存返回的 overlaps，斜纹 + 边框，可随提示收起 -->
                <div
                  v-for="marker in overlapMarkersByDay.get(cell.day) ?? []"
                  :key="marker.key"
                  class="cal-week__overlap"
                  :class="`is-${marker.kind}`"
                  data-overlap-marker
                  :data-overlap-kind="marker.kind"
                  :style="markerStyle(marker)"
                ></div>

                <!-- 拖选中的实时选区 -->
                <div
                  v-if="selectionStyle(cell.day) !== null"
                  class="cal-week__selection"
                  data-block-selection
                  :style="selectionStyle(cell.day) ?? undefined"
                ></div>

                <!-- 弹性块：虚线细框 + 低透明色面；跨日块每天一段 -->
                <button
                  v-for="segment in blockSegmentsFor(cell.day)"
                  :key="`flex-${segment.block.id}-${cell.day}`"
                  class="cal-week__block"
                  :class="{ 'is-done': calendar.blockDone(cell.day, segment.block.itemId) }"
                  data-block
                  :data-block-id="segment.block.id"
                  :data-item-id="segment.block.itemId"
                  :data-block-cross-day="segment.startsBefore || segment.endsAfter"
                  :title="calendar.blockTitle(segment.block.itemId) + ' · ' + segmentTime(segment)"
                  :style="blockSegmentStyle(segment)"
                  type="button"
                  @pointerdown.stop="onBlockPointerDown($event, segment, 'move')"
                  @click="onBlockClick(segment)"
                >
                  <span
                    class="cal-week__block-handle cal-week__block-handle--start"
                    data-block-resize="start"
                    @pointerdown.stop="onBlockPointerDown($event, segment, 'resize-start')"
                    @click.stop
                  ></span>
                  <span class="cal-week__block-title">{{ calendar.blockTitle(segment.block.itemId) }}</span>
                  <span class="cal-week__block-time">{{ segmentTime(segment) }}</span>
                  <span v-if="calendar.blockDone(cell.day, segment.block.itemId)" class="cal-week__block-check" data-block-done>
                    ✓
                  </span>
                  <span
                    class="cal-week__block-handle cal-week__block-handle--end"
                    data-block-resize="end"
                    @pointerdown.stop="onBlockPointerDown($event, segment, 'resize-end')"
                    @click.stop
                  ></span>
                </button>

                <template v-for="block in cell.blocks" :key="'deadline' in block ? 'due-' + block.deadline.itemId : 'block-' + block.event.id">
                <button v-if="'deadline' in block" type="button" class="cal-week__event is-point timed-due"
                  :class="{ 'is-done': deadlineDone(block.deadline) }" :style="blockStyle(block)"
                  :title="block.deadline.dueTime + ' ' + deadlineLabel(block.deadline)" data-deadline
                  :data-deadline-id="block.deadline.itemId" @pointerdown.stop @click="openDeadline(block.deadline.itemId)">
                  <span class="cal-week__event-title">⚑ {{ block.deadline.dueTime }} {{ block.deadline.title }}</span>
                </button>
                <button v-else
                  class="cal-week__event"
                  data-event-block
                  :data-event-id="block.event.id"
                  :title="[block.event.title, eventTimeLabel(block.event), block.event.course && '第' + block.event.course.week + '周', block.event.course?.location, block.event.course?.teacher].filter(Boolean).join(' · ')"
                  :style="blockStyle(block)"
                  :class="{ 'is-course': !!block.event.course, 'is-point': block.event.isPoint, 'is-short': scale.y((block.topPercent + block.heightPercent) * 14.4) - scale.y(block.topPercent * 14.4) < 30 }"
                  type="button"
                  @pointerdown.stop
                  @click="openEvent(block.event)"
                >
                  <span class="cal-week__event-title">{{ block.event.isPoint ? eventTimeLabel(block.event) + ' ' : '' }}{{ block.event.title }}</span>
                  <span class="cal-week__event-time">{{ block.event.course?.location || eventTimeLabel(block.event) }}</span>
                </button>
                </template>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- 月视图：格内摘要 + 「另有 N 项」，不出小时格 -->
      <div v-else class="cal-month" data-calendar-month>
        <div class="cal-month__weekhead">
          <span v-for="label in WEEKDAY_SHORT" :key="`week-${label}`" class="cal-month__weekday">
            周{{ label }}
          </span>
        </div>
        <div class="cal-month__grid">
          <div
            v-for="cell in monthCells"
            :key="`month-${cell.day}`"
            class="cal-month__cell"
            :class="{ 'is-outside': cell.outside, 'is-today': cell.isToday }"
            data-month-day
            :data-day="cell.day"
            :data-outside="cell.outside"
            @dblclick="jumpToDay(cell.day)"
          >
            <span class="month-heading" :title="cell.hint || undefined">
              <span class="cal-month__date">{{ Number(cell.day.slice(8, 10)) }}</span>
              <span v-if="cell.hint" class="day-hint" data-day-hint>{{ cell.hint }}</span>
            </span>
            <div class="cal-month__entries">
              <button
                v-for="item in cell.summary.items"
                :key="item.key"
                class="cal-month__item"
                :class="{ 'is-deadline': item.kind === 'deadline', 'is-done': item.done }"
                data-month-item
                :data-month-item-kind="item.kind"
                :data-month-item-id="item.eventId"
                :data-item-done="item.done || undefined"
                type="button"
                @click.stop="openMonthItem(item)"
                @dblclick.stop
              >
                {{ item.text }}
              </button>
              <span v-if="cell.summary.overflow > 0" class="cal-month__overflow" data-month-overflow>
                另有 {{ cell.summary.overflow }} 项
              </span>
            </div>
          </div>
        </div>
      </div>
    </section>

    <CourseDialog v-if="courseOpen" @close="courseOpen = false" />
    <CalendarToolDock
      :view="view"
      @create="openCreate"
      @toggle-view="calendar.setView(view === 'week' ? 'month' : 'week')"
    />

    <CreateNoteDialog
      v-if="createOpen"
      :saving="saving"
      :board-day="createDay"
      :allowed-types="['event', 'eventSeries', 'document']"
      :error="error"
      @cancel="calendar.closeCreate()"
      @submit="onCreateSubmit"
    />

    <BlockTaskPicker
      v-if="blockPickerOpen && draftBlock !== null"
      :selection="draftBlock"
      :candidates="blockCandidates"
      :loading-candidates="candidatesLoading"
      :saving="saving"
      :error="error"
      @cancel="calendar.closeBlockPicker()"
      @confirm="onPickerConfirm"
    />

    <BlockPanel
      v-if="blockPanelOpen && panelBlock !== null"
      :block="panelBlock"
      :title="calendar.blockTitle(panelBlock.itemId)"
      :saving="saving"
      :error="error"
      @close="calendar.closeBlockPanel()"
      @delete="onPanelDelete"
      @open-item="onOpenBlockTask"
    />

    <BlockOverlapNotice
      v-if="overlapNotice !== null && overlapNotice.length > 0"
      :overlaps="overlapNotice"
      @dismiss="calendar.dismissOverlap()"
    />
  </main>
</template>

<style scoped>
.calendar-page {
  height: 100%;
  padding: var(--board-inset);
  background: var(--color-board-bg);
}

.calendar {
  position: relative;
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
  border: 1px solid var(--color-line);
  border-radius: 6px;
  background: var(--color-board-bg);
}

.calendar__header {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  gap: var(--space-group);
  padding: 12px 22px 8px;
}

.calendar__paging {
  display:flex; align-items:center; gap:12px; justify-content:center;
}
.calendar__paging button {
  width:36px; height:36px; border:none; border-radius:2px; display:grid; place-items:center;
  color:#202629; background:transparent; cursor:pointer; padding:0;
}
.calendar__paging svg {
  width:22px; height:22px; fill:none; stroke:currentColor; stroke-width:1.7; stroke-linecap:round; stroke-linejoin:round;
}
.calendar__paging button:is(:hover,:focus-visible) { color:white; background:#202629; }
.calendar__paging button:active { color:#202629; background:var(--signal); }
.cal-week__day-info { display:flex; align-items:center; flex-wrap:wrap; column-gap:7px; min-width:0; }
.month-heading { display:flex; gap:6px; align-items:center; }
.day-hint {
  font-size:11px; font-weight:600; color:#1c726a; line-height:16px;
  white-space:nowrap; text-overflow:ellipsis; overflow:hidden; min-width:0;
}
.cal-week__day-head.is-today .day-hint { color:var(--signal); }
.cal-week__head .cal-week__day-head { align-items:baseline; padding-block:10px; }
@media (max-width:1350px) {
  .calendar__paging { gap:3px; }
  .calendar__paging button { width:30px; }
  .cal-week__head:has(.day-hint) .cal-week__day-head { padding-block:5px; }
  .cal-week__day-info .day-hint { flex-basis:100%; text-align:left; }
}
@media (max-width:1190px) {
  .calendar__header { grid-template-columns:1fr auto minmax(286px,1fr); gap:4px; }
  .calendar__header .calendar__period { font-size:clamp(14px,1.5vw,18px); letter-spacing:0; }
  .calendar__header .calendar__header-tail { display:flex; justify-content:flex-end; align-items:center; }
  .calendar__header-tail .axis-toggle { flex-shrink:0; }
  .calendar__header-tail .calendar__state { position:absolute; top:0; font-size:10px; }
}
.calendar__period {
  margin: 0;
  color: var(--color-ink);
  font-family: var(--font-display);
  font-weight: 600;
  text-shadow: var(--glass-print);
  font-size: var(--text-page-title);
  letter-spacing: 0.5px;
  white-space: nowrap;
}

.calendar__header-tail {
  min-width: 1px;
  text-align: right;
}

.calendar__state {
  color: var(--color-muted);
  font-size: var(--text-aux);
}

.calendar__state--error {
  color: var(--color-error);
}

/* 周视图 */
.cal-week {
  display: flex;
  flex: 1;
  min-height: 0;
  flex-direction: column;
}

.cal-week__head,
.cal-week__allday,
.cal-week__hours {
  display: grid;
  grid-template-columns: 56px repeat(7, minmax(0, 1fr));
}

.cal-week__head {
  border-top: 1px solid var(--color-line-soft);
  border-bottom: 1px solid var(--color-line-soft);
}

.cal-week__gutter {
  color: var(--color-muted);
  font-size: var(--text-aux);
  line-height: 1.4;
}

.cal-week__gutter--head {
  border-right: 1px solid var(--color-line-soft);
}

.cal-week__day-head {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 1px;
  min-width: 0;
  padding: 6px 8px;
  border: none;
  border-left: 1px solid var(--color-line-soft);
  background: transparent;
  color: var(--color-ink);
  text-align: left;
  cursor: pointer;
}

.cal-week__day-head:hover {
  background: var(--color-hover-fill);
}

.cal-week__day-head.is-today {
  background: var(--color-accent-soft);
}

.cal-week__day-date {
  font-size: 12.5px;
  font-weight: var(--font-weight-semibold);
  white-space: nowrap;
}

.cal-week__day-weekday {
  color: var(--color-muted);
  font-size: var(--text-aux);
  white-space: nowrap;
}

.cal-week__allday {
  border-bottom: 1px solid var(--color-line);
}

.cal-week__gutter--allday {
  padding: 6px 4px;
  border-right: 1px solid var(--color-line-soft);
}

.cal-week__allday-cell {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-height: 44px;
  padding: 4px;
  border-left: 1px solid var(--color-line-soft);
}

.cal-week__allday-event {
  width: 100%;
  padding: 2px 6px;
  overflow: hidden;
  border: 1px solid rgba(53, 101, 89, 0.45);
  border-radius: 4px;
  background: rgba(53, 101, 89, 0.1);
  color: var(--color-ink);
  font-size: var(--text-aux);
  line-height: 16px;
  text-align: left;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;
}

.cal-week__deadline {
  display: flex;
  align-items: center;
  gap: 4px;
  width: 100%;
  min-width: 0;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--color-error);
  font-size: var(--text-aux);
  line-height: 15px;
  text-align: left;
  cursor: default;
}

.cal-week__deadline-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cal-week__deadline.is-done {
  color: var(--color-muted);
}

.cal-week__deadline.is-done .cal-week__deadline-text {
  text-decoration: line-through;
}

.cal-week__deadline-check {
  flex: none;
  color: var(--color-accent);
}

.axis-toggle {
  padding: 5px 12px;
  color: var(--color-ink);
  border: 1px solid var(--color-line);
  background: var(--color-glass-fill);
  cursor: pointer;
  font-size: 12px;
}
.cal-week__head, .cal-week__allday, .cal-week__scroll {
  scrollbar-gutter: stable;
  scrollbar-width: thin;
}
.cal-week__head, .cal-week__allday { overflow: hidden; flex-shrink: 0; }
.cal-week__scroll {
  margin-bottom: var(--dock-clearance);
  scrollbar-width: thin;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}

.cal-week__hours {
  align-items: stretch;
  box-shadow: inset 0 -1px var(--color-line);
}

.cal-week__gutter--hours::after {
  position: absolute;
  right: 4px;
  bottom: 1px;
  font: var(--text-aux) var(--font-mono);
  content: '24:00';
}

.cal-week__gutter--hours {
  position: relative;
  display: flex;
  flex-direction: column;
  border-right: 1px solid var(--color-line-soft);
}

.cal-week__hour-label {
  position: absolute;
  right: 0;
  font-family: var(--font-mono);
  display: block;
  padding: 0 4px;
  color: var(--color-muted);
  font-size: var(--text-aux);
  line-height: 1;
  text-align: right;
  padding-top: 3px;
  font-variant-numeric: tabular-nums;
}

.cal-week__grid {
  display: grid;
  grid-column: 2 / -1;
  grid-row: 1;
  grid-template-columns: repeat(7, minmax(0, 1fr));
}

.cal-week__day-col.is-today {
  background-color: #4787830c;
  box-shadow: inset 0 2px #b4c335;
}

.cal-week__day-col {
  position: relative;
  border-left: 1px solid var(--color-line-soft);
  --rule: #30424729 0 1px, transparent 1px;
  background-image:
    repeating-linear-gradient(to bottom, var(--rule) var(--early)),
    repeating-linear-gradient(to bottom, var(--rule) var(--night)),
    repeating-linear-gradient(to bottom, var(--rule) var(--day)),
    repeating-linear-gradient(to bottom, #3042470b 0 1px, transparent 1px calc(var(--day) / 4)),
    repeating-linear-gradient(to bottom, var(--rule) var(--night));
  background-size: 100% var(--four), 100% calc(var(--dawn) - var(--four)), 100% calc(var(--dusk) - var(--dawn)), 100% calc(var(--dusk) - var(--dawn)), 100% calc(100% - var(--dusk));
  background-position: 0 0, 0 var(--four), 0 var(--dawn), 0 var(--dawn), 0 var(--dusk);
  background-repeat: no-repeat;
}

.cal-week__event {
  position: absolute;
  z-index: 3;
  left: 3px;
  right: 3px;
  display: flex;
  flex-direction: column;
  gap: 1px;
  overflow: hidden;
  padding: 2px 5px;
  border: 1px solid rgba(53, 101, 89, 0.55);
  border-radius: 4px;
  background: rgba(53, 101, 89, 0.14);
  color: var(--color-ink);
  font-size: var(--text-aux);
  line-height: 14px;
  text-align: left;
  cursor: pointer;
}

.cal-week__event-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cal-week__event-time {
  overflow: hidden;
  color: var(--color-muted);
  font-size: var(--text-aux);
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 弹性块：虚线细框 + 比固定日程更低的色面；跨日每段各一个块 */
.cal-week__block {
  position: absolute;
  z-index: 2;
  left: 3px;
  right: 3px;
  display: flex;
  flex-direction: column;
  gap: 1px;
  overflow: hidden;
  padding: 2px 6px;
  border: 1px dashed rgba(53, 101, 89, 0.7);
  border-radius: 4px;
  background: rgba(53, 101, 89, 0.08);
  color: var(--color-ink);
  font-size: var(--text-aux);
  line-height: 14px;
  text-align: left;
  cursor: grab;
  touch-action: none;
}

.cal-week__block:active {
  cursor: grabbing;
}

.cal-week__block.is-done {
  background: rgba(48, 66, 71, 0.06);
  border-color: rgba(48, 66, 71, 0.35);
  color: var(--color-muted);
}

.cal-week__block-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cal-week__block.is-done .cal-week__block-title {
  text-decoration: line-through;
}

.cal-week__block-time {
  overflow: hidden;
  color: var(--color-muted);
  font-size: var(--text-aux);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cal-week__block-check {
  position: absolute;
  top: 2px;
  right: 4px;
  color: var(--color-accent);
  font-size: var(--text-aux);
}

.cal-week__block-handle {
  position: absolute;
  left: 0;
  right: 0;
  height: 7px;
  cursor: ns-resize;
  touch-action: none;
}

.cal-week__block-handle--start {
  top: -2px;
}

.cal-week__block-handle--end {
  bottom: -2px;
}

/* 拖选实时选区 */
.cal-week__selection {
  position: absolute;
  left: 2px;
  right: 2px;
  z-index: 4;
  border: 1px dashed var(--color-accent);
  border-radius: 4px;
  background: rgba(53, 101, 89, 0.16);
  pointer-events: none;
}

/* 空闲时段：很淡的暖灰底 + 细横线，弱化但不抢内容 */
.cal-week__free {
  position: absolute;
  left: 0;
  right: 0;
  z-index: 0;

  pointer-events: none;
}

/* 冲突标识：半透明斜纹 + 边框；只由最近一次保存的 overlaps 驱动 */
.cal-week__overlap {
  position: absolute;
  left: 0;
  right: 0;
  z-index: 1;
  border: 1px solid rgba(150, 63, 56, 0.55);
  background-image: repeating-linear-gradient(
    45deg,
    rgba(150, 63, 56, 0.16) 0,
    rgba(150, 63, 56, 0.16) 4px,
    transparent 4px,
    transparent 9px
  );
  pointer-events: none;
}

.cal-week__overlap.is-block {
  border-color: rgba(150, 63, 56, 0.38);
}

.cal-week__day-col {
  touch-action: none;
  user-select: none;
  cursor: crosshair;
}

.cal-week__event,
.cal-week__block {
  z-index: 2;
}

.cal-week__event {
  cursor: pointer;
  z-index: 3;
}
/* 月视图 */
.cal-week__now {
  position: absolute;
  z-index: 5;
  width: 100%;
  height: 1px;
  background: #24282a;
  pointer-events: none;
}
.cal-week__now::before {
  position: absolute;
  top: -3px;
  left: -3px;
  width: 7px;
  height: 7px;
  content: '';
  border: 1px solid #232629;
  background: var(--signal);
  transform: rotate(45deg);
}
.cal-month {
  margin-bottom: var(--dock-clearance);
  display: flex;
  flex: 1;
  min-height: 0;
  flex-direction: column;
}

.cal-month__weekhead {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  border-top: 1px solid var(--color-line-soft);
  border-bottom: 1px solid var(--color-line-soft);
}

.cal-month__weekday {
  padding: 4px 6px;
  border-left: 1px solid var(--color-line-soft);
  color: var(--color-muted);
  font-size: 10.5px;
}

.cal-month__grid {
  display: grid;
  flex: 1;
  min-height: 0;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  grid-auto-rows: minmax(0, 1fr);
  overflow: auto;
}

.cal-month__cell {
  display: flex;
  min-height: 64px;
  min-width: 0;
  flex-direction: column;
  gap: 2px;
  padding: 4px 5px;
  border-left: 1px solid var(--color-line-soft);
  border-bottom: 1px solid var(--color-line-soft);
  background: rgba(255, 253, 246, 0.5);
}

.cal-month__cell.is-outside {
  background: rgba(250, 249, 244, 0.35);
}

.cal-month__cell.is-outside .cal-month__date {
  color: var(--color-muted);
}

.cal-month__cell.is-today {
  background: var(--color-accent-soft);
}

.cal-month__date {
  font-size: 11px;
  font-weight: var(--font-weight-semibold);
  line-height: 15px;
}

.cal-month__entries {
  display: flex;
  min-height: 0;
  flex-direction: column;
  gap: 1px;
  overflow: hidden;
}

.cal-month__item {
  overflow: hidden;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--color-ink);
  font-size: 10px;
  line-height: 14px;
  text-align: left;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;
}

.cal-month__item.is-deadline {
  color: var(--color-error);
}

.cal-month__item.is-done {
  color: var(--color-muted);
  text-decoration: line-through;
}

.cal-month__overflow {
  color: var(--color-muted);
  font-size: 10px;
  line-height: 14px;
}
.cal-week__event { min-height: 18px; }
.cal-week__event.is-point { background: #fff1d6; border-color: #b47736; z-index: 5; }
.cal-week__event.is-short { justify-content:center; }
.cal-week__event:is(.is-point,.is-short) .cal-week__event-time { display:none; }
.cal-week__hour-label { min-height:0; overflow:visible; }
.calendar__header-tail .course-toggle { background:#ffde30; color:#161b1e; margin-right:6px; border-color:transparent; white-space:nowrap; }
.cal-week__event.is-course { background:#dcf0e9; border-color:#218067; color:#143e36; }
.cal-week__event.is-point.timed-due { background:#ffe9de; color:#863d22; border-left-color:#be4e23; z-index:5; }
.timed-due.is-done { text-decoration:line-through; opacity:.7; }
</style>
