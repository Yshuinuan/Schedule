<script setup lang="ts">
/**
 * 本内视图（6b）：子任务按 `BookDetailDto.children` 顺序相邻叠放。
 * - 最上层（front）完整显示：标题 + 正文摘要 + 属性行，可从这里拖动“取出”子任务；
 * - 后层只露顶部标题条，点标题条翻到最前（只浏览，不写库）；
 * - 原地翻页用本地 `frontId` 维护，children 顺序仍来自服务端，不写回。
 * 底部自定入口「＋ 添加子任务」（Q16）；整本确认归档走 store/confirmDone。
 */
import { computed, ref, watch } from 'vue'

import type { BookSummaryDto, ItemDto } from '../../shared/api'
import { formatArchiveDeleteConfirm } from '../lib/archive'
import { formatBookTotals } from '../lib/book'
import { statusLabel } from '../lib/taskStatus'
import { formatWorkDayLabel } from '../lib/workLog'
import StickyNoteCard from './StickyNoteCard.vue'

interface Props {
  book: BookSummaryDto
  children: ItemDto[]
  loading: boolean
  saving: boolean
  error: string | null
  /** 归档本只读：不显示添加子任务/整本确认，拖不出子任务。 */
  readonly?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  readonly: false,
})

const emit = defineEmits<{
  close: []
  startDrag: [child: ItemDto, event: PointerEvent]
  openDetail: [child: ItemDto, event?: MouseEvent, mode?: string]
  bookMenu: [book: BookSummaryDto, event: MouseEvent]
  addChild: [title: string]
  confirm: [confirmedRemaining: number]
  restore: []
  delete: []
}>()

/** 每层标题条露出高度（自定数值，视觉稿未给）。 */
/** 层间左侧错位（自定数值）。 */

const frontId = ref<string>(props.children[0]?.id ?? '')
const newChildTitle = ref('')
const confirmOpen = ref(false)
const bookDeleteConfirmOpen = ref(false)
const bookDeleteConfirmText = computed(() => formatArchiveDeleteConfirm(props.book.childCount))

watch(
  () => [props.book.id, props.book.childCount, props.book.version] as const,
  () => {
    bookDeleteConfirmOpen.value = false
  },
)

function confirmBookDelete(): void {
  if (props.saving) return
  bookDeleteConfirmOpen.value = false
  emit('delete')
}

watch(
  () => props.children.map((child) => child.id).join(','),
  () => {
    if (!props.children.some((child) => child.id === frontId.value)) {
      frontId.value = props.children[0]?.id ?? ''
    }
  },
)

watch(
  () => props.children.length,
  (next, previous) => {
    if (next > previous) newChildTitle.value = ''
  },
)

const ordered = computed<ItemDto[]>(() => {
  const front = props.children.find((child) => child.id === frontId.value) ?? props.children[0]
  if (!front) return []
  return [front, ...props.children.filter((child) => child.id !== front.id)]
})
const front = computed<ItemDto | null>(() => ordered.value[0] ?? null)
const strips = computed<ItemDto[]>(() => ordered.value.slice(1))
const totals = computed(() => formatBookTotals(props.book))
const progress = computed(() => `${props.book.doneCount}/${props.book.childCount}`)
/** 叠层里看不到、但仍在白板上的子任务数（总数以服务端 childCount 为准，不在渲染器重算总数）。 */
const onBoardCount = computed(() => Math.max(0, props.book.childCount - props.children.length))
const canAddChild = computed(() => newChildTitle.value.trim() !== '' && !props.saving)

function onFrontPointerDown(event: PointerEvent): void {
  if (props.readonly) return
  if (front.value === null) return
  emit('startDrag', front.value, event)
}

function onStripClick(child: ItemDto): void {
  frontId.value = child.id
}

function submitChild(): void {
  const title = newChildTitle.value.trim()
  if (title === '' || props.saving) return
  emit('addChild', title)
}

function onConfirmClick(): void {
  confirmOpen.value = true
}

function onConfirmYes(): void {
  confirmOpen.value = false
  // 回传用户看到的那一刻的 remainingCount；服务端会重算对账（不一致 → STALE_VERSION）。
  emit('confirm', props.book.remainingCount)
}

function closeConfirm(): void {
  confirmOpen.value = false
}
</script>

