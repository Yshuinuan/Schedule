<script setup lang="ts">
/**
 * 白板左侧「今日日程」：背景绘制，便签卡可覆盖其上（DOM 顺序在卡片之前）。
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
const upcoming = computed(() => {
  const time = props.time
  if (!props.isToday || !time) return null
  return props.rows.find(({ event }) =>
    event && !event.allDay && event.endLocal && event.endLocal > `${event.eventDay}T${time}`,
  )
})

const emit = defineEmits<{
  openEvent: [event: FixedEventDto]
  openDeadline: [itemId: string]
}>()
</script>

<template>
  <div class="board-schedule" data-board-schedule>
    <div class="board-schedule__heading">
      <span class="board-schedule__label">{{ isToday === false ? '当日日程' : '今日日程' }}</span>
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
      <li v-for="row in rows" :key="row.key" class="board-schedule__item">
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
          <span class="board-schedule__text">{{ row.text }}</span>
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
          <span class="board-schedule__time">⚑ 截止{{ row.deadline.statusOnDay === 'cancelled' ? ' · 已取消' : '' }}</span>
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
  top: 22px;
  left: 22px;
  z-index: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: clamp(230px, 23vw, 326px);
  max-height: calc(100% - var(--board-clearance) - 24px);
  pointer-events: none;
}

.board-schedule__label {
  font: 600 var(--text-panel-title)/1.5 var(--font-display);
  color: var(--display-ink);
  text-shadow: var(--glass-print);
}

.board-schedule__heading {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 0 6px;
}

.board-schedule__heading::before {
  content: '';
  width: 5px;
  height: 16px;
  background: var(--display-ink);
  box-shadow: 3px 0 var(--signal);
}

.board-schedule__heading::after {
  flex: 1;
  height: 5px;
  background: linear-gradient(#30424742, #30424742) left center / 100% 1px no-repeat,
    repeating-linear-gradient(115deg, #30424766 0 2px, transparent 2px 4px) right / 24px 5px no-repeat;
  content: '';
}

.board-schedule__count {
  font: 600 12px var(--font-mono);
  color: #51666c;
}

.board-schedule__item + .board-schedule__item {
  border-top: 1px solid var(--color-line-soft);
}

.board-schedule__event.is-next {
  background: linear-gradient(102deg, #e3f53d63, #e3f53d10 86%, transparent 86%), linear-gradient(102deg, transparent 88%, #becf385c 88% 89%, transparent 89%);
  box-shadow: inset 3px 0 #bdcd25;
  font-weight: 600;
}

.board-schedule__hint {
  margin: 0 4px;
  color: var(--color-muted);
}

.board-schedule__list {
  margin: 0;
  padding: 4px;
  list-style: none;
  overflow: hidden auto;
  scrollbar-width: thin;
  pointer-events: auto;
  overscroll-behavior: contain;
}

.board-schedule__event,
.board-schedule__deadline {
  display: grid;
  grid-template-columns: 100px minmax(0, 1fr) auto;
  align-items: baseline;
  column-gap: 6px;
  width: 100%;
  min-height: var(--hit-area-min);
  padding: 11px 6px;
  text-shadow: var(--glass-print);
  border: none;
  border-radius: 4px;
  background: transparent;
  font-size: var(--text-body);
  line-height: var(--line-height-body);
  overflow-wrap: anywhere;
  text-align: left;
  cursor: pointer;
}

.board-schedule__event:hover,
.board-schedule__deadline:hover {
  background: var(--color-hover-fill);
}

.board-schedule__time {
  color: #526568;
  font: 600 12px/22px var(--font-mono), var(--font-sans);
  font-variant-numeric: tabular-nums;
  white-space: normal;
}

.board-schedule__deadline .board-schedule__time {
  color: var(--color-error);
}

.board-schedule__deadline.is-done .board-schedule__deadline-text {
  text-decoration: line-through;
}

.board-schedule__check {
  color: var(--color-accent);
}
</style>
