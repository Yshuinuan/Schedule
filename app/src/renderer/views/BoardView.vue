<script setup lang="ts">
/**
 * 每日白板页面：完整板面 + 白板笔日期 + 卡片层 + 左下工具组 + 便签框 + 新建面板。
 *
 * 数据一律经 `data/index.ts` 注入的 `BoardDataSource`；本页不出现 IPC / `window.api`。
 * 板卡坐标是相对画布的比例，渲染时换算成百分比，因此窗口缩放不需要重算数据。
 */
import { computed, onMounted } from 'vue'
import { storeToRefs } from 'pinia'

import type { BoardCardDto, ItemDto, WorkLogInput } from '../../shared/api'
import CreateNoteDialog from '../components/CreateNoteDialog.vue'
import DateNavigator from '../components/DateNavigator.vue'
import DocumentCard from '../components/DocumentCard.vue'
import DocumentDialog from '../components/DocumentDialog.vue'
import NoteTray from '../components/NoteTray.vue'
import StickyNoteCard from '../components/StickyNoteCard.vue'
import TaskDetailPanel from '../components/TaskDetailPanel.vue'
import ToolDock from '../components/ToolDock.vue'
import { useCardDrag } from '../composables/useCardDrag'
import { boardDataSource } from '../data'
import { formatBoardDate } from '../lib/dateFormat'
import type { CreateNotePayload } from '../lib/taskNote'
import type { TaskActionTarget } from '../lib/taskStatus'
import { useBoardStore } from '../stores/board'
import { useCalendarStore } from '../stores/calendar'
import { usePageStore } from '../stores/page'

const store = useBoardStore()
const calendar = useCalendarStore()
const page = usePageStore()
const {
  cards,
  showTray,
  createOpen,
  saving,
  lastError,
  loading,
  ready,
  dragState,
  canGoPrevious,
  canGoNext,
  currentDay,
  documentOpen,
  documentDetail,
  documentLoading,
  documentSaving,
  documentError,
  documentStale,
  documentHint,
  documentResetToken,
  documentReadonly,
  documentReadonlyReason,
} = storeToRefs(store)

const drag = useCardDrag()
/** 文档卡：按下点与当前点距离，用于区分“拖动”和“点击打开全文窗”。 */
let docPress: { x: number; y: number } | null = null

onMounted(() => {
  void store.init(boardDataSource)
})

const dateLabel = computed(() => (currentDay.value === '' ? '' : formatBoardDate(currentDay.value)))
const dialogSaving = computed(() => saving.value || calendar.saving)
const dialogError = computed(() => lastError.value ?? calendar.error)
const feedbackText = computed(() => lastError.value ?? (saving.value ? '正在保存…' : ''))
const feedbackTone = computed(() => (lastError.value ? 'error' : 'info'))
const ghostItem = computed<ItemDto | null>(() => dragState.value?.item ?? null)

function cardStyle(card: BoardCardDto): Record<string, string> {
  return {
    left: `${card.x * 100}%`,
    top: `${card.y * 100}%`,
    width: `${card.w * 100}%`,
    height: `${card.h * 100}%`,
  }
}

const ghostStyle = computed<Record<string, string>>(() => {
  const state = dragState.value
  const emptyStyle: Record<string, string> = {}
  if (!state) return emptyStyle
  return {
    width: `${state.sizePx.width}px`,
    height: `${state.sizePx.height}px`,
    transform: `translate(${state.pointer.x - state.grab.x}px, ${state.pointer.y - state.grab.y}px)`,
  }
})

function isDraggingCard(card: BoardCardDto): boolean {
  const state = dragState.value
  return state !== null && state.kind === 'board' && state.card?.id === card.id
}

function onCardPointerDown(card: BoardCardDto, event: PointerEvent): void {
  if (card.docId !== null) docPress = { x: event.clientX, y: event.clientY }
  drag.startCardDrag(card, event)
}

function onDocumentCardClick(docId: string | null, event: MouseEvent): void {
  if (docId === null) return
  const press = docPress
  docPress = null
  if (press !== null && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 4) return
  void store.openDocument(docId)
}

const ghostDocument = computed(() => {
  const docId = dragState.value?.card?.docId ?? null
  return docId === null ? null : store.documentFor(docId)
})

function onTrayDragStart(item: ItemDto, event: PointerEvent): void {
  drag.startTrayDrag(item, event)
}

function onOpenDetail(itemId: string): void {
  void store.openDetail(itemId)
}

