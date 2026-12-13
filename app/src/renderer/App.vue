<script setup lang="ts">
import { storeToRefs } from 'pinia'

import AiPanel from './components/AiPanel.vue'
import EventFormDialog from './components/EventFormDialog.vue'
import PageSwitcher from './components/PageSwitcher.vue'
import TimerDock from './components/TimerDock.vue'
import CalendarView from './views/CalendarView.vue'
import BoardView from './views/BoardView.vue'
import ResourcesView from './views/ResourcesView.vue'
import SettingsView from './views/SettingsView.vue'
import type { CreateLinkedNoteInput, SaveEventInput } from '../shared/api'
import { useBoardStore } from './stores/board'
import { useCalendarStore } from './stores/calendar'
import { usePageStore } from './stores/page'

const page = usePageStore()
const board = useBoardStore()
const calendar = useCalendarStore()
const { currentPage } = storeToRefs(page)
const {
  editorOpen,
  editingEvent,
  saving: calendarSaving,
  error: calendarError,
  linkedNotes,
  linkedNotesLoading,
  linkedNotesSaving,
  linkedNotesError,
  linkedNotesSavedToken,
} = storeToRefs(calendar)

/** 日程对话框只在 App 挂一处：白板/日历任一入口共用同一份 linkedNotes props。 */
async function onEditorSave(input: SaveEventInput): Promise<void> {
  await calendar.saveEvent(input)
  if (board.currentDay !== '') await calendar.loadBoardDay(board.currentDay)
}

async function onEditorDelete(): Promise<void> {
  if (editingEvent.value === null) return
  await calendar.deleteEvent(editingEvent.value)
  if (board.currentDay !== '') await calendar.loadBoardDay(board.currentDay)
}

async function onEditorSkip(): Promise<void> {
  if (editingEvent.value === null) return
  await calendar.skipEventOccurrence(editingEvent.value)
  if (board.currentDay !== '') await calendar.loadBoardDay(board.currentDay)
}

async function onCreateLinkedNote(
  input: Omit<CreateLinkedNoteInput, 'eventId'>,
): Promise<void> {
  await calendar.createLinkedNote(input)
}

async function onUnlinkLinkedNote(itemId: string): Promise<void> {
  await calendar.unlinkLinkedNote(itemId)
}
</script>

<template>
  <div class="app-shell">
    <BoardView v-show="currentPage === 'board'" :active="currentPage === 'board'" />
    <CalendarView v-show="currentPage === 'calendar'" :active="currentPage === 'calendar'" />
    <ResourcesView v-show="currentPage === 'resources'" :active="currentPage === 'resources'" />
    <SettingsView v-if="currentPage === 'settings'" />
    <EventFormDialog
      v-if="editorOpen && editingEvent !== null"
      :event="editingEvent"
      :saving="calendarSaving"
      :error="calendarError"
      :linked-notes="linkedNotes"
      :linked-notes-loading="linkedNotesLoading"
      :linked-notes-saving="linkedNotesSaving"
      :linked-notes-error="linkedNotesError"
      :linked-notes-saved-token="linkedNotesSavedToken"
      @cancel="calendar.closeEditor()"
      @save="onEditorSave"
      @delete="onEditorDelete"
      @skip="onEditorSkip"
      @create-linked-note="onCreateLinkedNote"
      @unlink-note="onUnlinkLinkedNote"
    />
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
