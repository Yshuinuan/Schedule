<script setup lang="ts">
/**
 * 白板 Markdown 文档卡（视觉 09 节）：
 * - 白色纸张，无属性行/完成态/三角；
 * - 标题 + 正文渲染（沿用轻量 Markdown，关闭内联 HTML）；
 * - 只显示容得下的内容，溢出显示省略标识，**卡内不滚动**；改宽高只改可见范围。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

import type { DocumentDto } from '../../shared/api'
import { renderMarkdown } from '../lib/markdown'

interface Props {
  document: DocumentDto | null
  mode?: 'board' | 'ghost'
}

const props = withDefaults(defineProps<Props>(), { mode: 'board' })

const bodyRef = ref<HTMLElement | null>(null)
const measuredOverflow = ref(false)
let observer: ResizeObserver | null = null

const title = computed(() => {
  const value = props.document?.title.trim() ?? ''
  return value === '' ? '未命名文档' : value
})
const bodyHtml = computed(() => (props.document ? renderMarkdown(props.document.bodyMd) : ''))
const bodyEmpty = computed(() => (props.document?.bodyMd.trim() ?? '') === '')
const archived = computed(() => props.document?.archived === true)

/** jsdom/首帧没有布局时用内容量启发式；有布局时以 scrollHeight 为准。 */
const heuristicOverflow = computed(() => {
  const source = props.document?.bodyMd ?? ''
  if (source.trim() === '') return false
  const lines = source.split('\n').length
  return source.length > 240 || lines > 8
})

const overflowing = computed(() => measuredOverflow.value || heuristicOverflow.value)

function measure(): void {
  const element = bodyRef.value
  if (!element) {
    measuredOverflow.value = false
    return
  }
  measuredOverflow.value = element.scrollHeight > element.clientHeight + 1
}

function observe(): void {
  observer?.disconnect()
  const element = bodyRef.value
  if (element === null || typeof ResizeObserver === 'undefined') return
  observer = new ResizeObserver(() => measure())
  observer.observe(element)
}

onMounted(() => {
  void nextTick(() => {
    measure()
    observe()
  })
})

watch(
  () => [props.document?.id, props.document?.bodyMd],
  () => {
    void nextTick(() => {
      measure()
      observe()
    })
  },
)

onBeforeUnmount(() => {
  observer?.disconnect()
  observer = null
})
</script>

<template>
  <article
    class="doc-card"
    :class="{ 'doc-card--ghost': mode === 'ghost', 'is-missing': document === null }"
    data-doc-card
    :data-doc-id="document?.id ?? null"
    :data-doc-archived="archived || undefined"
  >
    <header class="doc-card__header">
      <p class="doc-card__title" data-doc-title>{{ title }}</p>
      <span v-if="archived" class="doc-card__archived" data-doc-archived-badge>
        已归档·可跨日引用
      </span>
    </header>
    <div v-if="document === null" class="doc-card__placeholder">正文缺失</div>
    <div v-else-if="bodyEmpty" class="doc-card__placeholder">（空白文档）</div>
    <div v-else ref="bodyRef" class="doc-card__body" data-doc-body v-html="bodyHtml"></div>
    <span v-if="overflowing && !bodyEmpty" class="doc-card__overflow" data-doc-overflow aria-label="内容有省略">
      …
    </span>
  </article>
</template>

<style scoped>
.doc-card {
  position: relative;
  display: flex;
  height: 100%;
  min-height: 0;
  flex-direction: column;
  overflow: hidden;
  padding: 12px 14px 16px;
  border: 1px solid var(--color-line);
  border-radius: var(--radius-note);
  background: var(--color-paper-white);
  box-shadow: var(--shadow-note);
  color: var(--color-ink);
}

.doc-card--ghost {
  opacity: 0.86;
}

.doc-card.is-missing {
  border-style: dashed;
  color: var(--color-error);
}

.doc-card__header {
  display: flex;
  flex-shrink: 0;
  flex-direction: column;
  gap: 2px;
  margin-bottom: 6px;
}

.doc-card__title {
  margin: 0;
  overflow: hidden;
  font-size: 15px;
  font-weight: var(--font-weight-semibold);
  line-height: 21px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.doc-card__archived {
  overflow: hidden;
  color: var(--color-muted);
  font-size: 10px;
  line-height: 14px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.doc-card__body {
  flex: 1;
  min-height: 0;
  overflow: hidden;
  font-size: 13px;
  line-height: 19px;
  overflow-wrap: anywhere;
}

.doc-card__body :deep(h1) {
  margin: 8px 0 4px;
  font-size: 17px;
  line-height: 23px;
}

.doc-card__body :deep(h2) {
  margin: 7px 0 3px;
  font-size: 15px;
  line-height: 21px;
}

.doc-card__body :deep(h3) {
  margin: 6px 0 2px;
  font-size: 14px;
  line-height: 20px;
}

.doc-card__body :deep(p),
.doc-card__body :deep(ul) {
  margin: 0 0 4px;
}

.doc-card__body :deep(ul) {
  padding-left: 18px;
}

.doc-card__body :deep(li) {
  margin: 0;
}

.doc-card__overflow {
  position: absolute;
  right: 8px;
  bottom: 5px;
  padding: 0 4px;
  background: linear-gradient(to right, transparent, var(--color-paper-white) 30%);
  color: var(--color-muted);
  font-size: 13px;
  letter-spacing: 1px;
  line-height: 16px;
}

.doc-card__placeholder {
  flex: 1;
  color: var(--color-muted);
  font-size: var(--text-aux);
}
</style>