async function onTransitionTask(target: TaskActionTarget): Promise<void> {
  await store.transitionTask(target)
}

async function onRecordWork(input: WorkLogInput): Promise<void> {
  await store.recordWork(input)
}

async function onSubmitCreate(payload: CreateNotePayload): Promise<void> {
  let created: boolean
  if (payload.kind === 'plain') created = await store.createPlainNote(payload.bodyMd)
  else if (payload.kind === 'task') created = await store.createTask(payload.input)
  else if (payload.kind === 'repeat') created = await store.createRepeat(payload.input)
  else if (payload.kind === 'event') created = await calendar.saveEvent(payload.input)
  else if (payload.kind === 'eventSeries') created = await calendar.createEventSeries(payload.input)
  else if (payload.kind === 'document') created = await store.createDocument(payload.title, payload.bodyMd)
  else created = await store.createBook(payload.input)
  // 失败时保留面板与已填内容，原因由对应 store 的错误就地显示。
  if (created) store.closeCreate()
}

function onSkipRepeat(): void {
  void store.skipRepeatInstance()
}

function onOpenBook(bookId: string): void {
  void store.openBook(bookId)
}

function onAddBookChild(title: string): void {
  void store.addBookChild(title)
}

function onConfirmBook(confirmedRemaining: number): void {
  void store.confirmBookDone(confirmedRemaining)
}

function onOpenTrayDetail(item: ItemDto): void {
  // 归档本内子任务的详情也保持只读。
  void store.openDetail(item.id, { readonly: store.bookReadonly })
}

function onSwitchTrayTab(tab: 'notes' | 'archived'): void {
  void store.setTrayTab(tab)
}

function onOpenArchivedItem(itemId: string): void {
  void store.openArchivedItem(itemId)
}

function onOpenArchivedBook(bookId: string): void {
  void store.openArchivedBook(bookId)
}

async function onDocumentSave(payload: { title: string; bodyMd: string }): Promise<void> {
  await store.saveDocumentSnapshot(payload.title, payload.bodyMd)
}

async function onDocumentOverwrite(payload: { title: string; bodyMd: string }): Promise<void> {
  await store.overwriteDocument(payload.title, payload.bodyMd)
}

async function onDocumentDiscard(): Promise<void> {
  await store.discardDocumentChanges()
}

async function onDocumentArchive(): Promise<void> {
  await store.archiveDocument()
}

function onRestoreArchivedItem(): void {
  void store.restoreArchivedItem()
}

function onDeleteArchivedItem(): void {
  void store.deleteArchivedItem()
}

function onRestoreArchivedBook(): void {
  void store.restoreArchivedBook()
}

function onDeleteArchivedBook(): void {
  void store.deleteArchivedBook()
}

function onPrev(): void {
  void store.switchDay(-1)
}

function onNext(): void {
  void store.switchDay(1)
}
</script>

