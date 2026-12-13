<script setup lang="ts">
/**
 * 主页面切换器（Q21 收口）：白板 / 日历 / 资源库 三格。
 *
 * 位置选择（汇报里说明）：固定在**右下角**。理由：视觉 02 节把“全局入口”定义在两组底部角落，
 * 页面导航属于全局层而不是页面专属工具；左下已被「新建 + 便签框 / 日历工具组」占满，
 * 右下当前为空，三格放在这里既不遮挡三个页面的标题/日期/期间表头，也方便后续把番茄钟、
 * 设置、AI 这三个全局入口接在同一组里。
 */
import { storeToRefs } from 'pinia'

import { usePageStore, type AppPage } from '../stores/page'

const page = usePageStore()
const { currentPage } = storeToRefs(page)

const ITEMS: Array<{ page: AppPage; label: string }> = [
  { page: 'board', label: '白板' },
  { page: 'calendar', label: '日历' },
  { page: 'resources', label: '资源库' },
]

function go(target: AppPage): void {
  if (target === 'board') page.goBoard()
  else if (target === 'calendar') page.goCalendar()
  else page.goResources()
}
</script>

<template>
  <nav class="page-switcher" data-page-switcher aria-label="主页面切换">
    <button
      v-for="item in ITEMS"
      :key="item.page"
      class="page-switcher__button"
      :class="{ 'is-active': currentPage === item.page }"
      :data-page-switch="item.page"
      type="button"
      :aria-current="currentPage === item.page ? 'page' : undefined"
      :aria-label="item.label"
      @click="go(item.page)"
    >
      <svg v-if="item.page === 'board'" class="page-switcher__icon" viewBox="0 0 20 20" aria-hidden="true">
        <rect x="3" y="4" width="14" height="12" rx="1.4" fill="none" stroke="currentColor" stroke-width="1.4" />
        <path d="M3.4 8h13.2M6.2 4.3v-1.6M13.8 4.3v-1.6" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" />
        <path d="M6.4 11.2h3.2M6.4 13.4h5.6" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" />
      </svg>
      <svg v-else-if="item.page === 'calendar'" class="page-switcher__icon" viewBox="0 0 20 20" aria-hidden="true">
        <rect x="3.2" y="4.4" width="13.6" height="12.2" rx="1.6" fill="none" stroke="currentColor" stroke-width="1.4" />
        <path d="M3.6 8h12.8M6.8 3.2v2.6M13.2 3.2v2.6M6.8 11h2.1M11 11h2.2M6.8 13.6h2.1" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" />
      </svg>
      <svg v-else class="page-switcher__icon" viewBox="0 0 20 20" aria-hidden="true">
        <path d="M3.2 5.2h4.1v12H3.2zM8.2 3.2h3.6v14H8.2zM12.8 5.2h4v12h-4z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" />
      </svg>
      <span class="page-switcher__label">{{ item.label }}</span>
    </button>
    <button
      class="page-switcher__button"
      :class="{ 'is-active': currentPage === 'settings' }"
      data-settings-open
      type="button"
      aria-label="设置"
      :aria-current="currentPage === 'settings' ? 'page' : undefined"
      @click="page.openSettings()"
    >
      <svg class="page-switcher__icon" viewBox="0 0 20 20" aria-hidden="true">
        <circle cx="10" cy="10" r="2.6" fill="none" stroke="currentColor" stroke-width="1.4" />
        <path
          d="M10 2.6l.8 2.1 2.1-.7 1.1 1.9 2.1.8-.7 2.1.7 2.1-2.1.8-1.1 1.9-2.1-.7-.8 2.1-.8-2.1-2.1.7-1.1-1.9-2.1-.8.7-2.1-.7-2.1 2.1-.8 1.1-1.9 2.1.7z"
          fill="none"
          stroke="currentColor"
          stroke-width="1.1"
          stroke-linejoin="round"
        />
      </svg>
      <span class="page-switcher__label">设置</span>
    </button>
  </nav>
</template>

<style scoped>
.page-switcher {
  position: fixed;
  right: var(--space-group);
  bottom: var(--space-group);
  z-index: 60;
  display: flex;
  gap: 4px;
  padding: 5px;
  border: 1px solid var(--color-glass-border);
  border-radius: var(--radius-panel);
  background: var(--color-glass-fill);
  box-shadow: var(--shadow-panel);
  backdrop-filter: blur(6px);
}

.page-switcher__button {
  display: flex;
  width: var(--hit-area-min);
  height: var(--hit-area-min);
  align-items: center;
  justify-content: center;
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

.page-switcher__button:hover {
  background: var(--color-hover-fill);
}

.page-switcher__button.is-active {
  background: var(--color-accent-soft);
  color: var(--color-accent);
}

.page-switcher__icon {
  width: var(--icon-size);
  height: var(--icon-size);
}

/* 名称用 tooltip：默认隐藏、悬停/聚焦显示，避免三格占宽。 */
.page-switcher__label {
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

.page-switcher__button {
  position: relative;
}

.page-switcher__button:hover .page-switcher__label,
.page-switcher__button:focus-visible .page-switcher__label {
  opacity: 1;
  transform: translate(-50%, 0);
}
</style>
