<script setup lang="ts">
/**
 * 便签纸面：
 * - 普通便签：浅黄纸色，正文渲染 Markdown 子集；无完成态与详情入口。
 * - 独立任务浅蓝 / 子任务浅紫（视觉 4.3/4.4），标题 + 正文 + 两行属性；子任务额外
 *   在标题上方用小字弱化显示所属本名。按 `statusOnDay` 呈现当日状态：done → 划线 + 勾；
 *   cancelled → 整纸降透明 + 「已取消」标签。右上箭头或右键打开任务菜单。
 * `mode` 只影响纸张状态：board（板上）、tray（框内标题+摘要）、ghost（拖拽影子）。
 */
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'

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
  minutes?: number
  dayMinutes?: number
  entries?: number
  resourceNames?: string
  boardDay?: string
}

const props = withDefaults(defineProps<Props>(), {
  item: null,
  mode: 'board',
  parentTitle: null,
})

const emit = defineEmits<{
  openLinked: [itemId: string]
  openDetail: [item: ItemDto, event: MouseEvent]
  action: [mode: string, trigger: HTMLElement, item: ItemDto]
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

function onOpenDetail(event: MouseEvent): void {
  if (!props.item || (props.mode !== 'board' && props.mode !== 'tray')) return
  event.preventDefault()
  event.stopPropagation()
  emit('openDetail', props.item, event)
}
function act(mode: string, event: MouseEvent): void {
  if (props.item && event.currentTarget instanceof HTMLElement) emit('action', mode, event.currentTarget, props.item)
}
const paper = ref<HTMLElement>()
let observer: ResizeObserver | undefined

// 用最终排版测量，包含标题、Markdown、任务属性和当前卡片的内边距。
function fitText(): void {
  const el = paper.value
  if (props.mode !== 'board' || !el?.clientWidth || !el.clientHeight) return
  el.classList.remove('is-long')
  el.classList.toggle('is-dense', el.clientWidth < 225 || el.clientHeight < 145)
  const plain = props.item?.kind === 'plain'
  const cap = Math.min(plain ? 32 : 20, Math.floor(el.clientWidth / (plain ? 6 : 11)), Math.floor(el.clientHeight / (plain ? 3 : 6)))
  // 半像素步进。操作栏、行距和边距也跟随字体变化。
  let low = 20
  let high = Math.max(low, cap * 2)
  function fits(size: number): boolean {
    el!.style.setProperty('--fit-size', size / 2 + 'px')
    return el!.scrollHeight <= el!.clientHeight && el!.scrollWidth <= el!.clientWidth
  }
  while (low < high) {
    const mid = Math.ceil((low + high) / 2)
    if (fits(mid)) low = mid
    else high = mid - 1
  }
  if (!fits(low)) el.classList.add('is-long')
}

onMounted(() => {
  if (props.mode !== 'board' || !paper.value) return
  if (typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver(fitText)
    observer.observe(paper.value)
  }
  fitText()
  void document.fonts?.ready.then(fitText)
})
watch(() => [props.parentTitle, props.dayMinutes, props.minutes, props.entries, props.resourceNames, props.item, attributes.value, bodyHtml.value, title.value], fitText, { deep: true, flush: 'post' })
onUnmounted(() => observer?.disconnect())
</script>

<template>
  <div
    class="note"
    @contextmenu="onOpenDetail"
    :class="[
      `note--${mode}`,
      isTask ? 'note--task' : isChild ? 'note--child' : isRepeat ? 'note--repeat' : 'note--plain',
      { 'note--done': isDone, 'note--cancelled': isCancelled },
    ]"
    :data-item-kind="item === null ? 'missing' : item.kind"
    :data-status="item === null ? 'missing' : statusOnDay"
  >
    <div ref="paper" class="note__paper">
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
        <div v-if="isTaskLike && mode === 'board'" class="paper-actions" @pointerdown.stop @click.stop>
          <button data-status-circle type="button" @click="act('状态', $event)">
            <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <circle cx="8" cy="8" r="6.5" stroke="currentColor" stroke-width="1.5"/>
              <path v-if="isDone" data-task-check d="M4 8l3 3 5-6" stroke="currentColor" stroke-width="1.8"/>
              <path v-else-if="isCancelled" d="M3 13 13 3" stroke="currentColor" stroke-width="1.5"/>
              <path v-else-if="statusOnDay === 'in_progress'" d="M8 3a5 5 0 0 1 0 10Z" fill="currentColor"/>
            </svg>
            <span :data-status-label="isCancelled ? '' : undefined">{{ isDone ? '已完成' : isCancelled ? '已取消' : statusOnDay === 'in_progress' ? '部分完成' : '未完成' }}</span>
          </button>
          <button class="paper-log" type="button" aria-label="记录投入" title="记录投入" @click="act('记录投入', $event)">
            <svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 2v12M2 8h12" stroke="currentColor" stroke-width="1.7"/></svg>
            <span>记录投入</span>
          </button>
          <button type="button" class="note__expand" data-task-expand aria-label="修改任务属性" aria-haspopup="menu" title="任务操作" @click="onOpenDetail">
            <svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="m3 6 5 5 5-5" stroke="currentColor" stroke-width="2"/></svg>
          </button>
        </div>
        <p v-if="isRepeat && repeatLabel !== null" class="note__repeat" data-repeat-label>
          {{ repeatLabel }}
        </p>
        <p v-if="isChild && parentBookTitle !== null" class="note__parent-book" data-note-parent>
          {{ parentBookTitle }}
        </p>
        <p v-if="isTaskLike" class="note__title" :title="title" data-note-title>{{ title || '未命名任务' }}</p>
        <div v-if="!bodyEmpty" class="note__body" v-html="bodyHtml"></div>
        <p v-else-if="item.kind === 'plain'" class="note__placeholder">（空白便签）</p>

        <button v-if="item.linkedEventId && mode === 'board'" class="note-origin" type="button" data-open-linked
          @pointerdown.stop @click.stop="emit('openLinked', item.id)">↗ 返回关联日程</button>
        <div v-if="attributes.length" class="note__attrs" data-task-attrs>
          <span
            v-for="attribute in attributes"
            :key="attribute.key"
            class="note__attr"
            :data-attr="attribute.key"
            :title="`${attribute.label} · ${attribute.value}`"
          >
            <span class="note__key">{{ attribute.label }}<span class="note__separator"> · </span></span>{{ attribute.value }}
          </span>
        </div>
        <div v-if="mode === 'board' && (isTaskLike || resourceNames)" class="paper-progress" @pointerdown.stop @click.stop>
          <button v-if="resourceNames" class="paper-resource" type="button" :title="(resourceCount ?? 0) > 1 ? '查看关联资源' : resourceNames" @click="act('关联资源',$event)">
            <svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="m6 10 4-4M5 7l-2 2a3 3 0 0 0 4 4l2-2M11 9l2-2a3 3 0 0 0-4-4L7 5" stroke="currentColor" stroke-width="1.4"/></svg>
            {{ (resourceCount ?? 0) > 1 ? `已关联 ${resourceCount} 项资源` : resourceNames }}
          </button>
          <button v-if="isTaskLike" class="paper-review" type="button" @click="act('复盘',$event)">
            <span>复盘 · {{ entries ?? 0 }} 条</span>
            <b v-if="dayMinutes != null && entries">当日 {{ dayMinutes }} · 累计 {{ minutes ?? 0 }} 分钟</b>
            <b v-else>{{ minutes ?? 0 }} 分钟</b>
          </button>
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

