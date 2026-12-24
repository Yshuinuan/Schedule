<script setup lang="ts">
/**
 * 白板左侧「今日日程」：位于背景装饰和便签之间，编辑背景时由父级禁用交互。
 * 只展示数据；点击日程/截止把事件抛给 BoardView。
 */
import { computed } from 'vue'
import type { FixedEventDto } from '../../shared/api'
import type { BoardScheduleRow } from '../lib/boardSchedule'

interface Props {
  isToday?: boolean
  time?: string
  rows: BoardScheduleRow[]
  loading: boolean
  error: string | null
}

const props = withDefaults(defineProps<Props>(), { isToday: true })
function period(row: BoardScheduleRow) {
  if (row.allDay) return '全天与截止'
  const h = Number(row.startTime?.slice(0,2) ?? row.event?.startLocal?.slice(11,13))
  return h < 12 ? '上午' : h < 18 ? '下午' : '晚上'
}
const upcoming = computed(() => {
  const time = props.time
  if (!props.isToday || !time) return null
  return props.rows.find(row => !row.allDay && !row.done && (row.endTime ?? row.startTime ?? row.event?.endLocal?.slice(11,16) ?? '') > time)
})

const emit = defineEmits<{
  openEvent: [event: FixedEventDto]
  openDeadline: [itemId: string]
  openPlan: [itemId: string]
}>()
</script>

