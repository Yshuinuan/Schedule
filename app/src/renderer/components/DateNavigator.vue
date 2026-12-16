<script setup lang="ts">
/**
 * 白板顶部日期 + 左右三角。
 * 只在「昨天 / 今天 / 明天」之间切换（R11）：到边界时对应三角禁用，不提供“返回今日”。
 */
interface Props {
  label: string
  canPrev: boolean
  canNext: boolean
}

defineProps<Props>()

const emit = defineEmits<{
  prev: []
  next: []
}>()
</script>

<template>
  <div class="date-navigator">
    <button
      class="date-navigator__arrow"
      type="button"
      aria-label="前一天"
      :disabled="!canPrev"
      @click="emit('prev')"
    >
      <svg class="date-navigator__icon" viewBox="0 0 20 20" aria-hidden="true">
        <path
          d="M12.1 4.4 5.5 10l6.6 5.6"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </svg>
    </button>
    <h1 class="date-navigator__label">{{ label }}</h1>
    <button
      class="date-navigator__arrow"
      type="button"
      aria-label="后一天"
      :disabled="!canNext"
      @click="emit('next')"
    >
      <svg class="date-navigator__icon" viewBox="0 0 20 20" aria-hidden="true">
        <path
          d="M7.9 4.4 14.5 10l-6.6 5.6"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </svg>
    </button>
  </div>
</template>

<style scoped>
.date-navigator {
  display: flex;
  align-items: center;
  gap: 2px;
  justify-content: center;
}

.date-navigator__label {
  margin: 0;
  color: var(--color-ink);
  font-family: var(--font-display);
  text-shadow: var(--glass-print);
  font-variant-numeric: tabular-nums;
  font-size: var(--text-page-title);
  font-weight: var(--font-weight-semibold);
  letter-spacing: normal;
  line-height: 1.3;
  white-space: nowrap;

}

.date-navigator__arrow {
  display: flex;
  align-items: center;
  justify-content: center;
  width: var(--hit-area-min);
  height: var(--hit-area-min);
  padding: 0;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--color-ink);
  cursor: pointer;
  transition: background-color 120ms ease;
}

.date-navigator__arrow:hover:not(:disabled) {
  background: var(--color-hover-fill);
}

.date-navigator__arrow:disabled {
  cursor: default;
  opacity: 0.28;
}

.date-navigator__icon {
  width: var(--icon-size);
  height: var(--icon-size);
}
</style>
