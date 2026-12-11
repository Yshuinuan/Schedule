<script setup lang="ts">
/**
 * 中央新建面板（第 5 层）：类型可选「普通便签 / 独立任务 / 便签本」。
 *
 * - 普通便签：正文多行输入。
 * - 独立任务：任务名（必填 1–200）+ 可选正文 + 可展开的「更多属性」（截止/预计/优先级）。
 * - 便签本：本名（必填 1–200）+ 说明 + 快速列表（一行一个子任务名，≤50，空行忽略）
 *   + 可展开的「更多属性」（截止/优先级）。
 * 非法输入就地给原因并禁用创建；Esc / 取消关闭不丢底层状态；创建失败由页面保留面板与已填内容。
 */
import { computed, nextTick, onMounted, ref, watch } from 'vue'

import type { Day, RepeatFrequency } from '../../shared/api'
import { parseQuickList, validateBookForm } from '../lib/book'
import {
  WEEKDAY_OPTIONS,
  formatRepeatPreview,
  validateRepeatForm,
  weekdayOf,
} from '../lib/repeatNote'
import {
  ESTIMATE_MIN_MAX,
  ESTIMATE_MIN_MIN,
  PRIORITY_OPTIONS,
  TASK_TITLE_MAX,
  validateTaskForm,
  type CreateNotePayload,
  type NoteType,
} from '../lib/taskNote'

interface Props {
  saving: boolean
  /** 当前板日：重复任务的起始日默认值。 */
  boardDay: Day
}

const props = defineProps<Props>()

const emit = defineEmits<{
  cancel: []
  submit: [payload: CreateNotePayload]
}>()

const type = ref<NoteType>('plain')
const body = ref('')
const title = ref('')
const dueDay = ref('')
const estimateMin = ref<string | number>('')
const priority = ref(0)
const quickList = ref('')
const moreOpen = ref(false)
const bodyInput = ref<HTMLTextAreaElement | null>(null)
const titleInput = ref<HTMLInputElement | null>(null)

// 重复任务表单（切到「重复任务」时用板日初始化）。
const frequency = ref<RepeatFrequency>('daily')
const intervalN = ref<string | number>('1')
const weekdays = ref<number[]>([])
const startDay = ref('')
const untilDay = ref('')

const bodyEmpty = computed(() => body.value.trim() === '')
const taskForm = computed(() =>
  validateTaskForm({
    title: title.value,
    bodyMd: body.value,
    dueDay: dueDay.value,
    estimateMin: estimateMin.value,
    priority: priority.value,
  }),
)
const bookForm = computed(() =>
  validateBookForm({
    title: title.value,
    bodyMd: body.value,
    quickList: quickList.value,
    dueDay: dueDay.value,
    priority: priority.value,
  }),
)
const repeatForm = computed(() =>
  validateRepeatForm({
    title: title.value,
    bodyMd: body.value,
    priority: priority.value,
    estimateMin: estimateMin.value,
    frequency: frequency.value,
    intervalN: intervalN.value,
    weekdays: weekdays.value,
    startDay: startDay.value,
    untilDay: untilDay.value,
  }),
)
const quickCount = computed(() => parseQuickList(quickList.value).length)
const canCreate = computed(() => {
  if (props.saving) return false
  if (type.value === 'plain') return !bodyEmpty.value
  if (type.value === 'task') return taskForm.value.canCreate
  if (type.value === 'book') return bookForm.value.canCreate
  return repeatForm.value.canCreate
})
const titleError = computed(() => {
  if (type.value === 'task') return taskForm.value.titleError
  if (type.value === 'book') return bookForm.value.titleError
  if (type.value === 'repeat') return repeatForm.value.titleError
  return null
})
const estimateError = computed(() =>
  type.value === 'repeat' ? repeatForm.value.estimateError : taskForm.value.estimateError,
)
const dueDayError = computed(() =>
  type.value === 'book' ? bookForm.value.dueDayError : taskForm.value.dueDayError,
)
const repeatPreview = computed(() => formatRepeatPreview({
  title: title.value,
  bodyMd: body.value,
  priority: priority.value,
  estimateMin: estimateMin.value,
  frequency: frequency.value,
  intervalN: intervalN.value,
  weekdays: weekdays.value,
  startDay: startDay.value,
  untilDay: untilDay.value,
}))
const hasTaskAttributes = computed(
  () =>
    dueDay.value !== '' ||
    (type.value !== 'book' && estimateMin.value !== '') ||
    priority.value !== 0,
)