.note--board .note__paper {
  font-size: var(--fit-size, 15px);
  line-height: 1.38;
  padding: clamp(6px,.62em,12px) clamp(8px,.78em,15px);
  gap: .26em;
  color: #182329;
}
.note--board.note--plain .note__paper {
  line-height: 1.44;
  padding: clamp(8px,.68em,18px) clamp(9px,.84em,22px);
}
.note--board .note__paper.is-long { overflow-y:auto; scrollbar-width:thin; overscroll-behavior:contain; }
.note--board .note__body { flex:none; overflow:visible; overflow-wrap:anywhere; }
.note--board:not(.note--plain) .note__body { color:#3a4a51; font-size:.94em; }
.note--board .note__paper .note__title {
  display:block; font-weight:700; font-size:1.12em; line-height:1.28;
  overflow:visible; margin:0; padding:0; text-wrap:pretty;
}
.note--board .note__body :deep(h1) { font-size:1.18em; }
.note--board .note__body :deep(h2) { font-size:1.1em; }
.note--board .note__body :deep(h3) { font-size:1.02em; }
.note--board .note__body :deep(ul) { padding-left:1.18em; margin-bottom:0; }
.note--board .note__body :deep(p) { margin-bottom:.12em; }
.note--board .note__body :deep(:last-child) { margin-bottom:0; }
.note--board :is(.note__repeat,.note__parent-book) {
  font-size:clamp(10px,.78em,13px); line-height:1.2;
  max-width:100%; padding:0; margin:0; border:0; border-radius:0;
  color:#525e68; background:none; white-space:normal; overflow-wrap:anywhere;
}
.note--board .note__attrs {
  font-size:clamp(10px,.76em,13px); line-height:1.4; margin:0; padding:0; border:0;
  color:#43545b;
}
.note--board .note__attr { overflow-wrap:anywhere; white-space:normal; line-height:inherit; }
.note--board [data-attr="priority"] { font-weight:650; color:#213138; }
.paper-actions, .paper-progress { display:flex; align-items:center; font-size:clamp(10px,.76em,13px); }
.paper-actions { gap:.75em; }
.paper-actions button, .paper-progress button {
  display:flex; align-items:center; gap:.32em; padding:0; font-size:inherit; font-weight:550;
  line-height:1.36; border:none; color:#34464e; background:none; cursor:pointer;
}
.paper-actions button { min-height:1.7em; white-space:nowrap; }
.paper-actions svg, .paper-progress svg { flex:none; width:1.2em; height:1.2em; }
.paper-actions button:hover, .paper-progress button:hover { color:#090d10; text-decoration:underline; }
.paper-actions .note__expand { margin-left:auto; justify-content:center; width:2em; color:#202629; background:#ffffff8c; }
.paper-actions .note__expand:hover, .paper-actions .note__expand:focus-visible { background:var(--signal); }
.paper-actions .note__expand svg { width:1.34em; height:1.34em; }
.paper-actions .paper-log { font-weight:400; }
.paper-progress {
  flex-direction:column; align-items:stretch; margin-top:auto; padding-top:.32em;
  border-top:1px solid #2c424731; gap:.22em;
}
.paper-review { justify-content:space-between; flex-wrap:wrap; gap:3px; }
.paper-review b { font-variant-numeric:tabular-nums; }
.paper-progress .paper-resource { text-align:left; overflow-wrap:anywhere; }
.note--board:not(.note--plain) .note__paper.is-dense {
  padding: 6px 8px 7px;
  gap: .16em;
  line-height:1.27;
}
.note--board .is-dense .note__attrs { gap:1px 6px; line-height:1.25; }
.note--board .is-dense .note__key { margin-right:2px; font-weight:400; }
.is-dense .note__separator { display:none; }
.note--board .is-dense .paper-actions button { min-height:1.55em; }
.note--board .is-dense .paper-progress { padding-top:2px; }
.note--board .is-dense .note__body :deep(p) { margin-bottom:0; }
@container (max-width: 170px) {
  .paper-actions { gap:.5em; }
  .paper-actions .paper-log span { display:none; }
  .paper-actions .paper-log { margin-left:auto; }
  .paper-actions .note__expand { margin-left:0; }
}
.note-origin { background:transparent; cursor:pointer; border:0; padding:1px 0; color:#205869; text-align:left; font:600 .82em var(--font-sans); }
.note-origin:hover { text-decoration:underline; }
</style>
