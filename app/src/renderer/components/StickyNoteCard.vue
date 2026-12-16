<script setup lang="ts">
/**
 * 便签纸面：
 * - 普通便签：浅黄纸色，正文渲染 Markdown 子集；无完成态与详情入口。
 * - 独立任务浅蓝 / 子任务浅紫（视觉 4.3/4.4），标题 + 正文 + 两行属性；子任务额外
 *   在标题上方用小字弱化显示所属本名。按 `statusOnDay` 呈现当日状态：done → 划线 + 勾；
 *   cancelled → 整纸降透明 + 「已取消」标签。右上三角点开详情面板（由页面接线）。
 * `mode` 只影响纸张状态：board（板上）、tray（框内标题+摘要）、ghost（拖拽影子）。
 */
import { computed } from 'vue'

import type { BoardItemDto, ItemDto, TaskStatus } from '../../shared/api'
import { renderMarkdown } from '../lib/markdown'
import { noteSummary } from '../lib/noteText'
import { isCancelledStatus, isDoneStatus } from '../lib/taskStatus'
import { taskAttributes } from '../lib/taskNote'

interface Props {
  item?: ItemDto | null
  mode?: 'board' | 'tray' | 'ghost'
  /** 子任务所属本名覆盖（本内视图里子任务 DTO 没有 parentTitle 字段）。 */
  parentTitle?: string | null
  /** 事项关联资源数（真实计数；缺省 0）。 */
  resourceCount?: number
  boardDay?: string
}

const props = withDefaults(defineProps<Props>(), {
  item: null,
  mode: 'board',
  parentTitle: null,
})

const emit = defineEmits<{
  openDetail: [item: ItemDto]
}>()

const isTask = computed(() => props.item?.kind === 'task')
const isChild = computed(() => props.item?.kind === 'child')
const isRepeat = computed(() => props.item?.kind === 'repeat')
/** 任务、子任务与重复任务共用任务纸面布局（子任务多一行本名，重复任务多一枚规则标签）。 */
const isTaskLike = computed(() => isTask.value || isChild.value || isRepeat.value)
/** 板上事项带 `statusOnDay`；框内/新建返回的普通 DTO 回退到当前状态。 */
const statusOnDay = computed<TaskStatus>(() => {
  const item = props.item as (ItemDto & Partial<BoardItemDto>) | null
  return item?.statusOnDay ?? item?.status ?? 'pending'
})
const isDone = computed(() => isTaskLike.value && isDoneStatus(statusOnDay.value))
const isCancelled = computed(() => isTaskLike.value && isCancelledStatus(statusOnDay.value))
const bodyHtml = computed(() => (props.item ? renderMarkdown(props.item.bodyMd) : ''))
const bodyEmpty = computed(() => bodyHtml.value.trim() === '')
const title = computed(() => props.item?.title ?? '')
const summary = computed(() => (props.item ? noteSummary(props.item.bodyMd, 60) : ''))
const attributes = computed(() =>
  props.item && isTaskLike.value ? taskAttributes(props.item, props.resourceCount, props.boardDay) : [],
)
const parentBookTitle = computed<string | null>(() => {
  if (!isChild.value) return null
  if (props.parentTitle !== null) return props.parentTitle
  const item = props.item as (ItemDto & Partial<BoardItemDto>) | null
  return item?.parentTitle ?? null
})
/** 重复实例的规则标签（仅板上读模型带 repeatLabel；框内/影子没有则为 null）。 */
const repeatLabel = computed<string | null>(() => {
  if (!isRepeat.value) return null
  const item = props.item as (ItemDto & Partial<BoardItemDto>) | null
  return item?.repeatLabel ?? null
})

function onOpenDetail(): void {
  if (props.item !== null) emit('openDetail', props.item)
}
</script>

<template>
  <div
    class="note"
    :class="[
      `note--${mode}`,
      isTask ? 'note--task' : isChild ? 'note--child' : isRepeat ? 'note--repeat' : 'note--plain',
      { 'note--done': isDone, 'note--cancelled': isCancelled },
    ]"
    :data-item-kind="item === null ? 'missing' : item.kind"
    :data-status="item === null ? 'missing' : statusOnDay"
  >
    <div class="note__paper">
      <p v-if="item === null" class="note__placeholder note__placeholder--missing" data-note-missing>
        正文缺失
      </p>

      <!-- 框内条目：任务显示任务名 + 正文首行摘要；普通便签显示正文首行摘要。 -->
      <template v-else-if="mode === 'tray'">
        <p v-if="isTaskLike" class="note__title" :title="title" data-note-title>
          {{ title === '' ? '（未命名任务）' : title }}
        </p>
        <p v-if="summary || !isTaskLike" class="note__summary" data-note-summary>
          {{ summary === '' ? '（空白便签）' : summary }}
        </p>
      </template>

      <!-- 板上 / 拖拽影子 / 本内最上层：完整纸面。 -->
      <template v-else>
        <div v-if="isTaskLike" class="note__corner">
          <svg
            v-if="isDone"
            class="note__check"
            data-task-check
            viewBox="0 0 16 16"
            aria-label="已完成"
          >
            <circle cx="8" cy="8" r="6.4" fill="none" stroke="currentColor" stroke-width="1.4" />
            <path
              d="M5.1 8.2 7.1 10.2 11 6.2"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
          <span v-if="isCancelled" class="note__status-chip" data-status-label>已取消</span>
          <button
            v-if="mode === 'board'"
            class="note__expand"
            data-task-expand
            type="button"
            aria-label="打开任务详情"
            @pointerdown.stop
            @click.stop="onOpenDetail"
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
        </div>

        <p v-if="isRepeat && repeatLabel !== null" class="note__repeat" data-repeat-label>
          {{ repeatLabel }}
        </p>
        <p v-if="isChild && parentBookTitle !== null" class="note__parent-book" data-note-parent>
          {{ parentBookTitle }}
        </p>
        <p v-if="isTaskLike" class="note__title" :title="title" data-note-title>
          {{ title === '' ? '（未命名任务）' : title }}
        </p>
        <div v-if="!bodyEmpty" class="note__body" v-html="bodyHtml"></div>
        <p v-else-if="!isTaskLike" class="note__placeholder">（空白便签）</p>

        <div v-if="attributes.length" class="note__attrs" data-task-attrs>
          <span
            v-for="attribute in attributes"
            :key="attribute.key"
            class="note__attr"
            :data-attr="attribute.key"
            :title="`${attribute.label} · ${attribute.value}`"
          >
            <span class="note__key">{{ attribute.label }} · </span>{{ attribute.value }}
          </span>
        </div>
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
  display: flex;
  flex-direction: column;
  border: 1px solid var(--color-line-soft);
  box-shadow: var(--shadow-note);
  container-type: inline-size;
}

