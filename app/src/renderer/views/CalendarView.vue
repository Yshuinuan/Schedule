<script setup lang="ts">
/**
 * 日历页（阶段 3 波 1）：周/月视图共用一页，日期与星期直接进表头；
 * 全天区（全天日程 + 截止旗标）在小时轴之前；固定日程用实线细框 + 低透明度色面。
 * 页内没有顶部导航，翻期/切视图/返回白板都由左下日历悬浮工具完成。
 *
 * 数据一次 `calendar.range` 取整屏（闭区间原样传出，不减一天）；`DeadlineDto` 只做投影，
 * 只出现在全天行/月格摘要，不占时间轴。
 */
import { computed, onMounted, watch } from 'vue'
import { storeToRefs } from 'pinia'

import type { Day, FixedEventDto, SaveEventInput } from '../../shared/api'
import { todayOf } from '../../shared/date'
import CalendarToolDock from '../components/CalendarToolDock.vue'
import CreateNoteDialog from '../components/CreateNoteDialog.vue'
import EventFormDialog from '../components/EventFormDialog.vue'
import {
  allDayRowEntries,
  deadlineDone,
  deadlineLabel,
  eventTimeLabel,
  headerDateLabel,
  monthCellSummary,
  startOfMonth,
  weekEventLayout,
  weekdayFullLabel,
  WEEKDAY_SHORT,
  type MonthCellItem,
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
  editorOpen,
  editingEvent,
} = storeToRefs(calendar)

const HOURS = Array.from({ length: 24 }, (_, index) => index)
/** 每小时在周视图里的像素高度（P2j 自定：44px → 整日轨 1056px，纵向滚动）。 */
const HOUR_HEIGHT = 44

onMounted(() => {
  if (props.active) void calendar.load()
})

watch(
  () => props.active,
  (active) => {
    if (active) {
      calendar.today = todayOf(new Date())
      // 每次回到日历都重拉：白板上新建/改期的截止与日程要能立即反映。
      void calendar.load()
    }
  },
)

const weekTimed = computed(() =>
  weekDates.value.map((day) => ({
    day,
    blocks: calendar
      .eventsOf(day)
      .map((event) => weekEventLayout(event))
      .filter((block): block is WeekEventBlock => block !== null),
  })),
)

const weekAllDay = computed(() =>
  weekDates.value.map((day) => ({
    day,
    entries: allDayRowEntries(calendar.eventsOf(day), calendar.deadlinesOf(day)),
  })),
)

const monthCells = computed(() => {
  const first = startOfMonth(calendar.anchorDay)
  return monthDates.value.map((day) => ({
    day,
    outside: day.slice(0, 7) !== first.slice(0, 7),
    isToday: day === calendar.today,
    summary: monthCellSummary(calendar.eventsOf(day), calendar.deadlinesOf(day)),
  }))
})

function blockStyle(block: WeekEventBlock): Record<string, string> {
  return {
    top: `${block.topPercent}%`,
    height: `${block.heightPercent}%`,
  }
}

function hourLabel(hour: number): string {
  return `${String(hour).padStart(2, '0')}:00`
}

function jumpToDay(day: Day): void {
  calendar.focusDay(day)
  board.openDay(day)
  page.goBoard()
}

function openEvent(event: FixedEventDto): void {
  calendar.openEditor(event)
}

function openMonthItem(item: MonthCellItem): void {
  if (item.kind !== 'event' || item.eventId === undefined) return
  const event = calendar.range?.events.find((candidate) => candidate.id === item.eventId)
  if (event) openEvent(event)
}

function openCreate(): void {
  calendar.openCreate(calendar.today)
}

async function onCreateSubmit(payload: CreateNotePayload): Promise<void> {
  if (payload.kind !== 'event') return
  await calendar.saveEvent(payload.input)
}

async function onEditorSave(input: SaveEventInput): Promise<void> {
  await calendar.saveEvent(input)
}

async function onEditorDelete(): Promise<void> {
  if (editingEvent.value === null) return
  await calendar.deleteEvent(editingEvent.value)
}
</script>