function initRepeatDefaults(): void {
  if (startDay.value === '') startDay.value = props.boardDay
  if (weekdays.value.length === 0 && frequency.value === 'weekly') {
    weekdays.value = [weekdayOf(startDay.value === '' ? props.boardDay : startDay.value)]
  }
}

function toggleWeekday(value: number): void {
  const current = new Set(weekdays.value)
  if (current.has(value)) current.delete(value)
  else current.add(value)
  weekdays.value = [...current].sort((a, b) => a - b)
}

onMounted(() => {
  bodyInput.value?.focus()
})

watch(type, async (next) => {
  if (next === 'repeat') initRepeatDefaults()
  await nextTick()
  if (next === 'plain') bodyInput.value?.focus()
  else titleInput.value?.focus()
})

watch(frequency, (next) => {
  if (next === 'weekly' && weekdays.value.length === 0) {
    weekdays.value = [weekdayOf(startDay.value === '' ? props.boardDay : startDay.value)]
  }
})

function switchType(next: NoteType): void {
  if (type.value !== next) type.value = next
}

function setPriority(value: number): void {
  priority.value = value
}

function setEstimate(value: number): void {
  estimateMin.value = value
}

function submit(): void {
  if (!canCreate.value) return
  if (type.value === 'plain') {
    if (bodyEmpty.value) return
    emit('submit', { kind: 'plain', bodyMd: body.value })
    return
  }
  if (type.value === 'task') {
    const result = taskForm.value
    if (result.input === null) return
    emit('submit', { kind: 'task', input: result.input })
    return
  }
  if (type.value === 'repeat') {
    const result = repeatForm.value
    if (result.input === null) return
    emit('submit', { kind: 'repeat', input: result.input })
    return
  }
  const bookResult = bookForm.value
  if (bookResult.input === null) return
  emit('submit', { kind: 'book', input: bookResult.input })
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault()
    emit('cancel')
    return
  }
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault()
    submit()
  }
}
</script>

