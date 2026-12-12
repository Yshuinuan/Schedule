<script setup lang="ts">
/**
 * 日历左下悬浮工具组（视觉 02/06 节与 R19）：顺序固定为
 * 「新建 → 周/月 → 上一期 → 下一期 → 返回白板」，追加在全局「新建」之后。
 */
import type { CalendarViewMode } from '../lib/calendar'

interface Props {
  view: CalendarViewMode
}

defineProps<Props>()

const emit = defineEmits<{
  create: []
  toggleView: []
  prev: []
  next: []
  back: []
}>()
</script>

<template>
  <div class="calendar-dock" data-calendar-dock role="toolbar" aria-label="日历工具">
    <button class="calendar-dock__button" data-calendar-create type="button" aria-label="新建" @click="emit('create')">
      <svg class="calendar-dock__icon" viewBox="0 0 20 20" aria-hidden="true">
        <path d="M10 4.3v11.4M4.3 10h11.4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
      </svg>
      <span class="calendar-dock__tip" aria-hidden="true">新建</span>
    </button>

    <button
      class="calendar-dock__button calendar-dock__button--text"
      data-calendar-view-toggle
      type="button"
      :aria-label="view === 'week' ? '切换到月视图' : '切换到周视图'"
      @click="emit('toggleView')"
    >
      {{ view === 'week' ? '周' : '月' }}
      <span class="calendar-dock__tip" aria-hidden="true">
        {{ view === 'week' ? '切换到月视图' : '切换到周视图' }}
      </span>
    </button>

    <button class="calendar-dock__button" data-calendar-prev type="button" aria-label="上一期" @click="emit('prev')">
      <svg class="calendar-dock__icon" viewBox="0 0 20 20" aria-hidden="true">
        <path d="M12.2 4.8 7 10l5.2 5.2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" />
      </svg>
      <span class="calendar-dock__tip" aria-hidden="true">上一期</span>
    </button>

    <button class="calendar-dock__button" data-calendar-next type="button" aria-label="下一期" @click="emit('next')">
      <svg class="calendar-dock__icon" viewBox="0 0 20 20" aria-hidden="true">
        <path d="M7.8 4.8 13 10l-5.2 5.2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" />
      </svg>
      <span class="calendar-dock__tip" aria-hidden="true">下一期</span>
    </button>

    <button class="calendar-dock__button" data-calendar-back type="button" aria-label="返回白板" @click="emit('back')">
      <svg class="calendar-dock__icon" viewBox="0 0 20 20" aria-hidden="true">
        <path d="M4.2 9.7 10 4.4l5.8 5.3M6 8.4v7.2h8V8.4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
      </svg>
      <span class="calendar-dock__tip" aria-hidden="true">返回白板</span>
    </button>
  </div>
</template>

<style scoped>
.calendar-dock {
  position: absolute;
  bottom: var(--space-group);
  left: var(--space-group);
  z-index: 40;
  display: flex;
  gap: 4px;
  padding: 5px;
  border: 1px solid var(--color-glass-border);
  border-radius: var(--radius-panel);
  background: var(--color-glass-fill);
  box-shadow: var(--shadow-panel);
  backdrop-filter: blur(6px);
}

.calendar-dock__button {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: var(--hit-area-min);
  height: var(--hit-area-min);
  padding: 0;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--color-ink);
  cursor: pointer;
  transition:
    background-color 120ms ease,
    color 120ms ease;
}

.calendar-dock__button:hover {
  background: var(--color-hover-fill);
}

.calendar-dock__button--text {
  font-size: var(--text-body);
  font-weight: var(--font-weight-semibold);
}

.calendar-dock__icon {
  width: var(--icon-size);
  height: var(--icon-size);
}

.calendar-dock__tip {
  position: absolute;
  bottom: calc(100% + 8px);
  left: 50%;
  padding: 3px 8px;
  border: 1px solid var(--color-glass-border);
  border-radius: 6px;
  background: var(--color-glass-fill);
  box-shadow: var(--shadow-panel);
  color: var(--color-ink);
  font-size: var(--text-aux);
  line-height: 1.5;
  white-space: nowrap;
  opacity: 0;
  pointer-events: none;
  transform: translate(-50%, 2px);
  transition:
    opacity 120ms ease,
    transform 120ms ease;
}

.calendar-dock__button:hover .calendar-dock__tip,
.calendar-dock__button:focus-visible .calendar-dock__tip {
  opacity: 1;
  transform: translate(-50%, 0);
}
</style>
