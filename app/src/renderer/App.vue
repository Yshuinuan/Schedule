<script setup lang="ts">
import { useResourcesStore } from './stores/resources'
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
import { useGuideStore } from './stores/guide'
import { contextTopic } from './guide/context'
import GuideLayer from './guide/GuideLayer.vue'

const shell = ref<HTMLElement>()
const boardView = ref<InstanceType<typeof BoardView>>()
const aiPanel = ref<InstanceType<typeof AiPanel>>()
const timerDock = ref<InstanceType<typeof TimerDock>>()
const tools = ref<HTMLElement>()
let sizeObserver: ResizeObserver | undefined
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

const importMessage = ref('')
let noticeTimer: ReturnType<typeof setTimeout>
function imported(event: Event) {
  importMessage.value = (event as CustomEvent<string>).detail
  clearTimeout(noticeTimer)
  if (!importMessage.value.endsWith('…')) {
    void useResourcesStore().load()
    noticeTimer = setTimeout(() => { importMessage.value = '' }, 4500)
  }
}
const guide = useGuideStore()
function helpKey(event: KeyboardEvent) {
  if (event.key !== 'F1' || event.isComposing) return
  event.preventDefault()
  if (!guide.mode && !board.dragState) guide.manual(contextTopic(page.currentPage))
}
onMounted(() => {
  window.addEventListener('keydown', helpKey, true)
  window.addEventListener('resource-import', imported)
  if (!shell.value || !tools.value) return
  if (typeof ResizeObserver !== 'undefined') {
    sizeObserver = new ResizeObserver(() => {
      const dock = tools.value
      const container = shell.value
      if (!dock || !container) return
      container.style.setProperty('--dock-height', `${dock.offsetHeight}px`)
      container.style.setProperty('--dock-width', `${dock.offsetWidth}px`)
    })
    sizeObserver.observe(tools.value)
  }
  modalObserver = new MutationObserver(syncOverlays)
  modalObserver.observe(shell.value, { childList: true, subtree: true })
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', helpKey, true)
  window.removeEventListener('resource-import', imported)
  clearTimeout(noticeTimer)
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

// 在工作区完成的单击才收起浮窗。拖动后浏览器可能在两个端点的共同父元素派发 click。
let press: { target: EventTarget | null; x: number; y: number } | null = null

function rememberPress(event: PointerEvent): void {
  press = event.button === 0 && !shell.value?.querySelector('[data-task-menu]') ? { target: event.target, x: event.clientX, y: event.clientY } : null
}

function checkDrag(event: PointerEvent): void {
  if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) >= 4) press = null
}

function onWorkspaceClick(event: MouseEvent): void {
  const start = press
  press = null
  const target = event.target
  if (event.button !== 0 || !(target instanceof Element) || !target.closest('main')) return
  if (event.detail > 0 && start?.target !== target) return
  if (target.closest(
    'aside, nav, button, a, input, textarea, select, label, summary, [contenteditable], [role="button"], ' +
    '[role="dialog"], [role="toolbar"], .board__card-slot, [data-board-context-menu], ' +
    '[data-edit-zone-id], [data-edit-decor-id], [data-resource-row]',
  )) return
  if (shell.value?.querySelector('[aria-modal="true"]')) return
  if (aiPanel.value?.dismissOnBlank() || timerDock.value?.dismissOnBlank()) return
  if (currentPage.value === 'board') boardView.value?.dismissOnBlank()
  if (currentPage.value === 'calendar' && calendar.blockPanelOpen && !calendar.saving) calendar.closeBlockPanel()
}

/** 日程对话框只在 App 挂一处：白板/日历任一入口共用同一份 linkedNotes props。 */
async function onEditorSave(input: SaveEventInput): Promise<void> {
  await calendar.saveEvent(input)
  if (board.currentDay !== '') await calendar.loadBoardDay(board.currentDay)
}

async function onEditorDelete(): Promise<void> {
  if (editingEvent.value === null) return
  await calendar.deleteEvent(editingEvent.value)
  await syncNotes()
}

async function onEditorSkip(): Promise<void> {
  if (editingEvent.value === null) return
  await calendar.skipEventOccurrence(editingEvent.value)
  if (board.currentDay !== '') await calendar.loadBoardDay(board.currentDay)
}

async function onCreateLinkedNote(
  input: Omit<CreateLinkedNoteInput, 'eventId'>,
): Promise<void> {
  if (await calendar.createLinkedNote(input)) await syncNotes()
}

async function syncNotes() {
  if (!board.currentDay) return
  await Promise.all([board.refreshBoardSnapshot(), calendar.loadBoardDay(board.currentDay)])
}

async function onLinkNote(itemId: string) {
  if (await calendar.linkExistingNote(itemId)) await syncNotes()
}

async function onUnlinkLinkedNote(itemId: string): Promise<void> {
  if (await calendar.unlinkLinkedNote(itemId)) await syncNotes()
}
</script>

<template>
  <div ref="shell" class="app-shell" :class="{ 'nav-compact': page.compactNav }"
    @focusin="rememberTrigger"
    @pointerdown.capture="rememberPress"
    @pointermove.capture="checkDrag"
    @pointercancel.capture="press = null"
    @click="onWorkspaceClick"
  >
    <div v-if="importMessage" role="status" style="position:fixed;top:48px;left:50%;transform:translateX(-50%);z-index:9999;padding:9px 18px;border-radius:9px;background:#234c44;color:white;pointer-events:none">{{ importMessage }}</div>
    <BoardView ref="boardView" v-show="currentPage === 'board'" :active="currentPage === 'board'" />
    <CalendarView v-show="currentPage === 'calendar'" :active="currentPage === 'calendar'" />
    <ResourcesView v-show="currentPage === 'resources'" :active="currentPage === 'resources'" />
    <SettingsView v-if="currentPage === 'settings' || guide.restore === 'settings'" v-show="currentPage === 'settings'" />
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
      :search-notes="calendar.linkChoices"
      @link-note="onLinkNote"
      @unlink-note="onUnlinkLinkedNote"
    />
    <PageSwitcher />
    <div ref="tools" class="global-tools">
      <TimerDock ref="timerDock" />
      <AiPanel ref="aiPanel" />
    </div>
    <GuideLayer v-if="guide.mode" />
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
  --rail: 88px;
  --mast: 76px;
  --edge: clamp(20px, 2.2vw, 40px);
  --dock-clearance: calc(var(--space-group) + var(--dock-height) + 16px);
  --board-clearance: 0px;
  position: relative;
  height: 100%;
  padding-left: var(--rail);
}

@media (max-width: 1130px) {
  .app-shell { --rail: 76px; --mast: 64px; }
}
.app-shell.nav-compact { --rail: 56px; }

.global-tools {
  position: fixed;
  right: var(--edge);
  bottom: var(--space-group);
  z-index: 45;
  display: flex;
  flex-direction: row-reverse;
  align-items: center;
  gap: 8px;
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
