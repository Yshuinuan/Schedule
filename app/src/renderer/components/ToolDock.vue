<script setup lang="ts">
/**
 * 白板左下工具组：顺序固定为「新建」「便签框」（视觉 02 节）。
 * 20 px 图形、≥36 px 点击区、玻璃面板、悬停/聚焦显示名称；「便签框」按钮同时是
 * 板内便签的收纳落点（`data-tray-drop-target`）。
 */
interface Props {
  trayActive: boolean
  trayHighlight: boolean
}

defineProps<Props>()

const emit = defineEmits<{
  create: []
  toggleTray: []
}>()
</script>

<template>
  <div class="tool-dock" data-board-dock role="toolbar" aria-label="白板工具">
    <button class="tool-dock__button" type="button" aria-label="新建" @click="emit('create')">
      <svg class="tool-dock__icon" viewBox="0 0 20 20" aria-hidden="true">
        <path
          d="M10 4.3v11.4M4.3 10h11.4"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
        />
      </svg>
      <span class="tool-dock__tip" aria-hidden="true">新建</span>
    </button>
    <button
      class="tool-dock__button"
      :class="{ 'is-active': trayActive, 'is-drop-target': trayHighlight }"
      data-tray-drop-target
      type="button"
      aria-label="便签框"
      @click="emit('toggleTray')"
    >
      <svg class="tool-dock__icon" viewBox="0 0 20 20" aria-hidden="true">
        <path
          d="M4.4 6.4 10 3.6l5.6 2.8v7.2L10 16.4l-5.6-2.8z"
          fill="none"
          stroke="currentColor"
          stroke-width="1.4"
          stroke-linejoin="round"
        />
        <path
          d="M4.5 6.5 10 9.3l5.5-2.8M10 9.3v7"
          fill="none"
          stroke="currentColor"
          stroke-width="1.4"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </svg>
      <span class="tool-dock__tip" aria-hidden="true">便签框</span>
    </button>
  </div>
</template>

<style scoped>
.tool-dock {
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

.tool-dock__button {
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

.tool-dock__button:hover {
  background: var(--color-hover-fill);
}

.tool-dock__button.is-active {
  background: var(--color-accent-soft);
  color: var(--color-accent);
}

.tool-dock__button.is-drop-target {
  background: var(--color-accent-soft);
  outline: 2px solid var(--color-accent);
  outline-offset: -2px;
}

.tool-dock__icon {
  width: var(--icon-size);
  height: var(--icon-size);
}

.tool-dock__tip {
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

.tool-dock__button:hover .tool-dock__tip,
.tool-dock__button:focus-visible .tool-dock__tip {
  opacity: 1;
  transform: translate(-50%, 0);
}
</style>