<template>
  <div class="create-dialog" @keydown="onKeydown">
    <div class="create-dialog__overlay" aria-hidden="true"></div>
    <section
      class="create-dialog__panel"
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-dialog-heading"
    >
      <header class="create-dialog__header">
        <h2 id="create-dialog-heading" class="create-dialog__title">新建便签</h2>
      </header>

      <div class="create-dialog__types" role="group" aria-label="便签类型">
        <button
          class="create-dialog__type-option"
          :class="{ 'is-active': type === 'plain' }"
          data-note-type="plain"
          type="button"
          :aria-pressed="type === 'plain'"
          @click="switchType('plain')"
        >
          普通便签
        </button>
        <button
          class="create-dialog__type-option"
          :class="{ 'is-active': type === 'task' }"
          data-note-type="task"
          type="button"
          :aria-pressed="type === 'task'"
          @click="switchType('task')"
        >
          独立任务
        </button>
        <button
          class="create-dialog__type-option"
          :class="{ 'is-active': type === 'book' }"
          data-note-type="book"
          type="button"
          :aria-pressed="type === 'book'"
          @click="switchType('book')"
        >
          便签本
        </button>
        <button
          class="create-dialog__type-option"
          :class="{ 'is-active': type === 'repeat' }"
          data-note-type="repeat"
          type="button"
          :aria-pressed="type === 'repeat'"
          @click="switchType('repeat')"
        >
          重复任务
        </button>
      </div>

      <template v-if="type === 'plain'">
        <div class="create-dialog__field">
          <label class="create-dialog__label" for="create-dialog-body">正文</label>
          <textarea
            id="create-dialog-body"
            ref="bodyInput"
            v-model="body"
            class="create-dialog__input"
            rows="6"
            placeholder="写点什么…（支持 # 标题、**粗体**、*斜体*、- 列表、~~删除线~~）"
          ></textarea>
        </div>
      </template>

      <template v-else>
        <div class="create-dialog__field">
          <div class="create-dialog__label-row">
            <label class="create-dialog__label" for="create-dialog-title">
              {{ type === 'book' ? '本名' : '任务名' }}
            </label>
            <span class="create-dialog__counter">{{ title.length }}/{{ TASK_TITLE_MAX }}</span>
          </div>
          <input
            id="create-dialog-title"
            ref="titleInput"
            v-model="title"
            class="create-dialog__input create-dialog__input--single"
            type="text"
            maxlength="200"
            :placeholder="type === 'book' ? '例如：数学复习' : '例如：整理 Java 笔试错题'"
          />
          <p v-if="titleError" class="create-dialog__field-error" data-field-error="title">
            {{ titleError }}
          </p>
        </div>

        <div class="create-dialog__field">
          <label
            class="create-dialog__label"
            :for="
              type === 'task'
                ? 'create-dialog-task-body'
                : type === 'book'
                  ? 'create-dialog-book-body'
                  : 'create-dialog-repeat-body'
            "
          >
            {{ type === 'book' ? '说明（可选）' : '正文（可选）' }}
          </label>
          <textarea
            :id="
              type === 'task'
                ? 'create-dialog-task-body'
                : type === 'book'
                  ? 'create-dialog-book-body'
                  : 'create-dialog-repeat-body'
            "
            ref="bodyInput"
            v-model="body"
            class="create-dialog__input"
            rows="3"
            placeholder="补充说明…（支持 Markdown 子集）"
          ></textarea>
        </div>

        <template v-if="type === 'book'">
          <div class="create-dialog__field">
            <div class="create-dialog__label-row">
              <label class="create-dialog__label" for="create-dialog-quick-list">
                快速列表（一行一个子任务名，最多 50 项）
              </label>
              <span class="create-dialog__counter">{{ quickCount }}/50</span>
            </div>
            <textarea
              id="create-dialog-quick-list"
              v-model="quickList"
              class="create-dialog__input"
              rows="4"
              placeholder="整理笔记&#10;做第一章习题&#10;复习错题"
            ></textarea>
            <p
              v-if="bookForm.quickListError"
              class="create-dialog__field-error"
              data-field-error="quickList"
            >
              {{ bookForm.quickListError }}
            </p>
          </div>
        </template>

        <template v-if="type === 'repeat'">
          <div class="create-dialog__field">
            <span class="create-dialog__label">重复规则</span>
            <div class="create-dialog__frequency" role="group" aria-label="重复频率">
              <button
                class="create-dialog__frequency-option"
                :class="{ 'is-active': frequency === 'daily' }"
                data-repeat-frequency="daily"
                type="button"
                @click="frequency = 'daily'"
              >
                每日
              </button>
              <button
                class="create-dialog__frequency-option"
                :class="{ 'is-active': frequency === 'weekly' }"
                data-repeat-frequency="weekly"
                type="button"
                @click="frequency = 'weekly'"
              >
                每周
              </button>
            </div>
            <div class="create-dialog__interval">
              <span class="create-dialog__interval-prefix">每</span>
              <input
                id="create-dialog-interval"
                v-model="intervalN"
                class="create-dialog__input create-dialog__input--single create-dialog__input--compact"
                data-repeat-interval
                type="number"
                min="1"
                max="30"
                step="1"
              />
              <span class="create-dialog__interval-unit">
                {{ frequency === 'daily' ? '天' : '周' }}
              </span>
            </div>
            <p
              v-if="repeatForm.intervalError"
              class="create-dialog__field-error"
              data-field-error="interval"
            >
              {{ repeatForm.intervalError }}
            </p>
          </div>

          <div v-if="frequency === 'weekly'" class="create-dialog__field">
            <span class="create-dialog__label">星期（可多选）</span>
            <div class="create-dialog__weekdays" role="group" aria-label="星期">
              <button
                v-for="option in WEEKDAY_OPTIONS"
                :key="option.value"
                class="create-dialog__weekday"
                :class="{ 'is-active': weekdays.includes(option.value) }"
                :data-weekday="option.value"
                type="button"
                :aria-pressed="weekdays.includes(option.value)"
                @click="toggleWeekday(option.value)"
              >
                {{ option.label }}
              </button>
            </div>
            <p
              v-if="repeatForm.weekdaysError"
              class="create-dialog__field-error"
              data-field-error="weekdays"
            >
              {{ repeatForm.weekdaysError }}
            </p>
          </div>

          <div class="create-dialog__grid">
            <div class="create-dialog__field">
              <label class="create-dialog__label" for="create-dialog-start-day">起始日</label>
              <input
                id="create-dialog-start-day"
                v-model="startDay"
                class="create-dialog__input create-dialog__input--single"
                data-repeat-start-day
                type="date"
              />
              <p
                v-if="repeatForm.startDayError"
                class="create-dialog__field-error"
                data-field-error="startDay"
              >
                {{ repeatForm.startDayError }}
              </p>
            </div>
            <div class="create-dialog__field">
              <label class="create-dialog__label" for="create-dialog-until-day">
                结束日期（可选）
              </label>
              <input
                id="create-dialog-until-day"
                v-model="untilDay"
                class="create-dialog__input create-dialog__input--single"
                data-repeat-until-day
                type="date"
              />
              <p
                v-if="repeatForm.untilDayError"
                class="create-dialog__field-error"
                data-field-error="untilDay"
              >
                {{ repeatForm.untilDayError }}
              </p>
            </div>
          </div>
        </template>

        <button
          class="create-dialog__more"
          data-more-toggle
          type="button"
          :aria-expanded="moreOpen"
          @click="moreOpen = !moreOpen"
        >
          <span>{{ moreOpen ? '收起属性' : '更多属性' }}</span>
          <span v-if="!moreOpen && hasTaskAttributes" class="create-dialog__more-badge">已设置</span>
          <svg class="create-dialog__chevron" :class="{ 'is-open': moreOpen }" viewBox="0 0 12 12" aria-hidden="true">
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

        <div v-if="moreOpen" class="create-dialog__more-panel">
          <div :class="type === 'task' || type === 'repeat' ? 'create-dialog__grid' : ''">
            <template v-if="type !== 'repeat'">
              <div class="create-dialog__field">
                <label class="create-dialog__label" for="create-dialog-due">截止日期</label>
                <div class="create-dialog__inline">
                  <input
                    id="create-dialog-due"
                    v-model="dueDay"
                    class="create-dialog__input create-dialog__input--single"
                    type="date"
                  />
                  <button
                    v-if="dueDay !== ''"
                    class="create-dialog__clear"
                    data-clear-due
                    type="button"
                    @click="dueDay = ''"
                  >
                    清空
                  </button>
                </div>
                <p
                  v-if="dueDayError"
                  class="create-dialog__field-error"
                  data-field-error="dueDay"
                >
                  {{ dueDayError }}
                </p>
              </div>
            </template>

            <div v-if="type === 'task' || type === 'repeat'" class="create-dialog__field">
              <label class="create-dialog__label" for="create-dialog-estimate">
                预计工作量（分钟）
              </label>
              <input
                id="create-dialog-estimate"
                v-model="estimateMin"
                class="create-dialog__input create-dialog__input--single"
                type="number"
                :min="ESTIMATE_MIN_MIN"
                :max="ESTIMATE_MIN_MAX"
                step="1"
                placeholder="未设置"
              />
              <div class="create-dialog__quick" role="group" aria-label="预计工作量快捷值">
                <button
                  v-for="minutes in [30, 60, 90, 120]"
                  :key="minutes"
                  class="create-dialog__quick-button"
                  :class="{ 'is-active': String(estimateMin) === String(minutes) }"
                  :data-quick-estimate="minutes"
                  type="button"
                  @click="setEstimate(minutes)"
                >
                  {{ minutes }}
                </button>
              </div>
              <p
                v-if="estimateError"
                class="create-dialog__field-error"
                data-field-error="estimateMin"
              >
                {{ estimateError }}
              </p>
            </div>
          </div>

          <div class="create-dialog__field">
            <span class="create-dialog__label">优先级</span>
            <div class="create-dialog__priority" role="group" aria-label="优先级">
              <button
                v-for="option in PRIORITY_OPTIONS"
                :key="option.value"
                class="create-dialog__priority-option"
                :class="{ 'is-active': priority === option.value }"
                :data-priority="option.value"
                type="button"
                @click="setPriority(option.value)"
              >
                {{ option.label }}
              </button>
            </div>
          </div>
        </div>
      </template>

      <p
        v-if="type === 'repeat'"
        class="create-dialog__preview"
        data-repeat-preview
      >
        <span class="create-dialog__preview-label">规则预览</span>
        <span class="create-dialog__preview-text">{{ repeatPreview }}</span>
      </p>

      <p class="create-dialog__hint" :class="{ 'is-warning': !canCreate && !saving }">
        <template v-if="saving">正在创建…</template>
        <template v-else-if="type === 'plain' && bodyEmpty">正文不能为空，填写内容后才能创建。</template>
        <template v-else-if="titleError !== null">
          填写{{ type === 'book' ? '本名' : '任务名' }}后才能创建。
        </template>
        <template v-else>Ctrl + Enter 也可以创建。</template>
      </p>

      <footer class="create-dialog__footer">
        <button class="create-dialog__button" type="button" @click="emit('cancel')">取消</button>
        <button
          class="create-dialog__button create-dialog__button--primary"
          type="button"
          :disabled="!canCreate"
          @click="submit"
        >
          创建
        </button>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.create-dialog {
  position: fixed;
  inset: 0;
  z-index: 50;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}