<template>
  <main class="board-page">
    <section class="board" aria-label="每日白板">
      <header class="board__header">
        <p class="board__brand">日程白板</p>
        <DateNavigator
          :label="dateLabel"
          :can-prev="canGoPrevious"
          :can-next="canGoNext"
          @prev="onPrev"
          @next="onNext"
        />
        <!-- Q21：页面切换器尚未设计，这里只是临时入口（阶段 4 加资源库时整块替换），
             不接入悬浮工具排序逻辑；保留稳定的 data-open-calendar 供将来替换/测试。 -->
        <button
          class="board__page-link"
          data-open-calendar
          type="button"
          aria-label="打开日历"
          @click="page.goCalendar()"
        >
          <svg class="board__page-icon" viewBox="0 0 20 20" aria-hidden="true">
            <rect x="3.4" y="5" width="13.2" height="11.2" rx="1.6" fill="none" stroke="currentColor" stroke-width="1.4" />
            <path d="M3.8 8.6h12.4M7 3.6v2.6M13 3.6v2.6" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" />
          </svg>
          <span class="board__page-label">日历</span>
        </button>
        <div class="board__divider" aria-hidden="true">
          <svg viewBox="0 0 1000 10" preserveAspectRatio="none">
            <path
              d="M0 5 C120 3.4 180 6.3 300 5 S 480 3.3 600 5.1 S 820 6.5 1000 4.7"
              stroke-width="1.4"
              stroke-linecap="round"
            />
          </svg>
        </div>
      </header>

      <div class="board__canvas" data-board-canvas>
        <!-- 今日日程区域：本轮只按视觉稿留空占位，不取日程数据。 -->
        <div class="board__schedule-placeholder" aria-hidden="true">
          <span class="board__schedule-label">今日日程</span>
        </div>

        <p v-if="ready && cards.length === 0" class="board__empty">
          把便签框里的便签拖到板面上
        </p>

        <div
          v-for="card in cards"
          :key="card.id"
          class="board__card-slot"
          :class="{ 'is-dragging-source': isDraggingCard(card) }"
          :style="cardStyle(card)"
          @pointerdown="onCardPointerDown(card, $event)"
        >
          <StickyNoteCard
            v-if="card.itemId !== null"
            :item="store.itemFor(card.itemId)"
            mode="board"
            @open-detail="onOpenDetail(card.itemId)"
          />
          <DocumentCard
            v-else
            :document="card.docId === null ? null : store.documentFor(card.docId)"
            mode="board"
            @click="onDocumentCardClick(card.docId, $event)"
          />
        </div>

        <NoteTray
          :entries="store.trayEntries"
          :visible="showTray"
          :tab="store.trayTab"
          :archived="store.archived"
          :archived-loading="store.archivedLoading"
          :archived-error="store.archivedError"
          :book-open="store.bookOpen"
          :book-readonly="store.bookReadonly"
          :book-detail="store.bookDetail"
          :book-children="store.bookChildren"
          :book-loading="store.bookLoading"
          :book-saving="store.bookSaving"
          :book-error="store.bookError"
          @start-drag="onTrayDragStart"
          @open-detail="onOpenTrayDetail"
          @close="store.closeTray()"
          @switch-tab="onSwitchTrayTab"
          @open-book="onOpenBook"
          @open-archived-item="onOpenArchivedItem"
          @open-archived-book="onOpenArchivedBook"
          @restore-book="onRestoreArchivedBook"
          @delete-book="onDeleteArchivedBook"
          @close-book="store.closeBook()"
          @add-child="onAddBookChild"
          @confirm-book="onConfirmBook"
        />

        <TaskDetailPanel
          v-if="store.detailOpen"
          :loading="store.detailLoading"
          :saving="store.detailSaving"
          :error="store.detailError"
          :item="store.detailItem"
          :detail="store.detail"
          :default-day="store.detailDefaultDay"
          :today="store.today"
          :actions="store.detailActions"
          :hint="store.detailHint"
          :series-id="store.detailSeriesId"
          :readonly="store.detailReadonly"
          @close="store.closeDetail()"
          @transition="onTransitionTask"
          @record="onRecordWork"
          @skip="onSkipRepeat"
          @restore="onRestoreArchivedItem"
          @delete="onDeleteArchivedItem"
        />
      </div>

      <ToolDock
        :tray-active="store.trayOpen"
        :tray-highlight="dragState?.overTray === true"
        @create="store.openCreate()"
        @toggle-tray="store.toggleTray()"
      />

      <p
        v-if="feedbackText !== ''"
        class="board__feedback"
        :class="`board__feedback--${feedbackTone}`"
        role="status"
        aria-live="polite"
      >
        {{ feedbackText }}
      </p>
      <p v-if="loading" class="board__loading" role="status">正在读取…</p>

      <CreateNoteDialog
        v-if="createOpen"
        :saving="dialogSaving"
        :board-day="store.currentDay"
        :error="dialogError"
        @cancel="store.closeCreate()"
        @submit="onSubmitCreate"
      />

      <div v-if="dragState" class="board__drag-layer" aria-hidden="true">
        <div class="board__ghost" :style="ghostStyle">
          <StickyNoteCard v-if="dragState.card?.docId === null || dragState.card === null" :item="ghostItem" mode="ghost" />
          <DocumentCard v-else :document="ghostDocument" mode="ghost" />
        </div>
      </div>

      <DocumentDialog
        v-if="documentOpen && documentDetail !== null"
        :document="documentDetail.doc"
        :revisions="documentDetail.revisions"
        :readonly="documentReadonly"
        :readonly-reason="documentReadonlyReason"
        :saving="documentSaving"
        :error="documentError"
        :stale="documentStale"
        :hint="documentHint"
        :reset-token="documentResetToken"
        @close="store.closeDocument()"
        @save="onDocumentSave"
        @overwrite="onDocumentOverwrite"
        @discard="onDocumentDiscard"
        @archive="onDocumentArchive"
      />

      <div v-if="documentOpen && documentLoading" class="board__doc-loading" data-doc-loading>
        正在读取文档…
      </div>
    </section>
  </main>