<template>
  <main class="calendar-page" :class="{ 'is-active': active }" data-calendar-page>
    <section class="calendar" aria-label="日历">
      <header class="calendar__header">
        <p class="calendar__brand">日程日历</p>
        <p class="calendar__period" data-calendar-period>{{ periodText }}</p>
        <span class="calendar__header-tail">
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
            v-for="day in weekDates"
            :key="`head-${day}`"
            class="cal-week__day-head"
            :class="{ 'is-today': day === calendar.today }"
            data-week-day-header
            :data-day="day"
            type="button"
            @dblclick="jumpToDay(day)"
          >
            <span class="cal-week__day-date">{{ headerDateLabel(day) }}</span>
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
              >
                <span class="cal-week__deadline-text">{{ deadlineLabel(entry.deadline) }}</span>
                <span v-if="deadlineDone(entry.deadline)" class="cal-week__deadline-check" data-deadline-check>
                  ✓
                </span>
              </button>
            </template>
          </div>
        </div>

        <div class="cal-week__scroll" data-calendar-time-axis>
          <div class="cal-week__hours">
            <div class="cal-week__gutter cal-week__gutter--hours">
              <span
                v-for="hour in HOURS"
                :key="`hour-${hour}`"
                class="cal-week__hour-label"
                :style="{ height: `${HOUR_HEIGHT}px` }"
              >
                {{ hourLabel(hour) }}
              </span>
            </div>
            <div class="cal-week__grid">
              <div
                v-for="cell in weekTimed"
                :key="`day-${cell.day}`"
                class="cal-week__day-col"
                data-week-day
                :data-day="cell.day"
                :style="{ height: `${HOURS.length * HOUR_HEIGHT}px` }"
              >
                <button
                  v-for="block in cell.blocks"
                  :key="`block-${block.event.id}`"
                  class="cal-week__event"
                  data-event-block
                  :data-event-id="block.event.id"
                  :style="blockStyle(block)"
                  type="button"
                  @click="openEvent(block.event)"
                >
                  <span class="cal-week__event-title">{{ block.event.title }}</span>
                  <span class="cal-week__event-time">{{ eventTimeLabel(block.event) }}</span>
                </button>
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
            <span class="cal-month__date">{{ Number(cell.day.slice(8, 10)) }}</span>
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

    <CalendarToolDock
      :view="view"
      @create="openCreate"
      @toggle-view="calendar.setView(view === 'week' ? 'month' : 'week')"
      @prev="calendar.prevPeriod()"
      @next="calendar.nextPeriod()"
      @back="page.goBoard()"
    />

    <CreateNoteDialog
      v-if="createOpen"
      :saving="saving"
      :board-day="createDay"
      :allowed-types="['event']"
      :error="error"
      @cancel="calendar.closeCreate()"
      @submit="onCreateSubmit"
    />

    <EventFormDialog
      v-if="editorOpen && editingEvent !== null"
      :event="editingEvent"
      :saving="saving"
      :error="error"
      @cancel="calendar.closeEditor()"
      @save="onEditorSave"
      @delete="onEditorDelete"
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
  align-items: baseline;
  gap: var(--space-group);
  padding: 12px 22px 8px;
}

.calendar__brand {
  margin: 0;
  color: var(--color-muted);
  font-family: var(--font-hand);
  font-size: 15px;
  letter-spacing: 1px;
  transform: rotate(-1.4deg);
  white-space: nowrap;
}

.calendar__period {
  margin: 0;
  color: var(--color-ink);
  font-family: var(--font-hand);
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
  font-size: 10.5px;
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
  font-size: 10.5px;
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
  font-size: 11px;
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
  font-size: 10.5px;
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

.cal-week__scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}

.cal-week__hours {
  align-items: stretch;
}

.cal-week__gutter--hours {
  display: flex;
  flex-direction: column;
  border-right: 1px solid var(--color-line-soft);
}

.cal-week__hour-label {
  display: block;
  padding: 0 4px;
  color: var(--color-muted);
  font-size: 10px;
  line-height: 1;
  text-align: right;
  transform: translateY(-5px);
  font-variant-numeric: tabular-nums;
}

.cal-week__grid {
  --hour-height: 44px;
  display: grid;
  grid-column: 2 / -1;
  grid-row: 1;
  grid-template-columns: repeat(7, minmax(0, 1fr));
}

.cal-week__day-col {
  position: relative;
  border-left: 1px solid var(--color-line-soft);
  background-image: repeating-linear-gradient(
    to bottom,
    rgba(48, 66, 71, 0.08) 0,
    rgba(48, 66, 71, 0.08) 1px,
    transparent 1px,
    transparent var(--hour-height, 44px)
  );
}

.cal-week__event {
  position: absolute;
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
  font-size: 10.5px;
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
  font-size: 9.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 月视图 */
.cal-month {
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
</style>
