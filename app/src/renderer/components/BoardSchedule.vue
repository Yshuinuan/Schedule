<script setup lang="ts">
/**
 * 白板左侧「今日日程」：背景绘制，便签卡可覆盖其上（DOM 顺序在卡片之前）。
 * 只展示数据；点击日程/截止把事件抛给 BoardView。
 */
import type { FixedEventDto } from '../../shared/api'
import type { BoardScheduleRow } from '../lib/boardSchedule'

interface Props {
  rows: BoardScheduleRow[]
  loading: boolean
  error: string | null
}

defineProps<Props>()

const emit = defineEmits<{
  openEvent: [event: FixedEventDto]
  openDeadline: [itemId: string]
}>()
</script>

<template>
  <div class="board-schedule" data-board-schedule>
    <span class="board-schedule__label">今日日程</span>
    <p v-if="loading" class="board-schedule__hint" data-board-schedule-loading>正在读取日程…</p>
    <p v-else-if="error !== null" class="board-schedule__hint" data-board-schedule-error>
      {{ error }}
    </p>
    <p
      v-else-if="rows.length === 0"
      class="board-schedule__hint"
      data-board-schedule-empty
    >
      今天没有安排的日程
    </p>
    <ul v-else class="board-schedule__list">
      <li v-for="row in rows" :key="row.key" class="board-schedule__item">
        <button
          v-if="row.kind === 'event' && row.event !== null"
          class="board-schedule__event"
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
          <span class="board-schedule__deadline-text">{{ row.text }}</span>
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
  left: 20px;
  z-index: 0;
  display: flex;
  width: 196px;
  max-height: min(300px, calc(100% - 44px));
  flex-direction: column;
  gap: 3px;
  overflow: hidden auto;
  padding-top: 4px;
  color: var(--color-muted);
  pointer-events: none;
  scrollbar-width: thin;
}

.board-schedule__label {
  position: sticky;
  top: 0;
  align-self: flex-start;
  padding: 0 5px;
  background: var(--color-board-bg);
  color: var(--color-muted);
  font-family: var(--font-hand);
  font-size: var(--text-aux);
  line-height: 1.6;
  transform: rotate(-1deg);
}

.board-schedule__hint {
  margin: 2px 4px;
  color: var(--color-muted);
  font-size: 11px;
  line-height: 1.5;
}

.board-schedule__list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.board-schedule__item {
  min-width: 0;
}

.board-schedule__event,
.board-schedule__deadline {
  display: flex;
  width: 100%;
  min-width: 0;
  align-items: baseline;
  gap: 5px;
  padding: 1px 4px;
  border: 1px solid transparent;
  border-radius: 3px;
  background: transparent;
  color: var(--color-ink);
  font-size: 11px;
  line-height: 1.55;
  text-align: left;
  cursor: pointer;
  pointer-events: auto;
}

.board-schedule__event:hover,
.board-schedule__deadline:hover {
  border-color: var(--color-line);
  background: var(--color-hover-fill);
}

.board-schedule__time {
  flex: none;
  color: var(--color-muted);
  font-family: 'Cascadia Mono', 'Consolas', monospace;
  font-size: 10px;
  white-space: nowrap;
}

.board-schedule__text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.board-schedule__deadline {
  color: var(--color-error);
}

.board-schedule__deadline.is-done {
  color: var(--color-muted);
}

.board-schedule__deadline.is-done .board-schedule__deadline-text {
  text-decoration: line-through;
}

.board-schedule__deadline-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.board-schedule__check {
  flex: none;
  color: var(--color-accent);
  font-size: 10px;
}
</style>
