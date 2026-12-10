<script setup lang="ts">
/**
 * 普通便签纸面：浅黄纸色、轻投影、小圆角、边缘轻微不规则；正文渲染 Markdown 子集。
 * `mode` 只影响纸张状态：board（板上）、tray（框内缩略）、ghost（拖拽跟随的手指影子）。
 */
import { computed } from 'vue'

import type { ItemDto } from '../../shared/api'
import { renderMarkdown } from '../lib/markdown'

interface Props {
  item?: ItemDto | null
  mode?: 'board' | 'tray' | 'ghost'
}

const props = withDefaults(defineProps<Props>(), {
  item: null,
  mode: 'board',
})

const html = computed(() => (props.item ? renderMarkdown(props.item.bodyMd) : ''))
const bodyEmpty = computed(() => html.value.trim() === '')
</script>

<template>
  <div class="note" :class="`note--${mode}`">
    <div class="note__paper">
      <p v-if="item === null" class="note__placeholder note__placeholder--missing" data-note-missing>
        正文缺失
      </p>
      <p v-else-if="bodyEmpty" class="note__placeholder">（空白便签）</p>
      <div v-else class="note__body" v-html="html"></div>
    </div>
  </div>
</template>

<style scoped>
.note {
  position: relative;
  width: 100%;
  height: 100%;
  user-select: none;
}

.note--tray {
  height: auto;
}

.note--board,
.note--ghost {
  filter: drop-shadow(0 2px 5px rgba(48, 66, 71, 0.16)) drop-shadow(0 1px 1px rgba(48, 66, 71, 0.08));
}

.note--ghost {
  filter: drop-shadow(0 8px 18px rgba(48, 66, 71, 0.24));
  opacity: 0.95;
}

.note__paper {
  width: 100%;
  height: 100%;
  padding: 10px 12px;
  overflow: hidden;
  border-radius: var(--radius-note) 4px var(--radius-note) 3px;
  background: var(--color-note-yellow);
  color: var(--color-ink);
  font-size: var(--text-body);
  line-height: var(--line-height-body);
  /* 边缘轻微不规则：四个角半径不同 + 极小的四边形裁切。 */
  clip-path: polygon(0 0.6%, 99.5% 0, 100% 99.4%, 0.4% 100%);
}

.note--board .note__paper {
  transform: rotate(var(--note-rotate));
}

.note--tray .note__paper {
  height: auto;
  padding: 8px 10px;
  font-size: 13px;
  line-height: 19px;
}

.note__placeholder {
  margin: 0;
  color: var(--color-muted);
  font-size: var(--text-aux);
}

/* 正文缺失是真实错误态（视图数据里没有该 itemId），不静默画空纸。 */
.note__placeholder--missing {
  color: var(--color-error);
  font-weight: var(--font-weight-semibold);
}

.note__body :deep(h1),
.note__body :deep(h2),
.note__body :deep(h3) {
  margin: 0 0 3px;
  font-weight: var(--font-weight-semibold);
  line-height: 1.4;
}

.note__body :deep(h1) {
  font-size: 17px;
}

.note__body :deep(h2) {
  font-size: 16px;
}

.note__body :deep(h3) {
  font-size: 15px;
}

.note__body :deep(p) {
  margin: 0 0 3px;
}

.note__body :deep(p:last-child) {
  margin-bottom: 0;
}

.note__body :deep(ul) {
  margin: 0 0 3px;
  padding-left: 17px;
}

.note__body :deep(li) {
  margin: 0;
}

.note__body :deep(strong) {
  font-weight: var(--font-weight-semibold);
}

.note__body :deep(del) {
  color: var(--color-muted);
}
</style>
