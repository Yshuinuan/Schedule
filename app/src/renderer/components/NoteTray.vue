<script setup lang="ts">
/**
 * 便签框：从左侧展开的半透明收纳面板。
 *
 * 平铺区把「单张便签」与「本」按 trayOrder 合并显示；点本封面展开本内视图（仍在框内，
 * 覆盖平铺区），支持叠放翻页、拖出最上层子任务、加子任务与整本确认归档。
 * 顶部可切换「便签 / 归档」：归档页只读展示已归档事项与已归档便签本；
 * 平铺区保持挂载（v-show），切回页签时滚动位置不丢。
 */
import { onUnmounted, ref, watch } from 'vue'
import { renderMarkdown } from '../lib/markdown'

import type { ArchivedItemsDto, BookDetailDto, BookSummaryDto, ItemDto } from '../../shared/api'
import {
  ARCHIVED_EMPTY_MESSAGE,
  ARCHIVED_LOADING_MESSAGE,
  archivedItemMeta,
  archivedItemTitle,
  archivedTotal,
  formatReturnedFromDay,
  isArchivedEmpty,
} from '../lib/archive'
import BookCoverCard from './BookCoverCard.vue'
import BookStackView from './BookStackView.vue'
import StickyNoteCard from './StickyNoteCard.vue'

interface Props {
  entries: Array<
    { kind: 'item'; trayOrder: number; item: ItemDto } | { kind: 'book'; trayOrder: number; book: BookSummaryDto }
  >
  visible: boolean
  saving?: boolean
  day?: string
  /** 当前页签：平铺便签 / 归档（只读）。 */
  tab: 'notes' | 'archived'
  archived: ArchivedItemsDto | null
  archivedLoading: boolean
  archivedError: string | null
  bookOpen: boolean
  bookReadonly: boolean
  bookDetail: BookDetailDto | null
  /** 本内实际可见子任务（当前板上已取出的不在叠层里重复出现）。 */
  bookChildren: ItemDto[]
  bookLoading: boolean
  bookSaving: boolean
  bookError: string | null
}

const props = defineProps<Props>()

const emit = defineEmits<{
  startDrag: [item: ItemDto, event: PointerEvent]
  openDetail: [item: ItemDto, event?: MouseEvent, mode?: string]
  deleteItem: [item: ItemDto]
  close: []
  openLinked: [itemId: string]
  switchTab: [tab: 'notes' | 'archived']
  openBook: [bookId: string]
  bookMenu: [book: BookSummaryDto, event: MouseEvent]
  openArchivedItem: [itemId: string]
  openArchivedBook: [bookId: string]
  closeBook: []
  addChild: [title: string]
  confirmBook: [confirmedRemaining: number]
  restoreBook: []
  deleteBook: []
}>()

const expanded = ref<string | null>(null)
const deleting = ref<ItemDto | null>(null)
watch(() => [props.visible, props.tab, props.day, props.bookOpen] as const, () => {
  expanded.value = null
  deleting.value = null
})

function confirmDelete(): void {
  if (!deleting.value || props.saving) return
  emit('deleteItem', deleting.value)
  deleting.value = null
}

const bookHint = ref<string | null>(null)
let hintTimer: ReturnType<typeof setTimeout> | null = null

function showBookHint(): void {
  bookHint.value = '本只能从里面取出子任务'
  if (hintTimer !== null) clearTimeout(hintTimer)
  hintTimer = setTimeout(() => {
    bookHint.value = null
    hintTimer = null
  }, 2500)
}

function countLabel(): string {
  if (props.bookOpen) return String(props.bookChildren.length)
  if (props.tab === 'archived') return String(archivedTotal(props.archived))
  return String(props.entries.length)
}

/** 来源日标记：只有独立任务且 returnedFromDay 非空才显示（纯展示，不改数据）。 */
function returnedLabel(item: ItemDto): string | null {
  if (item.kind !== 'task') return null
  return formatReturnedFromDay(item.returnedFromDay)
}

function onItemPointerDown(item: ItemDto, event: PointerEvent): void {
  emit('startDrag', item, event)
}

function onBookOpen(book: BookSummaryDto): void {
  emit('openBook', book.id)
}

function onAddChild(title: string): void {
  emit('addChild', title)
}

function onConfirm(remaining: number): void {
  emit('confirmBook', remaining)
}

onUnmounted(() => {
  if (hintTimer !== null) clearTimeout(hintTimer)
})
</script>

