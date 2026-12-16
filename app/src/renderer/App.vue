<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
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

const shell = ref<HTMLElement>()
const tools = ref<HTMLElement>()
let sizeObserver: ResizeObserver | undefined
let observedCaption: HTMLElement | null = null
let modalObserver: MutationObserver | undefined
const blocked = new Set<HTMLElement>()
const openModals = new Map<HTMLElement, HTMLElement | null>()

// 新建面板挂载时立即聚焦正文，早于 MutationObserver 的通知。
function rememberTrigger(event: FocusEvent): void {
  if (!(event.target instanceof HTMLElement)) return
  const dialog = event.target.closest<HTMLElement>('[aria-modal="true"]')
  if (dialog && !openModals.has(dialog) && event.relatedTarget instanceof HTMLElement) {
    openModals.set(dialog, event.relatedTarget)
  }
}

function syncOverlays(): void {
  const caption = tools.value?.querySelector<HTMLElement>('.timer-caption') ?? null
  if (caption !== observedCaption) {
    if (observedCaption) sizeObserver?.unobserve(observedCaption)
    observedCaption = caption
    if (caption) sizeObserver?.observe(caption)
    else shell.value?.style.removeProperty('--caption-height')
  }
  const dialogs = shell.value?.querySelectorAll<HTMLElement>('[aria-modal="true"]')
  if (!dialogs) return
  // 只禁用模态框所在路径以外的兄弟节点，保留已存在的 inert 状态。
  const top = dialogs[dialogs.length - 1]
  const next = new Set<HTMLElement>()
  for (let branch = top?.parentElement; branch && branch !== shell.value; branch = branch.parentElement) {
    for (const sibling of Array.from(branch.parentElement?.children ?? [])) {
      if (sibling !== branch && sibling instanceof HTMLElement) next.add(sibling)
    }
  }
  for (const node of blocked) {
    if (!next.has(node)) {
      node.inert = false
      blocked.delete(node)
    }
  }
  for (const [dialog, trigger] of openModals) {
    if (!Array.from(dialogs).includes(dialog)) {
      openModals.delete(dialog)
      trigger?.focus({ preventScroll: true })
    }
  }
  for (const dialog of dialogs) {
    if (openModals.has(dialog)) continue
    const trigger = document.activeElement
    openModals.set(dialog, trigger instanceof HTMLElement ? trigger : null)
    if (!dialog.contains(trigger)) {
      dialog.tabIndex = -1
      dialog.focus({ preventScroll: true })
    }
  }
  for (const node of next) {
    if (!node.inert) {
      node.inert = true
      blocked.add(node)
    }
  }
}

onMounted(() => {
  if (!shell.value || !tools.value) return
  if (typeof ResizeObserver !== 'undefined') {
    sizeObserver = new ResizeObserver(() => {
      const dock = tools.value
      const container = shell.value
      if (!dock || !container) return
      container.style.setProperty('--dock-height', `${dock.offsetHeight}px`)
      container.style.setProperty('--dock-width', `${dock.offsetWidth}px`)
      container.style.setProperty('--caption-height', `${observedCaption?.offsetHeight ?? 0}px`)
    })
    sizeObserver.observe(tools.value)
  }
  modalObserver = new MutationObserver(syncOverlays)
  modalObserver.observe(shell.value, { childList: true, subtree: true })
})

onBeforeUnmount(() => {
  sizeObserver?.disconnect()
  modalObserver?.disconnect()
})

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
  <div ref="shell" class="app-shell" @focusin="rememberTrigger">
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
    <div ref="tools" class="global-tools">
      <PageSwitcher />
      <TimerDock />
      <AiPanel />
    </div>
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
  --dock-clearance: calc(var(--space-group) + var(--dock-height) + 12px);
  --board-clearance: calc(var(--dock-clearance) - var(--board-inset) - 1px);
}

@media (max-width: 1250px) {
  .app-shell {
    --dock-clearance: calc(var(--space-group) + max(var(--dock-height), var(--caption-height, 0px)) + 12px);
  }
}

.global-tools {
  position: fixed;
  right: var(--space-group);
  bottom: var(--space-group);
  z-index: 60;
  display: flex;
  flex-direction: row-reverse;
  align-items: center;
  gap: 4px;
  padding: 5px;
  border: 1px solid var(--color-glass-border);
  border-radius: var(--radius-panel);
  box-shadow: var(--shadow-panel);
}

.global-tools::before {
  position: absolute;
  inset: 0;
  z-index: -1;
  border-radius: inherit;
  background: var(--color-glass-fill);
  backdrop-filter: blur(10px);
  content: '';
}

.app-shell :has(> [aria-modal="true"]) {
  z-index: 100;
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