.create-dialog__overlay {
  position: absolute;
  inset: 0;
  background: var(--color-overlay);
  backdrop-filter: blur(2px);
}

.create-dialog__panel {
  position: relative;
  width: min(480px, 100%);
  max-height: calc(100vh - 48px);
  overflow-y: auto;
  padding: var(--space-panel);
  border: 1px solid var(--color-glass-border);
  border-radius: var(--radius-panel);
  background: rgba(255, 253, 246, 0.96);
  box-shadow: 0 10px 32px rgba(48, 66, 71, 0.2);
}

.create-dialog__header {
  display: flex;
  align-items: center;
  gap: var(--space-control);
  margin-bottom: var(--space-control);
}

.create-dialog__title {
  margin: 0;
  font-size: var(--text-panel-title);
  font-weight: var(--font-weight-semibold);
  line-height: 1.4;
}

.create-dialog__types {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 3px;
  margin-bottom: var(--space-group);
  padding: 3px;
  border: 1px solid var(--color-line);
  border-radius: 8px;
  background: var(--color-board-bg);
}

.create-dialog__type-option {
  min-height: 34px;
  padding: 0 4px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--color-muted);
  font-size: 12.5px;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background-color 120ms ease,
    color 120ms ease;
}

.create-dialog__type-option:hover {
  background: var(--color-hover-fill);
}