<template>
  <aside class="note-tray" :class="{ 'is-visible': visible }" aria-label="便签框" :aria-hidden="!visible">
    <header class="note-tray__header">
      <h2 class="note-tray__title">便签框</h2>
      <span class="note-tray__count" aria-label="条目数量">{{ countLabel() }}</span>
      <button class="note-tray__close" type="button" aria-label="收起便签框" @click="emit('close')">
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <path
            d="M6 6l8 8M14 6l-8 8"
            fill="none"
            stroke="currentColor"
            stroke-width="1.6"
            stroke-linecap="round"
          />
        </svg>
      </button>
    </header>
    <p class="note-tray__hint">
      {{ tab === 'archived' ? '归档内容可查看；点开条目可「恢复到活动集」或「删除」' : '拖到白板放置 · 拖回图标收纳' }}
    </p>

    <div class="note-tray__tabs" role="tablist" aria-label="便签框视图">
      <button
        class="note-tray__tab"
        :class="{ 'is-active': tab === 'notes' }"
        data-tray-tab="notes"
        type="button"
        role="tab"
        :aria-selected="tab === 'notes'"
        @click="emit('switchTab', 'notes')"
      >
        便签
      </button>
      <button
        class="note-tray__tab"
        :class="{ 'is-active': tab === 'archived' }"
        data-tray-tab="archived"
        type="button"
        role="tab"
        :aria-selected="tab === 'archived'"
        @click="emit('switchTab', 'archived')"
      >
        归档
      </button>
    </div>

    <div
      v-show="!bookOpen && tab === 'notes'"
      class="note-tray__body"
      data-tray-notes
    >
      <p v-if="entries.length === 0" class="note-tray__empty">
        框里还没有便签。<br />点左下角「新建」写一张。
      </p>
      <ul v-else class="note-tray__list">
        <li
          v-for="entry in entries"
          :key="entry.kind === 'item' ? `item-${entry.item.id}` : `book-${entry.book.id}`"
          class="note-tray__item"
        >
          <template v-if="entry.kind === 'item'">
            <p
              v-if="returnedLabel(entry.item) !== null"
              class="note-tray__returned"
              data-tray-returned
            >
              {{ returnedLabel(entry.item) }}
            </p>
            <StickyNoteCard
              :item="entry.item"
              mode="tray"
              @pointerdown="onItemPointerDown(entry.item, $event)"
              @open-detail="(item, event) => emit('openDetail', item, event)"
            />
            <div class="tray-actions" @pointerdown.stop>
              <button type="button" data-tray-view :aria-expanded="expanded === entry.item.id"
                @click="expanded = expanded === entry.item.id ? null : entry.item.id">
                {{ expanded === entry.item.id ? '收起' : '查看' }}
              </button>
              <button v-if="entry.item.kind === 'task'" type="button" @click="emit('openDetail', entry.item, $event)">任务操作</button>
              <button type="button" class="tray-danger" data-tray-delete :disabled="saving"
                @click="deleting = entry.item">删除</button>
            </div>
            <div v-if="expanded === entry.item.id" class="tray-content" data-tray-content>
              <strong v-if="entry.item.kind === 'task'">{{ entry.item.title }}</strong>
              <button v-if="entry.item.linkedEventId" type="button" data-open-linked @click="emit('openLinked',entry.item.id)">↗ 返回关联日程</button>
              <p v-if="entry.item.dueDay">截止 {{ entry.item.dueDay }} {{ entry.item.dueTime }}</p>
              <div v-if="entry.item.bodyMd.trim()" v-html="renderMarkdown(entry.item.bodyMd)"></div>
              <p v-else>暂无正文</p>
            </div>
            <div v-if="deleting?.id === entry.item.id" class="tray-content tray-confirm" role="alert">
              将永久删除这张便签及各日期的白板卡片、排期和投入记录，无法恢复。
              <div class="tray-actions">
                <button type="button" data-tray-cancel @click="deleting = null">取消</button>
                <button type="button" class="tray-danger" data-tray-confirm :disabled="saving"
                  @click="confirmDelete">确认删除</button>
              </div>
            </div>
          </template>
          <BookCoverCard
            v-else
            :book="entry.book"
            @contextmenu.prevent.stop="emit('bookMenu', entry.book, $event)"
            @open="onBookOpen(entry.book)"
            @drag-attempt="showBookHint"
          />
        </li>
      </ul>
      <p v-if="bookHint !== null" class="note-tray__book-hint" data-book-drag-hint>
        {{ bookHint }}
      </p>
    </div>

    <div
      v-show="!bookOpen && tab === 'archived'"
      class="note-tray__body note-tray__body--archived"
      data-tray-archived
    >
      <p v-if="archivedLoading" class="note-tray__empty" data-archived-loading>
        {{ ARCHIVED_LOADING_MESSAGE }}
      </p>
      <p v-else-if="archivedError !== null" class="note-tray__empty" data-archived-error>
        {{ archivedError }}
      </p>
      <p v-else-if="isArchivedEmpty(archived)" class="note-tray__empty" data-archived-empty>
        {{ ARCHIVED_EMPTY_MESSAGE }}
      </p>
      <template v-else>
        <section
          v-if="archived !== null && archived.items.length > 0"
          class="note-tray__archived-group"
          data-archived-items
        >
          <h3 class="note-tray__archived-heading">已归档事项</h3>
          <button
            v-for="item in archived.items"
            :key="item.id"
            class="note-tray__archived-item"
            data-archived-item
            :data-item-id="item.id"
            type="button"
            @click="emit('openArchivedItem', item.id)"
          >
            <span class="note-tray__archived-kind">
              {{ item.kind === 'task' ? '任务' : '便签' }}
            </span>
            <span class="note-tray__archived-title">{{ archivedItemTitle(item) }}</span>
            <span class="note-tray__archived-meta">{{ archivedItemMeta(item) }}</span>
          </button>
        </section>

        <section
          v-if="archived !== null && archived.books.length > 0"
          class="note-tray__archived-group"
          data-archived-books
        >
          <h3 class="note-tray__archived-heading">已归档便签本</h3>
          <BookCoverCard
            v-for="book in archived.books"
            :key="book.id"
            :book="book"
            @open="emit('openArchivedBook', book.id)"
          />
        </section>
      </template>
    </div>

    <div v-if="bookOpen" class="note-tray__body note-tray__body--book">
      <BookStackView
        v-if="bookDetail !== null"
        :book="bookDetail.book"
        :children="bookChildren"
        :loading="bookLoading"
        :saving="bookSaving"
        :error="bookError"
        :readonly="bookReadonly"
        @close="emit('closeBook')"
        @start-drag="(child, event) => emit('startDrag', child, event)"
        @open-detail="(child, event, mode) => emit('openDetail', child, event, mode)"
        @book-menu="(book, event) => emit('bookMenu', book, event)"
        @add-child="onAddChild"
        @confirm="onConfirm"
        @restore="emit('restoreBook')"
        @delete="emit('deleteBook')"
      />
      <p v-else class="note-tray__empty">
        <template v-if="bookLoading">正在读取本内子任务…</template>
        <template v-else-if="bookError !== null">{{ bookError }}</template>
        <template v-else>本内子任务缺失。</template>
      </p>
    </div>
  </aside>