<template>
  <div class="book-view" data-book-view>
    <header class="book-view__header">
      <button class="book-view__back" data-book-back type="button" aria-label="返回便签框" @click="emit('close')">
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <path
            d="M11.5 5 6.5 10l5 5"
            fill="none"
            stroke="currentColor"
            stroke-width="1.6"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
      </button>
      <div class="book-view__heading" :title="readonly ? undefined : '右键修改便签本'"
        @contextmenu.prevent.stop="!readonly && emit('bookMenu', book, $event)">
        <h3 class="book-view__title" data-book-view-title>{{ book.title }}</h3>
        <p class="book-view__sub">
          <span class="book-view__progress" data-book-view-progress>完成 {{ progress }}</span>
          <span data-book-view-remaining>仍需执行 {{ book.remainingCount }} 项</span>
        </p>
      </div>
    </header>

    <p v-if="book.bodyMd" class="book-view__description" @contextmenu.prevent.stop="!readonly && emit('bookMenu', book, $event)">{{ book.bodyMd }}</p>
    <p v-if="readonly" class="book-view__readonly" data-book-readonly>已归档 · 只读</p>

    <div class="book-view__archive" :data-book-archive-actions="readonly || undefined">
      <p v-if="readonly" class="book-view__archive-hint">恢复后本会回到便签框；删除会连同全部子任务永久移除。</p>
      <div class="book-view__archive-buttons">
        <button
          class="book-view__archive-button"
          v-if="readonly"
          data-book-restore
          type="button"
          :disabled="saving"
          @click="emit('restore')"
        >
          恢复到活动集
        </button>
        <button
          class="book-view__archive-button book-view__archive-button--danger"
          data-book-delete
          type="button"
          :disabled="saving"
          @click="bookDeleteConfirmOpen = true"
        >
          删除整本
        </button>
      </div>
      <div v-if="bookDeleteConfirmOpen" class="book-view__confirm-box" data-book-delete-confirm>
        <p class="book-view__confirm-text" data-book-delete-confirm-text>
          {{ bookDeleteConfirmText }}
        </p>
        <div class="book-view__confirm-actions">
          <button
            class="book-view__confirm-cancel"
            data-book-delete-cancel
            type="button"
            @click="bookDeleteConfirmOpen = false"
          >
            取消
          </button>
          <button
            class="book-view__confirm-yes"
            data-book-delete-confirm-yes
            type="button"
            :disabled="saving"
            @click="confirmBookDelete"
          >
            删除
          </button>
        </div>
      </div>
    </div>

    <p class="book-view__totals" data-book-view-totals>
      <span>{{ totals.estimate }}</span>
      <span>{{ totals.actual }}</span>
    </p>

    <p v-if="book.dueDay !== null" class="book-view__due" data-book-view-due>
      截止 {{ formatWorkDayLabel(book.dueDay) }}
    </p>

    <p v-if="onBoardCount > 0" class="book-view__on-board" data-book-on-board-hint>
      另有 {{ onBoardCount }} 项在白板上
    </p>

    <p v-if="loading" class="book-view__state" data-book-view-loading>正在读取本内子任务…</p>
    <p v-if="error !== null" class="book-view__error" data-book-view-error>{{ error }}</p>

    <div v-if="front !== null" class="book-stack" data-book-stack>
      <div class="book-stack__strips">
        <button
          v-for="child in strips"
          :key="child.id"
          class="book-stack__strip"
          :class="{ 'is-done': child.status === 'done' }"
          :data-book-strip="child.id"
          type="button"
          @pointerdown.stop
          @click="onStripClick(child)"
          @contextmenu.prevent.stop="!readonly && emit('openDetail', child, $event)"
        >
          <span class="book-stack__strip-title">{{ child.title }}</span>
          <span class="book-stack__strip-status">{{ statusLabel(child.status) }}</span>
        </button>
      </div>
      <div
        class="book-stack__front"
        data-book-front
        @pointerdown="onFrontPointerDown"
      >
        <div class="book-stack__paper">
          <StickyNoteCard
            :item="front"
            mode="board"
            :parent-title="book.title"
            @open-detail="(child, event) => emit('openDetail', child, event)"
            @action="(mode, _, child) => emit('openDetail', child, undefined, mode)"
          />
        </div>
      </div>
    </div>
    <p v-else-if="!loading" class="book-view__state" data-book-view-empty>
      还没有子任务，先在下面添加一个。
    </p>

    <footer v-if="!readonly" class="book-view__footer">
      <div class="book-view__add">
        <input
          v-model="newChildTitle"
          class="book-view__add-input"
          data-book-add-input
          type="text"
          maxlength="200"
          placeholder="子任务名，回车添加"
          @keydown.enter.prevent="submitChild"
        />
        <button
          class="book-view__add-button"
          data-book-add-button
          type="button"
          :disabled="!canAddChild"
          @click="submitChild"
        >
          添加
        </button>
      </div>

      <button
        v-if="!confirmOpen"
        class="book-view__confirm"
        data-book-confirm
        type="button"
        :disabled="saving"
        @click="onConfirmClick"
      >
        确认整本完成
      </button>
      <div v-else class="book-view__confirm-box" data-book-confirm-box>
        <p class="book-view__confirm-text" data-book-confirm-text>
          <template v-if="book.remainingCount > 0">
            还有 {{ book.remainingCount }} 项未完成，仍要归档这一本吗？
          </template>
          <template v-else>当前 0 项仍需执行，仍要归档这一本吗？</template>
        </p>
        <div class="book-view__confirm-actions">
          <button class="book-view__confirm-cancel" data-book-confirm-cancel type="button" @click="closeConfirm">
            取消
          </button>
          <button
            class="book-view__confirm-yes"
            data-book-confirm-yes
            type="button"
            :disabled="saving"
            @click="onConfirmYes"
          >
            仍要归档
          </button>
        </div>
      </div>
    </footer>
  </div>
