<script setup lang="ts">
/**
 * 便签纸面：
 * - 普通便签：浅黄纸色，正文渲染 Markdown 子集（沿用 P2）。
 * - 独立任务：浅蓝纸色（视觉 4.3），任务名 + 正文 + 两行属性（截止/预计、优先级/关联资源）；
 *   纸面保留展开三角，但本轮不展开，点击就地提示「详情将在后续版本提供」。
 * `mode` 只影响纸张状态：board（板上）、tray（框内条目标题+摘要）、ghost（拖拽手指影子）。
 */
import { computed, ref } from 'vue'

import type { ItemDto } from '../../shared/api'
import { renderMarkdown } from '../lib/markdown'
import { noteSummary } from '../lib/noteText'
import { taskAttributes } from '../lib/taskNote'

interface Props {
  item?: ItemDto | null
  mode?: 'board' | 'tray' | 'ghost'
}

const props = withDefaults(defineProps<Props>(), {
  item: null,
  mode: 'board',
})

const isTask = computed(() => props.item?.kind === 'task')
const bodyHtml = computed(() => (props.item ? renderMarkdown(props.item.bodyMd) : ''))
const bodyEmpty = computed(() => bodyHtml.value.trim() === '')
const title = computed(() => props.item?.title ?? '')
const summary = computed(() => (props.item ? noteSummary(props.item.bodyMd, 60) : ''))
const attributes = computed(() => (props.item && isTask.value ? taskAttributes(props.item) : []))
const detailHint = ref(false)

function onExpandClick(): void {
  detailHint.value = !detailHint.value
}
</script>

<template>
  <div
    class="note"
    :class="[`note--${mode}`, isTask ? 'note--task' : 'note--plain']"
    :data-item-kind="item === null ? 'missing' : item.kind"
  >
    <div class="note__paper">
      <p v-if="item === null" class="note__placeholder note__placeholder--missing" data-note-missing>
        正文缺失
      </p>

      <!-- 框内条目：任务显示任务名 + 正文首行摘要；普通便签显示正文首行摘要。 -->
      <template v-else-if="mode === 'tray'">
        <p v-if="isTask" class="note__title" data-note-title>
          {{ title === '' ? '（未命名任务）' : title }}
        </p>
        <p class="note__summary" data-note-summary>
          {{ summary === '' ? (isTask ? '（无正文）' : '（空白便签）') : summary }}
        </p>
      </template>

      <!-- 板上 / 拖拽影子：完整纸面。 -->
      <template v-else>
        <p v-if="isTask" class="note__title" data-note-title>
          {{ title === '' ? '（未命名任务）' : title }}
        </p>
        <div v-if="!bodyEmpty" class="note__body" v-html="bodyHtml"></div>
        <p v-else-if="!isTask" class="note__placeholder">（空白便签）</p>

        <template v-if="isTask">
          <div class="note__attrs" data-task-attrs>
            <span
              v-for="attribute in attributes"
              :key="attribute.key"
              class="note__attr"
              :data-attr="attribute.key"
            >
              {{ attribute.label }} · {{ attribute.value }}
            </span>
          </div>
          <button
            v-if="mode === 'board'"
            class="note__expand"
            data-task-expand
            type="button"
            aria-label="展开任务详情（后续版本提供）"
            @pointerdown.stop
            @click.stop="onExpandClick"
          >
            <svg viewBox="0 0 12 12" aria-hidden="true">
              <path
                d="M2.5 4.5 6 8l3.5-3.5"
                fill="none"
                stroke="currentColor"
                stroke-width="1.3"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
          </button>
          <p v-if="detailHint" class="note__detail-hint" data-task-detail-hint>
            详情将在后续版本提供
          </p>
        </template>
      </template>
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
  position: relative;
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

/* 独立任务纸色（视觉 4.3）：浅蓝 #E1EDF5。 */
.note--task .note__paper {
  background: var(--color-task-blue);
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

.note__title {
  margin: 0 0 4px;
  font-size: 15px;
  font-weight: var(--font-weight-semibold);
  line-height: 1.35;
  overflow: hidden;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.note--task .note__title {
  padding-right: 18px;
}

.note--tray .note__title {
  display: block;
  margin-bottom: 2px;
  overflow: hidden;
  font-size: 13px;
  line-height: 19px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.note__summary {
  margin: 0;
  overflow: hidden;
  color: var(--color-muted);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.note__attrs {
  display: grid;
  grid-template-columns: 1fr 1fr;
  column-gap: 4px;
  row-gap: 1px;
  margin-top: 6px;
  padding-top: 5px;
  border-top: 1px dashed rgba(48, 66, 71, 0.18);
  color: rgba(48, 66, 71, 0.72);
  font-size: 10.5px;
  line-height: 14px;
}

.note__attr {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.note__expand {
  position: absolute;
  top: 4px;
  right: 4px;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: rgba(48, 66, 71, 0.55);
  cursor: pointer;
}

.note__expand:hover {
  background: rgba(48, 66, 71, 0.1);
  color: var(--color-ink);
}

.note__expand svg {
  width: 12px;
  height: 12px;
}

.note__detail-hint {
  position: absolute;
  right: 8px;
  bottom: 6px;
  left: 8px;
  margin: 0;
  padding: 2px 6px;
  border: 1px solid var(--color-line);
  border-radius: 4px;
  background: rgba(255, 253, 246, 0.94);
  color: var(--color-muted);
  font-size: 11px;
  line-height: 16px;
  text-align: center;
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
