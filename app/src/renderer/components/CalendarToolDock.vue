<script setup lang="ts">
/** 左下只保留新建和视图切换，翻页跟随顶部日期。 */
import type { CalendarViewMode } from '../lib/calendar'

interface Props {
  view: CalendarViewMode
}

defineProps<Props>()

const emit = defineEmits<{
  create: []
  toggleView: []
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

  </div>
</template>
