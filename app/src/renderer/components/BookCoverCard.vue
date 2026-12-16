<script setup lang="ts">
/**
 * 便签框平铺区的「本」封面卡片：本名 + 完成数/总数 + 截止/优先级短标记。
 * 点按打开本内视图；从封面拖动不产生任何写操作，只发出一次 dragAttempt 供框内轻提示。
 */
import { computed, onUnmounted, ref } from 'vue'

import type { BookSummaryDto } from '../../shared/api'
import { bookBadges, formatBookProgress } from '../lib/book'

interface Props {
  book: BookSummaryDto
}

const props = defineProps<Props>()

const emit = defineEmits<{
  open: []
  dragAttempt: []
}>()

const badges = computed(() => bookBadges(props.book))
const progress = computed(() => formatBookProgress(props.book))

const pressedAt = ref<{ x: number; y: number } | null>(null)
let hintEmitted = false
let cleanup: (() => void) | null = null

function detach(): void {
  cleanup?.()
  cleanup = null
}

function onPointerDown(event: PointerEvent): void {
  if (event.button !== 0) return
  pressedAt.value = { x: event.clientX, y: event.clientY }
  hintEmitted = false
  detach()
  const onMove = (moveEvent: PointerEvent): void => {
    const start = pressedAt.value
    if (start === null || hintEmitted) return
    if (Math.hypot(moveEvent.clientX - start.x, moveEvent.clientY - start.y) > 4) {
      hintEmitted = true
      emit('dragAttempt')
    }
  }
  const onUp = (): void => {
    detach()
    // 松手后复位，click 会在 up 之后触发；用 hintEmitted 区分“拖动尝试”与“点击打开”。
  }
  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onUp)
  cleanup = () => {
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
  }
}

function onClick(): void {
  pressedAt.value = null
  // 拖动过（即使没产生位移阈值）不打开，避免“拖动封面打开本内视图”。
  if (hintEmitted) {
    hintEmitted = false
    return
  }
  emit('open')
}

onUnmounted(detach)
</script>

<template>
  <button
    class="book-cover"
    data-book-cover
    type="button"
    :aria-label="`打开便签本 ${book.title}`"
    @pointerdown="onPointerDown"
    @click="onClick"
  >
    <span class="book-cover__spine" aria-hidden="true"></span>
    <span class="book-cover__main">
      <span class="book-cover__title" data-book-title>{{ book.title }}</span>
      <span class="book-cover__meta">
        <span class="book-cover__progress" data-book-progress>{{ progress }}</span>
        <span v-for="badge in badges" :key="badge" class="book-cover__badge">{{ badge }}</span>
      </span>
    </span>
  </button>
</template>

<style scoped>
.book-cover {
  display: flex;
  width: 100%;
  padding: 0;
  border: 1px solid rgba(48, 66, 71, 0.2);
  border-radius: 3px 5px 3px 4px;
  background: var(--color-paper-white);
  color: var(--color-ink);
  text-align: left;
  cursor: pointer;
  overflow: hidden;
  box-shadow: 0 3px var(--color-subtask-purple), 0 4px #30424733, var(--shadow-note);
}

.book-cover:hover {
  border-color: var(--color-accent);
}

.book-cover__spine {
  flex: none;
  width: 6px;
  background: linear-gradient(180deg, var(--color-accent), rgba(53, 101, 89, 0.55));
}

.book-cover__main {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
  padding: 8px 10px;
}

.book-cover__title {
  overflow: hidden;
  font-size: 14px;
  font-weight: var(--font-weight-semibold);
  line-height: 19px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.book-cover__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  min-width: 0;
}

.book-cover__progress {
  flex: none;
  padding: 0 6px;
  border-radius: 8px;
  background: var(--color-accent-soft);
  color: var(--color-accent);
  font-size: var(--text-aux);
  line-height: 17px;
  font-variant-numeric: tabular-nums;
}

.book-cover__badge {
  overflow: hidden;
  color: var(--color-muted);
  font-size: var(--text-aux);
  line-height: 17px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
