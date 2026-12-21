<script setup lang="ts">
/**
 * 日历左下悬浮工具组（视觉 02/06 节与 R19）：顺序固定为
 * 「新建 → 周/月 → 上一期 → 下一期」，追加在全局「新建」之后。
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
      {{ view === 'week' ? '周视图' : '月视图' }}
      <svg width="12" height="14" viewBox="0 0 12 14" aria-hidden="true"><path d="M1 5h9L7 2m4 7H2l3 3" stroke="currentColor" fill="none"/></svg>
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

  </div>
</template>
