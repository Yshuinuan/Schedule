<script setup lang="ts">
import { storeToRefs } from 'pinia'

import AiPanel from './components/AiPanel.vue'
import PageSwitcher from './components/PageSwitcher.vue'
import TimerDock from './components/TimerDock.vue'
import CalendarView from './views/CalendarView.vue'
import BoardView from './views/BoardView.vue'
import ResourcesView from './views/ResourcesView.vue'
import SettingsView from './views/SettingsView.vue'
import { usePageStore } from './stores/page'

const page = usePageStore()
const { currentPage } = storeToRefs(page)
</script>

<template>
  <div class="app-shell">
    <BoardView v-show="currentPage === 'board'" :active="currentPage === 'board'" />
    <CalendarView v-show="currentPage === 'calendar'" :active="currentPage === 'calendar'" />
    <ResourcesView v-show="currentPage === 'resources'" :active="currentPage === 'resources'" />
    <SettingsView v-if="currentPage === 'settings'" />
    <PageSwitcher />
    <TimerDock />
    <AiPanel />
  </div>
</template>

<style>
*,
*::before,
*::after {
  box-sizing: border-box;
}

html,
body,
#app {
  height: 100%;
  margin: 0;
}

body {
  overflow: hidden;
  background: var(--color-board-bg);
  color: var(--color-ink);
  font-family: var(--font-sans);
  font-size: var(--text-body);
  line-height: var(--line-height-body);
  -webkit-font-smoothing: antialiased;
}

button {
  color: inherit;
  font-family: inherit;
  font-size: inherit;
}

:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 2px;
}

.app-shell {
  position: relative;
  height: 100%;
}

@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    transition-duration: 0.01ms !important;
    animation-duration: 0.01ms !important;
  }
}
</style>