<template>
  <div class="board-schedule" data-board-schedule>
    <div class="board-schedule__heading">
      <span class="board-schedule__label">{{ isToday === false ? '当日日程' : '今日日程' }}</span>
      <span class="agenda-code" aria-hidden="true">AGENDA</span>
      <span v-if="!loading && !error && rows.length" class="board-schedule__count">{{ String(rows.length).padStart(2, '0') }}</span>
    </div>
    <p v-if="loading" class="board-schedule__hint" data-board-schedule-loading>正在读取日程…</p>
    <p v-else-if="error !== null" class="board-schedule__hint" data-board-schedule-error>
      {{ error }}
    </p>
    <p
      v-else-if="rows.length === 0"
      class="board-schedule__hint"
      data-board-schedule-empty
    >
      {{ isToday === false ? '当天没有安排的日程' : '今天没有安排的日程' }}
    </p>
    <ul v-else class="board-schedule__list">
      <li v-for="(row, index) in rows" :key="row.key" class="board-schedule__item">
        <div v-if="!index || period(rows[index - 1]!) !== period(row)" class="period">{{ period(row) }}</div>
        <button
          v-if="row.kind === 'event' && row.event !== null"
          class="board-schedule__event"
          :class="{ 'is-next': row === upcoming }"
          data-board-schedule-event
          :data-event-id="row.event.id"
          :data-event-all-day="row.allDay"
          type="button"
          @click="emit('openEvent', row.event)"
        >
          <span class="board-schedule__time">{{ row.timeLabel }}</span>
          <span class="board-schedule__text">{{ row.text }}{{ row.event.course?.location ? ' · ' + row.event.course.location : '' }}</span>
        </button>
        <button v-else-if="row.planItemId" class="board-schedule__event is-plan"
          :class="{ 'is-next': row === upcoming }" type="button" data-board-schedule-plan
          @click="emit('openPlan', row.planItemId)">
          <span class="board-schedule__time"><b>计划</b> {{ row.timeLabel }}</span>
          <span class="board-schedule__text">{{ row.title }}</span>
        </button>
        <button
          v-else-if="row.deadline !== null"
          class="board-schedule__deadline"
          :class="{ 'is-done': row.done }"
          data-board-schedule-deadline
          :data-deadline-id="row.deadline.itemId"
          :data-deadline-done="row.done"
          type="button"
          @click="emit('openDeadline', row.deadline.itemId)"
        >
          <span class="board-schedule__time">⚑ 截止{{ row.timeLabel ? ' · ' + row.timeLabel : '' }}{{ row.deadline.statusOnDay === 'cancelled' ? ' · 已取消' : '' }}</span>
          <span class="board-schedule__deadline-text">{{ row.title }}</span>
          <span v-if="row.done" class="board-schedule__check" data-board-schedule-check>✓</span>
        </button>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.board-schedule {
  position: absolute;
  z-index: 4;
  inset: clamp(24px, 5vh, 58px) auto auto var(--edge);
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: clamp(220px, 22vw, 342px);
  max-height: calc(100% - var(--board-clearance) - 6vh);
  pointer-events: none;
  color: var(--display-ink);
  text-shadow: var(--glass-print);
}
.board-schedule__heading {
  display:flex;
  gap: 10px;
  align-items: baseline;
  border-bottom: 1px solid #262d3266;
  padding-bottom: 12px;
}
.board-schedule__label { font: 700 clamp(21px,1.7vw,26px)/1.25 var(--font-display); letter-spacing: .05em; }
.agenda-code { color: #667078; font: 11px var(--font-mono); letter-spacing: .09em; }
.board-schedule__count { margin-left: auto; font: 600 14px var(--font-mono); }
.board-schedule__hint { margin: 5px 0; font-size:13px; color: #647075; }
.board-schedule__list {
  margin: 0;
  padding: 0;
  overflow: hidden auto;
  scrollbar-width: thin;
  list-style: none;
  pointer-events: auto;
  overscroll-behavior: contain;
}
.board-schedule__item { position: relative; padding-left: 20px; }
.board-schedule__item::before {
  content: '';
  position: absolute;
  top: 0;
  left: 5px;
  height: 100%;
  width: 1px;
  background: #26313842;
}
.board-schedule__item:first-child::before { top: 17px; }
.board-schedule__item:last-child::before { height: 17px; }
.board-schedule__item:only-child::before { display: none; }
.board-schedule__item::after {
  content: '';
  position: absolute;
  left: 2px;
  top: 14px;
  width: 7px;
  height: 7px;
  background: #f6f7f6;
  border: 1px solid #596369;
  transform: rotate(45deg);
  pointer-events:none;
}
.board-schedule__item:has(.is-next)::after { background: var(--signal); border-color: #262d32; }
.board-schedule__event, .board-schedule__deadline {
  display: grid;
  grid-template-columns: minmax(0,1fr) auto;
  gap: 2px 6px;
  width: 100%;
  border: 0;
  border-radius: 0;
  background: transparent;
  padding: 9px 10px 12px;
  color: inherit;
  font-size: 15px;
  text-align: left;
  line-height: 1.42;
  cursor: pointer;
  overflow-wrap: anywhere;
  transition: background-color .18s;
}
.board-schedule__item > button:focus-visible { outline-offset: -2px; }
.board-schedule__item > button:hover { background-color: #fff; }
.board-schedule__event.is-next {
  font-weight: 700;
  background-image: linear-gradient(106deg,#ffe22b87, #ffe22b38 88%, transparent 88%);
}
.board-schedule__time {
  grid-column: 1 / -1;
  color:#535f65;
  font: 600 12px/17px var(--font-mono),var(--font-sans);
}
.is-next .board-schedule__time { color:#21272b; }
.board-schedule__deadline .board-schedule__time { color: var(--color-error); }
.board-schedule__deadline.is-done .board-schedule__deadline-text { text-decoration: line-through; }
.period { font-size:12px; font-weight:600; color:var(--color-muted); letter-spacing:.12em; margin:8px 0 3px; border-bottom:1px solid var(--color-line-soft); padding-bottom:3px; }
/* 标记跟随条目而不是分段标题，小窗保留晚间日程的可见空间。 */
.board-schedule__item:has(.period)::after { top:44px; }
.board-schedule__item:first-child:has(.period)::before { top:47px; }
.board-schedule__item:last-child:has(.period)::before { height:47px; }
@media (max-height:760px) {
  .board-schedule { top:20px; gap:7px; max-height:calc(100% - 24px); }
  .board-schedule__heading { padding-bottom:7px; }
  .board-schedule__item > button { padding:6px 9px; line-height:1.32; font-size:14px; gap:1px 5px; }
  .period { line-height:17px; margin:4px 0 2px; padding-bottom:2px; font-size:11px; }
  .board-schedule__item:has(.period)::after { top:33px; }
  .board-schedule__item:first-child:has(.period)::before { top:36px; }
  .board-schedule__item:last-child:has(.period)::before { height:36px; }
}
.is-plan b { font:600 11px var(--font-sans); color:#21565e; background:#d1e7eb; padding:1px 4px; margin-right:3px; }
</style>