</template>

<style scoped>
.note-tray {
  position: absolute;
  top: 0;
  bottom: var(--board-clearance);
  left: 0;
  z-index: 30;
  display: flex;
  flex-direction: column;
  width: var(--tray-width);
  max-width: 80%;
  border: 1px solid var(--color-glass-border);
  border-radius: var(--radius-panel);
  background: var(--color-glass-fill);
  box-shadow: 2px 0 12px rgba(48, 66, 71, 0.1);
  backdrop-filter: blur(10px);
  opacity: 0;
  pointer-events: none;
  transform: translateX(-102%);
  transition:
    transform var(--duration-panel) ease-out,
    opacity var(--duration-panel) ease-out;
}

.note-tray.is-visible {
  opacity: 1;
  pointer-events: auto;
  transform: translateX(0);
}

.note-tray__header {
  display: flex;
  align-items: center;
  gap: var(--space-control);
  padding: 10px 12px 8px var(--space-panel);
  border-bottom: 1px solid var(--color-line-soft);
}

.note-tray__title {
  margin: 0;
  color: var(--color-ink);
  font-family: var(--font-display);
  font-size: var(--text-panel-title);
  font-weight: var(--font-weight-semibold);
  letter-spacing: 0.5px;
}

.note-tray__count {
  min-width: 20px;
  padding: 0 5px;
  border-radius: 10px;
  background: var(--color-accent-soft);
  color: var(--color-accent);
  font-size: var(--text-aux);
  line-height: 18px;
  text-align: center;
}

.note-tray__close {
  display: flex;
  align-items: center;
  justify-content: center;
  width: var(--hit-area-min);
  height: 32px;
  margin-left: auto;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--color-muted);
  cursor: pointer;
}

.note-tray__close:hover {
  background: var(--color-hover-fill);
  color: var(--color-ink);
}