</template>

<style scoped>
.board-page {
  height: 100%;
  padding: var(--board-inset);
  background: var(--color-board-bg);
}

.board {
  position: relative;
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
  border: 1px solid var(--color-line);
  border-radius: 6px;
  background: var(--color-board-bg);
}

.board__header {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  gap: var(--space-group);
  padding: 12px 22px 0;
}

.board__brand {
  margin: 0;
  color: var(--color-muted);
  font-family: var(--font-hand);
  font-size: 15px;
  letter-spacing: 1px;
  transform: rotate(-1.4deg);
  white-space: nowrap;
}

.board__header-tail {
  min-width: 1px;
  text-align: right;
}

/* 日历入口：白板右上角（产品/视觉未指定入口，P2j 自定的最小页面切换落点）。 */
/* 文档全文窗加载态：只占一行提示，不改变板面布局。 */
.board__doc-loading {
  position: absolute;
  top: 50%;
  left: 50%;
  z-index: 46;
  padding: 8px 14px;
  border: 1px solid var(--color-glass-border);
  border-radius: var(--radius-panel);
  background: var(--color-glass-fill);
  box-shadow: var(--shadow-panel);
  color: var(--color-muted);
  font-size: var(--text-aux);
  transform: translate(-50%, -50%);
}

.board__page-link {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 30px;
  margin-left: auto;
  padding: 0 8px;
  border: 1px solid var(--color-line);
  border-radius: 6px;
  background: transparent;
  color: var(--color-muted);
  font-size: var(--text-aux);
  cursor: pointer;
}

.board__page-link:hover {
  background: var(--color-hover-fill);
  color: var(--color-ink);
}

.board__page-icon {
  width: 16px;
  height: 16px;
}

.board__page-label {
  line-height: 1;
}

.board__divider {
  grid-column: 1 / -1;
  height: 10px;
  margin-top: 4px;
  color: var(--color-ink);
  opacity: 0.45;
}

.board__divider svg {
  display: block;
  width: 100%;
  height: 100%;
}

.board__divider path {
  fill: none;
  stroke: currentColor;
}

.board__canvas {
  position: relative;
  flex: 1;
  min-height: 0;
}

.board__schedule-placeholder {
  position: absolute;
  top: 22px;
  left: 20px;
  width: 196px;
  height: min(300px, calc(100% - 44px));
  border: 1px solid var(--color-line);
  border-radius: 2px;
  pointer-events: none;
}

.board__schedule-label {
  position: absolute;
  top: -10px;
  left: 8px;
  padding: 0 5px;
  background: var(--color-board-bg);
  color: var(--color-muted);
  font-size: var(--text-aux);
  line-height: 1.5;
}

.board__empty {
  position: absolute;
  top: 50%;
  left: 50%;
  margin: 0;
  color: var(--color-muted);
  font-size: var(--text-body);
  pointer-events: none;
  transform: translate(-50%, -50%);
}

.board__card-slot {
  position: absolute;
  cursor: grab;
  touch-action: none;
  user-select: none;
}

.board__card-slot:active {
  cursor: grabbing;
}

.board__card-slot.is-dragging-source {
  opacity: 0.25;
}

.board__feedback {
  position: absolute;
  bottom: 20px;
  left: 50%;
  z-index: 45;
  max-width: min(720px, calc(100% - 48px));
  margin: 0;
  padding: 5px 12px;
  border: 1px solid var(--color-glass-border);
  border-radius: 8px;
  background: var(--color-glass-fill);
  box-shadow: var(--shadow-panel);
  color: var(--color-ink);
  font-size: var(--text-aux);
  line-height: 1.7;
  pointer-events: none;
  text-align: center;
  transform: translateX(-50%);
}

.board__feedback--error {
  border-color: rgba(150, 63, 56, 0.4);
  background: rgba(255, 247, 246, 0.94);
  color: var(--color-error);
}

.board__loading {
  position: absolute;
  top: 14px;
  right: 22px;
  z-index: 45;
  margin: 0;
  color: var(--color-muted);
  font-size: var(--text-aux);
  pointer-events: none;
}

.board__drag-layer {
  position: fixed;
  inset: 0;
  z-index: 60;
  pointer-events: none;
}

.board__ghost {
  position: absolute;
  top: 0;
  left: 0;
  will-change: transform;
}
</style>