.create-dialog__type-option.is-active {
  background: var(--color-paper-white);
  color: var(--color-ink);
  font-weight: var(--font-weight-semibold);
  box-shadow: 0 1px 2px rgba(48, 66, 71, 0.12);
}

.create-dialog__field {
  margin-bottom: var(--space-control);
}

.create-dialog__label-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-control);
}

.create-dialog__label {
  display: block;
  margin-bottom: 4px;
  color: var(--color-muted);
  font-size: var(--text-aux);
}

.create-dialog__counter {
  color: var(--color-muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.create-dialog__input {
  width: 100%;
  min-height: 96px;
  padding: 8px 10px;
  resize: vertical;
  border: 1px solid var(--color-line);
  border-radius: 6px;
  background: var(--color-paper-white);
  color: var(--color-ink);
  font-family: var(--font-sans);
  font-size: var(--text-body);
  line-height: var(--line-height-body);
}

.create-dialog__input--single {
  min-height: var(--hit-area-min);
  padding: 6px 10px;
  resize: none;
}

.create-dialog__input--compact {
  width: 68px;
  flex: none;
}

/* 重复任务：频率 / 间隔 / 星期 / 预览 */
.create-dialog__frequency {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 4px;
  margin-bottom: 6px;
}

.create-dialog__frequency-option {
  min-height: 32px;
  padding: 0 8px;
  border: 1px solid var(--color-line);
  border-radius: 6px;
  background: transparent;
  color: var(--color-muted);
  font-size: var(--text-body);
  cursor: pointer;
}

.create-dialog__frequency-option:hover {
  background: var(--color-hover-fill);
}

.create-dialog__frequency-option.is-active {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
  color: var(--color-accent);
  font-weight: var(--font-weight-semibold);
}

.create-dialog__interval {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--color-ink);
  font-size: var(--text-body);
}

.create-dialog__interval-prefix,
.create-dialog__interval-unit {
  color: var(--color-muted);
  font-size: var(--text-aux);
}

.create-dialog__weekdays {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  gap: 4px;
}

.create-dialog__weekday {
  min-height: 32px;
  padding: 0;
  border: 1px solid var(--color-line);
  border-radius: 6px;
  background: transparent;
  color: var(--color-muted);
  font-size: var(--text-aux);
  cursor: pointer;
}

.create-dialog__weekday:hover {
  background: var(--color-hover-fill);
}

.create-dialog__weekday.is-active {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
  color: var(--color-accent);
  font-weight: var(--font-weight-semibold);
}

.create-dialog__preview {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin: 8px 0 0;
  padding: 6px 10px;
  border: 1px dashed var(--color-line);
  border-radius: 6px;
  background: rgba(250, 249, 244, 0.7);
}

.create-dialog__preview-label {
  flex: none;
  color: var(--color-muted);
  font-size: 11px;
}

.create-dialog__preview-text {
  color: var(--color-accent);
  font-size: 13px;
  font-weight: var(--font-weight-semibold);
}

.create-dialog__input:focus {
  border-color: var(--color-accent);
  outline: 1px solid var(--color-accent);
}

.create-dialog__field-error {
  margin: 4px 0 0;
  color: var(--color-error);
  font-size: var(--text-aux);
  line-height: 1.5;
}

.create-dialog__more {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  min-height: var(--hit-area-min);
  margin: 2px 0 var(--space-control);
  padding: 0 10px;
  border: 1px dashed var(--color-line);
  border-radius: 6px;
  background: transparent;
  color: var(--color-ink);
  font-size: var(--text-body);
  cursor: pointer;
}

.create-dialog__more:hover {
  background: var(--color-hover-fill);
}

.create-dialog__more-badge {
  padding: 0 6px;
  border-radius: 8px;
  background: var(--color-accent-soft);
  color: var(--color-accent);
  font-size: 11px;
  line-height: 18px;
}

.create-dialog__chevron {
  width: 12px;
  height: 12px;
  margin-left: auto;
  transition: transform 120ms ease;
}

.create-dialog__chevron.is-open {
  transform: rotate(180deg);
}

.create-dialog__more-panel {
  margin-bottom: var(--space-control);
  padding: 10px;
  border: 1px solid var(--color-line-soft);
  border-radius: 8px;
  background: rgba(250, 249, 244, 0.7);
}

.create-dialog__grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--space-control);
}