</template>

<style scoped>
.book-view {
  display: flex;
  flex-direction: column;
  min-height: 100%;
  font-size: var(--text-body);
}

.book-view__header {
  display: flex;
  align-items: flex-start;
  gap: 4px;
  margin-bottom: 6px;
}

.book-view__back {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 32px;
  height: 32px;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--color-muted);
  cursor: pointer;
}

.book-view__back:hover {
  background: var(--color-hover-fill);
  color: var(--color-ink);
}

.book-view__back svg {
  width: 18px;
  height: 18px;
}

.book-view__heading {
  min-width: 0;
}

.book-view__description { white-space:pre-wrap; overflow-wrap:anywhere; max-height:7em; overflow:auto; flex-shrink:0; margin:4px 0; font-size:13px; }
.book-view__title {
  margin: 0;
  overflow: hidden;
  font-size: var(--text-panel-title);
  font-weight: var(--font-weight-semibold);
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.book-view__sub {
  display: flex;
  flex-wrap: wrap;
  gap: 2px 8px;
  margin: 2px 0 0;
  color: var(--color-muted);
  font-size: var(--text-aux);
}

.book-view__progress {
  color: var(--color-accent);
  font-weight: var(--font-weight-semibold);
}

.book-view__readonly {
  margin: 0 0 6px;
  padding: 3px 8px;
  border: 1px dashed var(--color-line);
  border-radius: 6px;
  background: rgba(250, 249, 244, 0.8);
  color: var(--color-muted);
  font-size: var(--text-aux);
  line-height: 1.5;
}

/* 归档本操作区：恢复 / 永久删除（含子任务数量确认）。 */
.book-view__archive {
  margin-bottom: 8px;
}

.book-view__archive-hint {
  margin: 0 0 6px;
  color: var(--color-muted);
  font-size: var(--text-aux);
  line-height: 1.6;
}

.book-view__archive-buttons {
  display: flex;
  gap: 6px;
}

.book-view__archive-button {
  flex: 1;
  min-height: 34px;
  padding: 0 8px;
  border: 1px solid var(--color-line);
  border-radius: 6px;
  background: transparent;
  color: var(--color-ink);
  font-size: var(--text-body);
  cursor: pointer;
}

.book-view__archive-button:hover:not(:disabled) {
  background: var(--color-hover-fill);
}

.book-view__archive-button--danger {
  border-color: rgba(150, 63, 56, 0.5);
  color: var(--color-error);
}

.book-view__archive-button:disabled {
  cursor: not-allowed;
  opacity: 0.42;
}

.book-view__totals {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  margin: 0 0 4px;
  padding: 6px 8px;
  border: 1px solid var(--color-line-soft);
  border-radius: 6px;
  background: rgba(250, 249, 244, 0.7);
  color: var(--color-ink);
  font-size: var(--text-aux);
}

.book-view__due {
  margin: 0 0 6px;
  color: var(--color-muted);
  font-size: var(--text-aux);
}

.book-view__on-board {
  margin: 0 0 6px;
  color: var(--color-muted);
  font-size: var(--text-aux);
  line-height: 1.5;
}

.book-view__state {
  margin: 0 0 6px;
  color: var(--color-muted);
  font-size: var(--text-aux);
}

.book-view__error {
  margin: 0 0 6px;
  padding: 5px 8px;
  border: 1px solid rgba(150, 63, 56, 0.4);
  border-radius: 6px;
  background: rgba(255, 247, 246, 0.94);
  color: var(--color-error);
  font-size: var(--text-aux);
  line-height: 1.6;
}

/* 叠放：后层标题条在上前方，最上层纸面完整显示在下方。 */
.book-stack {
  position: relative;
  margin-bottom: var(--space-control);
}

.book-stack__strips {
  display: grid;
  padding: 0 6px;
}

.book-stack__strip {
  position: relative;
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  min-width: 0;
  height: var(--hit-area-min);
  padding: 0 8px;
  border: 1px solid rgba(48, 66, 71, 0.2);
  border-radius: 3px 4px 0 0;
  background: var(--color-subtask-purple);
  color: var(--color-ink);
  text-align: left;
  cursor: pointer;
  box-shadow: 0 -1px 2px rgba(48, 66, 71, 0.08);
}

.book-stack__strip:hover {
  border-color: var(--color-accent);
}

.book-stack__strip.is-done .book-stack__strip-title {
  text-decoration: line-through;
}

.book-stack__strip-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-size: 12px;
  line-height: 18px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.book-stack__strip-status {
  flex: none;
  color: var(--color-muted);
  font-size: var(--text-aux);
}

.book-stack__front {
  position: relative;
  height: 168px;
}

.book-stack__paper {
  position: absolute;
  inset: 0;
  height: 168px;
}

.book-view__footer {
  margin-top: auto;
  padding-top: var(--space-control);
  border-top: 1px solid var(--color-line-soft);
}

.book-view__add {
  display: flex;
  gap: 4px;
  margin-bottom: 6px;
}

.book-view__add-input {
  flex: 1;
  min-width: 0;
  min-height: 32px;
  padding: 5px 8px;
  border: 1px solid var(--color-line);
  border-radius: 6px;
  background: var(--color-paper-white);
  color: var(--color-ink);
  font-family: var(--font-sans);
  font-size: var(--text-body);
}

.book-view__add-input:focus {
  border-color: var(--color-accent);
  outline: 1px solid var(--color-accent);
}

.book-view__add-button {
  flex: none;
  min-height: 32px;
  padding: 0 10px;
  border: 1px solid var(--color-line);
  border-radius: 6px;
  background: transparent;
  color: var(--color-ink);
  font-size: var(--text-aux);
  cursor: pointer;
}

.book-view__add-button:hover:not(:disabled) {
  background: var(--color-hover-fill);
}

.book-view__add-button:disabled {
  cursor: not-allowed;
  opacity: 0.42;
}

.book-view__confirm {
  width: 100%;
  min-height: var(--hit-area-min);
  padding: 0 12px;
  border: 1px solid var(--color-accent);
  border-radius: 6px;
  background: var(--color-accent);
  color: #fffdf6;
  font-size: var(--text-body);
  cursor: pointer;
}

.book-view__confirm:hover:not(:disabled) {
  background: #2d564c;
}

.book-view__confirm:disabled {
  cursor: not-allowed;
  opacity: 0.42;
}

.book-view__confirm-box {
  padding: 8px;
  border: 1px solid var(--color-line);
  border-radius: 8px;
  background: rgba(250, 249, 244, 0.85);
}

.book-view__confirm-text {
  margin: 0 0 6px;
  color: var(--color-ink);
  font-size: var(--text-aux);
  line-height: 1.6;
}

.book-view__confirm-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
}

.book-view__confirm-cancel,
.book-view__confirm-yes {
  min-height: 32px;
  padding: 0 10px;
  border: 1px solid var(--color-line);
  border-radius: 6px;
  background: transparent;
  color: var(--color-ink);
  font-size: var(--text-aux);
  cursor: pointer;
}

.book-view__confirm-yes {
  border-color: var(--color-accent);
  background: var(--color-accent);
  color: #fffdf6;
}

.book-view__confirm-yes:disabled {
  cursor: not-allowed;
  opacity: 0.42;
}
</style>