.note-tray__close svg {
  width: 18px;
  height: 18px;
}

.note-tray__tabs {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 3px;
  margin: 6px var(--space-group) 0 var(--space-panel);
  padding: 3px;
  border: 1px solid var(--color-line);
  border-radius: 7px;
  background: rgba(250, 249, 244, 0.6);
}

.note-tray__tab {
  min-height: 28px;
  padding: 0 6px;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--color-muted);
  font-size: var(--text-aux);
  cursor: pointer;
}

.note-tray__tab:hover {
  background: var(--color-hover-fill);
}

.note-tray__tab.is-active {
  background: var(--color-paper-white);
  color: var(--color-ink);
  font-weight: var(--font-weight-semibold);
  box-shadow: 0 1px 2px rgba(48, 66, 71, 0.12);
}

.note-tray__body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 12px var(--space-group) 12px var(--space-panel);
}

.note-tray__body--book {
  display: flex;
  flex-direction: column;
}

.note-tray__body--archived {
  padding-top: 10px;
}

.note-tray__list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.note-tray__item > .note {
  cursor: grab;
  touch-action: none;
}

.tray-actions {
  display: flex;
  gap: 6px;
  margin-top: 4px;
}

.tray-actions button {
  cursor: pointer;
  color: var(--color-ink);
  background: transparent;
  border: 1px solid transparent;
  border-radius: 5px;
  font-size: 12px;
  padding: 4px 7px;
}

.tray-actions button:hover, .tray-actions button[aria-expanded="true"] {
  background: rgba(255,255,255,.7);
  border-color: var(--color-line);
}

.tray-actions .tray-danger {
  margin-left: auto;
  color: #a33e34;
}

.tray-content {
  margin-top: 4px;
  padding: 10px;
  border: 1px solid var(--color-line);
  border-radius: 6px;
  background: rgba(255,255,255,.72);
  font-size: 13px;
  line-height: 1.6;
  user-select: text;
  overflow-wrap: anywhere;
  overflow-x: auto;
}

.tray-content :deep(p) { margin: 3px 0; }
.tray-confirm { border-color: #d9a59a; }

.note-tray__item > .book-cover {
  cursor: pointer;
}

.note-tray__item:active {
  cursor: grabbing;
}

/* 来源日：弱化小字，只出现在框内单张便签上（拖上板后不渲染）。 */
.note-tray__returned {
  margin: 0 0 3px 2px;
  color: var(--color-muted);
  font-size: 10.5px;
  line-height: 15px;
}

.note-tray__empty {
  margin: 24px 0 0;
  color: var(--color-muted);
  font-size: var(--text-body);
  line-height: var(--line-height-body);
  text-align: center;
}

.note-tray__hint {
  margin: 0;
  padding: 6px var(--space-panel) 8px;
  border-bottom: 1px solid var(--color-line-soft);
  color: var(--color-muted);
  font-size: var(--text-aux);
  line-height: 1.6;
}

.note-tray__book-hint {
  margin: 10px 0 0;
  padding: 5px 8px;
  border: 1px solid var(--color-line);
  border-radius: 6px;
  background: rgba(255, 253, 246, 0.92);
  color: var(--color-muted);
  font-size: var(--text-aux);
  line-height: 1.6;
  text-align: center;
}

/* 归档页：事项列表 + 本封面，只读。 */
.note-tray__archived-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-bottom: 14px;
}

.note-tray__archived-heading {
  margin: 0 0 2px;
  color: var(--color-muted);
  font-size: 11px;
  font-weight: var(--font-weight-semibold);
  letter-spacing: 0.4px;
}

.note-tray__archived-item {
  display: flex;
  align-items: baseline;
  gap: 6px;
  width: 100%;
  min-height: 34px;
  padding: 6px 8px;
  border: 1px solid var(--color-line);
  border-radius: 6px;
  background: rgba(255, 253, 246, 0.86);
  color: var(--color-ink);
  text-align: left;
  cursor: pointer;
}

.note-tray__archived-item:hover {
  border-color: var(--color-accent);
  background: var(--color-paper-white);
}

.note-tray__archived-kind {
  flex: none;
  padding: 0 5px;
  border-radius: 4px;
  background: var(--color-accent-soft);
  color: var(--color-accent);
  font-size: 10.5px;
  line-height: 17px;
}

.note-tray__archived-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-size: var(--text-aux);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.note-tray__archived-meta {
  flex: none;
  color: var(--color-muted);
  font-size: 10.5px;
}
</style>