.note__body {
  min-height: 0;
  overflow: hidden;
  overflow-wrap: anywhere;
}

.note__paper > :not(.note__body) {
  flex-shrink: 0;
}

.note--ghost .note__paper {
  box-shadow: 0 10px 18px #23373f40;
}

/* 独立任务与重复实例共享蓝纸。 */
.note--task .note__paper,
.note--repeat .note__paper {
  background: var(--color-task-blue);
}

/* 完成态（视觉 08 节）：保留纸色与位置，标题划线。 */
.note--done .note__title {
  text-decoration: line-through;
}

/* 取消态：视觉稿未细化，取最轻的一种——整纸降透明 + 角落状态标签。 */
.note--cancelled .note__paper {
  opacity: 0.55;
}

.note--child .note__paper {
  background: var(--color-subtask-purple);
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

.note__corner {
  position: absolute;
  top: 4px;
  right: 4px;
  display: flex;
  align-items: center;
  gap: 2px;
}

.note__check {
  width: 15px;
  height: 15px;
  color: var(--color-accent);
}

.note__status-chip {
  padding: 0 5px;
  border: 1px solid rgba(48, 66, 71, 0.2);
  border-radius: 8px;
  background: rgba(255, 253, 246, 0.72);
  color: var(--color-muted);
  font-size: 10px;
  line-height: 15px;
  white-space: nowrap;
}

.note__expand {
  display: flex;
  align-items: center;
  justify-content: center;
  width: var(--hit-area-min);
  height: var(--hit-area-min);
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

.note__title {
  text-wrap: balance;
  overflow-wrap: anywhere;
  margin: 0 0 4px;
  font-size: var(--text-panel-title);
  font-weight: var(--font-weight-semibold);
  line-height: 1.35;
  overflow: hidden;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.note--task .note__title,
.note--child .note__title,
.note--repeat .note__title {
  padding-right: 30px;
}

.note--task.note--done .note__title,
.note--child.note--done .note__title,
.note--repeat.note--done .note__title {
  padding-right: 50px;
}

.note--task.note--cancelled .note__title,
.note--child.note--cancelled .note__title,
.note--repeat.note--cancelled .note__title {
  padding-right: 76px;
}

/* 重复任务规则标签：平面小标签，占一行（不绝对定位，避免遮挡正文首行）。 */
.note__repeat {
  align-self: flex-start;
  max-width: calc(100% - 54px);
  margin: 0 0 4px;
  padding: 0 6px;
  overflow: hidden;
  border: 1px solid rgba(53, 101, 89, 0.35);
  border-radius: 4px;
  background: rgba(53, 101, 89, 0.1);
  color: var(--color-accent);
  font-size: var(--text-aux);
  line-height: 16px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 子任务所属本名：小字弱化，单行省略。 */
.note__parent-book {
  padding-right: 36px;
  margin: 0 0 2px;
  overflow: hidden;
  color: rgba(48, 66, 71, 0.6);
  font-size: var(--text-aux);
  line-height: 14px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.note--tray .note__title {
  display: block;
  margin-bottom: 2px;
  padding-right: 0;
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
  grid-template-columns: repeat(2, minmax(0, 1fr));
  grid-template-rows: auto auto;
  column-gap: 4px;
  margin-top: 9px;
  padding-top: 5px;
  border-top: 1px dashed rgba(48, 66, 71, 0.18);
  color: rgba(48, 66, 71, 0.72);
  font-size: var(--text-aux);
  line-height: 19px;
}

[data-attr="due"] { grid-area: 1 / 1; }
[data-attr="estimate"] { grid-area: 1 / 2; }
[data-attr="priority"] { grid-area: 2 / 1; }
[data-attr="resources"] { grid-area: 2 / 2; }

.note__attr {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

@container (max-width: 194px) {
  .note__key {
    display: block;
    color: var(--color-muted);
    line-height: 14px;
  }

  .note__attrs {
    margin-top: 6px;
    padding-top: 3px;
  }

  .note__attr {
    line-height: 16px;
  }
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
  font-size: var(--text-panel-title);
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
