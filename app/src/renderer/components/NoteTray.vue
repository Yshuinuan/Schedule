<script setup lang="ts">
/**
 * 便签框：从左侧展开的半透明收纳面板。
 *
 * 平铺区把「单张便签」与「本」按 trayOrder 合并显示；点本封面展开本内视图（仍在框内，
 * 覆盖平铺区），支持叠放翻页、拖出最上层子任务、加子任务与整本确认归档。
 * 整本不可拖出：封面只做点按打开，拖动只给一次轻提示。
 */
import { onUnmounted, ref } from 'vue'

import type { BookDetailDto, BookSummaryDto, ItemDto } from '../../shared/api'
import BookCoverCard from './BookCoverCard.vue'
import BookStackView from './BookStackView.vue'
import StickyNoteCard from './StickyNoteCard.vue'

interface Props {
  entries: Array<
    { kind: 'item'; trayOrder: number; item: ItemDto } | { kind: 'book'; trayOrder: number; book: BookSummaryDto }
  >
  visible: boolean
  bookOpen: boolean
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
  openDetail: [item: ItemDto]
  close: []
  openBook: [bookId: string]
  closeBook: []
  addChild: [title: string]
  confirmBook: [confirmedRemaining: number]
}>()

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
  if (props.bookOpen) {
    return String(props.bookChildren.length)
  }
  return String(props.entries.length)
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
    <p class="note-tray__hint">拖到白板放置 · 拖回图标收纳</p>

    <div v-if="!bookOpen" class="note-tray__body">
      <p v-if="entries.length === 0" class="note-tray__empty">
        框里还没有便签。<br />点左下角「新建」写一张。
      </p>
      <ul v-else class="note-tray__list">
        <li
          v-for="entry in entries"
          :key="entry.kind === 'item' ? `item-${entry.item.id}` : `book-${entry.book.id}`"
          class="note-tray__item"
        >
          <StickyNoteCard
            v-if="entry.kind === 'item'"
            :item="entry.item"
            mode="tray"
            @pointerdown="onItemPointerDown(entry.item, $event)"
          />
          <BookCoverCard
            v-else
            :book="entry.book"
            @open="onBookOpen(entry.book)"
            @drag-attempt="showBookHint"
          />
        </li>
      </ul>
      <p v-if="bookHint !== null" class="note-tray__book-hint" data-book-drag-hint>
        {{ bookHint }}
      </p>
    </div>

    <div v-else class="note-tray__body note-tray__body--book">
      <BookStackView
        v-if="bookDetail !== null"
        :book="bookDetail.book"
        :children="bookChildren"
        :loading="bookLoading"
        :saving="bookSaving"
        :error="bookError"
        @close="emit('closeBook')"
        @start-drag="(child, event) => emit('startDrag', child, event)"
        @open-detail="(child) => emit('openDetail', child)"
        @add-child="onAddChild"
        @confirm="onConfirm"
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
  bottom: 0;
  left: 0;
  z-index: 30;
  display: flex;
  flex-direction: column;
  width: var(--tray-width);
  max-width: 80%;
  border-right: 1px solid var(--color-glass-border);
  border-radius: 0 var(--radius-panel) var(--radius-panel) 0;
  background: var(--color-glass-fill);
  box-shadow: 2px 0 12px rgba(48, 66, 71, 0.1);
  backdrop-filter: blur(6px);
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
  font-family: var(--font-hand);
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

.note-tray__list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.note-tray__item {
  cursor: grab;
  touch-action: none;
}

.note-tray__item > .book-cover {
  cursor: pointer;
}

.note-tray__item:active {
  cursor: grabbing;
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
</style>