.create-dialog__inline {
  display: flex;
  align-items: center;
  gap: 6px;
}

.create-dialog__inline .create-dialog__input {
  flex: 1;
  min-width: 0;
}

.create-dialog__clear {
  flex: none;
  min-height: var(--hit-area-min);
  padding: 0 8px;
  border: 1px solid var(--color-line);
  border-radius: 6px;
  background: transparent;
  color: var(--color-muted);
  font-size: var(--text-aux);
  cursor: pointer;
}

.create-dialog__clear:hover {
  background: var(--color-hover-fill);
  color: var(--color-ink);
}

.create-dialog__quick {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 4px;
}

.create-dialog__quick-button {
  min-width: 38px;
  min-height: 28px;
  padding: 0 6px;
  border: 1px solid var(--color-line);
  border-radius: 6px;
  background: transparent;
  color: var(--color-muted);
  font-size: var(--text-aux);
  cursor: pointer;
}

.create-dialog__quick-button:hover {
  background: var(--color-hover-fill);
}

.create-dialog__quick-button.is-active {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
  color: var(--color-accent);
}

.create-dialog__priority {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 4px;
}

.create-dialog__priority-option {
  min-height: 32px;
  padding: 0 6px;
  border: 1px solid var(--color-line);
  border-radius: 6px;
  background: transparent;
  color: var(--color-muted);
  font-size: var(--text-aux);
  cursor: pointer;
}

.create-dialog__priority-option:hover {
  background: var(--color-hover-fill);
}

.create-dialog__priority-option.is-active {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
  color: var(--color-accent);
  font-weight: var(--font-weight-semibold);
}

.create-dialog__hint {
  margin: 6px 0 0;
  color: var(--color-muted);
  font-size: var(--text-aux);
  line-height: 1.6;
}

.create-dialog__hint.is-warning {
  color: var(--color-error);
}

.create-dialog__footer {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-control);
  margin-top: var(--space-panel);
}

.create-dialog__button {
  min-height: var(--hit-area-min);
  padding: 0 16px;
  border: 1px solid var(--color-line);
  border-radius: 6px;
  background: transparent;
  color: var(--color-ink);
  cursor: pointer;
  transition:
    background-color 120ms ease,
    opacity 120ms ease;
}

.create-dialog__button:hover:not(:disabled) {
  background: var(--color-hover-fill);
}

.create-dialog__button--primary {
  border-color: var(--color-accent);
  background: var(--color-accent);
  color: #fffdf6;
}

.create-dialog__button--primary:hover:not(:disabled) {
  background: #2d564c;
}

.create-dialog__button:disabled {
  cursor: not-allowed;
  opacity: 0.42;
}
</style>
