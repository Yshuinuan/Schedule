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

import type { Day, RepeatFrequency, SaveEventInput } from '../../shared/api'
import { parseQuickList, validateBookForm } from '../lib/book'
import { defaultEventForm, validateEventForm } from '../lib/calendar'
import {
  defaultEventSeriesFormValues,
  validateEventSeriesForm,
} from '../lib/eventSeries'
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

const NOTE_TYPE_LABELS: Record<NoteType, string> = {
  plain: '普通便签',
  task: '独立任务',
  book: '便签本',
  repeat: '重复任务',
  event: '日程',
  eventSeries: '重复日程',
  document: 'Markdown 文档',
}

const DEFAULT_TYPES_INLINE: NoteType[] = [
  'plain',
  'task',
  'book',
  'repeat',
  'event',
  'eventSeries',
  'document',
]

interface Props {
  initialType?: NoteType
  placeHere?: boolean
  saving: boolean
  /** 当前板日：重复任务起始日 / 新建日程的默认日期。 */
  boardDay: Day
  /** 允许的类型（日历页只允许「日程」；默认为全部五类）。 */
  allowedTypes?: NoteType[]
  /** 外部错误（例如日程保存失败）就地显示。 */
  error?: string | null
}

const props = withDefaults(defineProps<Props>(), {
  allowedTypes: () => ['plain', 'task', 'book', 'repeat', 'event', 'eventSeries', 'document'],
  error: null,
})

const emit = defineEmits<{
  cancel: []
  submit: [payload: CreateNotePayload]
}>()

const groups: { label: string; types: NoteType[] }[] = [
  { label: '便签', types: ['plain'] },
  { label: '任务', types: ['task', 'book', 'repeat'] },
  { label: '日历', types: ['event', 'eventSeries'] },
  { label: '文档', types: ['document'] },
]
const visibleGroups = computed(() => groups.map(group => ({
  label: group.label, types: group.types.filter(key => typeOptions.value.includes(key)),
})).filter(group => group.types.length))
const typeOptions = computed<NoteType[]>(() =>
  props.allowedTypes.length > 0 ? props.allowedTypes : DEFAULT_TYPES_INLINE,
)
/** 日程/重复日程创建态明确写「新建…」，避免与编辑态混淆（Q22）。 */
const dialogTitle = computed(() => {
  if (type.value === 'event') return '新建日程'
  if (type.value === 'eventSeries') return '新建重复日程'
  if (type.value === 'document') return '新建文档'
  return type.value === 'plain' ? '新建便签' : '新建' + NOTE_TYPE_LABELS[type.value]
})

const onBoard = ref(props.placeHere ?? false)
const type = ref<NoteType>(props.initialType ?? typeOptions.value[0] ?? 'plain')
const body = ref('')
const title = ref('')
const dueDay = ref('')
const dueTime = ref('')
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

// 日程表单（名称复用 title；全天时隐藏时分）。
const eventDay = ref<Day>(props.boardDay)
const allDay = ref(false)
const isPoint = ref(false)
const startTime = ref('09:00')
const endTime = ref('10:00')

const bodyEmpty = computed(() => body.value.trim() === '')
const taskForm = computed(() =>
  validateTaskForm({
    title: title.value,
    bodyMd: body.value,
    dueDay: dueDay.value,
    dueTime: dueDay.value ? dueTime.value : undefined,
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
const eventForm = computed(() =>
  validateEventForm({
    title: title.value,
    eventDay: eventDay.value,
    allDay: allDay.value,
    isPoint: isPoint.value,
    startTime: startTime.value,
    endTime: endTime.value,
  }),
)
const eventSeriesForm = computed(() =>
  validateEventSeriesForm({
    title: title.value,
    description: body.value,
    allDay: allDay.value,
    startTime: startTime.value,
    endTime: endTime.value,
    frequency: frequency.value,
    intervalN: intervalN.value,
    weekdays: weekdays.value,
    startDay: startDay.value,
    untilDay: untilDay.value,
  }),
)
/** 重复规则相关错误：重复任务用 repeatForm，重复日程用 eventSeriesForm。 */
const ruleForm = computed(() =>
  type.value === 'eventSeries' ? eventSeriesForm.value : repeatForm.value,
)
const shownRepeatPreview = computed(() =>
  type.value === 'eventSeries' ? eventSeriesForm.value.preview : repeatPreview.value,
)
const quickCount = computed(() => parseQuickList(quickList.value).length)
const canCreate = computed(() => {
  if (props.saving) return false
  if (type.value === 'plain') return !bodyEmpty.value
  if (type.value === 'task') return taskForm.value.canCreate
  if (type.value === 'book') return bookForm.value.canCreate
  if (type.value === 'event') return eventForm.value.canSave
  if (type.value === 'eventSeries') return eventSeriesForm.value.canCreate
  if (type.value === 'document') return true
  return repeatForm.value.canCreate
})
const titleError = computed(() => {
  if (type.value === 'task') return taskForm.value.titleError
  if (type.value === 'book') return bookForm.value.titleError
  if (type.value === 'repeat') return repeatForm.value.titleError
  if (type.value === 'event') return eventForm.value.titleError
  if (type.value === 'eventSeries') return eventSeriesForm.value.titleError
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

function initEventDefaults(): void {
  if (eventDay.value === '') {
    const defaults = defaultEventForm(props.boardDay)
    eventDay.value = defaults.eventDay
    startTime.value = defaults.startTime
    endTime.value = defaults.endTime
  }
}

function initEventSeriesDefaults(): void {
  const defaults = defaultEventSeriesFormValues(props.boardDay)
  if (startDay.value === '') startDay.value = defaults.startDay
  if (startTime.value === '') startTime.value = defaults.startTime
  if (endTime.value === '') endTime.value = defaults.endTime
  if (weekdays.value.length === 0 && frequency.value === 'weekly') {
    weekdays.value = [weekdayOf(startDay.value === '' ? props.boardDay : startDay.value)]
  }
}

onMounted(() => {
  if (type.value === 'plain') bodyInput.value?.focus()
  else titleInput.value?.focus()
})

watch(type, async (next) => {
  if (next === 'repeat') initRepeatDefaults()
  if (next === 'event') initEventDefaults()
  if (next === 'eventSeries') initEventSeriesDefaults()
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
  if (!canCreate.value || props.saving) return
  if (type.value === 'plain') {
    if (bodyEmpty.value) return
    emit('submit', { kind: 'plain', bodyMd: body.value, ...(onBoard.value ? { onBoard: true } : {}) })
    return
  }
  if (type.value === 'task') {
    const result = taskForm.value
    if (result.input === null) return
    emit('submit', { kind: 'task', input: result.input, ...(onBoard.value ? { onBoard: true } : {}) })
    return
  }
  if (type.value === 'repeat') {
    const result = repeatForm.value
    if (result.input === null) return
    emit('submit', { kind: 'repeat', input: result.input })
    return
  }
  if (type.value === 'event') {
    const result = eventForm.value
    if (result.input === null) return
    emit('submit', { kind: 'event', input: result.input as SaveEventInput })
    return
  }
  if (type.value === 'eventSeries') {
    const result = eventSeriesForm.value
    if (result.input === null) return
    emit('submit', { kind: 'eventSeries', input: result.input })
    return
  }
  if (type.value === 'document') {
    emit('submit', { kind: 'document', title: title.value.trim(), bodyMd: body.value })
    return
  }
  const bookResult = bookForm.value
  if (bookResult.input === null) return
  emit('submit', { kind: 'book', input: bookResult.input })
}

function onKeydown(event: KeyboardEvent): void {
  if (event.isComposing || event.keyCode === 229) return
  if (event.key === 'Escape') {
    event.preventDefault()
    emit('cancel')
    return
  }
  if (event.key !== 'Enter') return
  if (event.repeat) { event.preventDefault(); return }
  const el = event.target
  if (el instanceof HTMLButtonElement || el instanceof HTMLSelectElement) return
  event.preventDefault()
  if (event.ctrlKey || event.metaKey) {
    if (el instanceof HTMLTextAreaElement) {
      el.setRangeText('\n', el.selectionStart, el.selectionEnd, 'end')
      el.dispatchEvent(new Event('input', { bubbles: true }))
    }
    return
  }
  submit()
}
</script>

<template>
  <div class="create-dialog" @keydown="onKeydown">
    <div class="create-dialog__overlay" aria-hidden="true" @click.self.stop="!saving && emit('cancel')"></div>
    <section
      class="create-dialog__panel"
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-dialog-heading"
    >
      <header class="create-dialog__header">
        <h2 id="create-dialog-heading" class="create-dialog__title" data-create-dialog-title>
          {{ dialogTitle }}
        </h2>
        <span class="create-dialog__keys">Ctrl + Enter 换行</span>
      </header>

      <div class="create-dialog__types" role="group" aria-label="新建类型">
        <div v-for="group in visibleGroups" :key="group.label" class="create-group">
          <span>{{ group.label }}</span>
          <button
            v-for="option in group.types"
            :key="option"
            class="create-dialog__type-option"
            :class="{ 'is-active': type === option }"
            :data-note-type="option"
            type="button"
            :aria-pressed="type === option"
            @click="switchType(option)"
          >
            {{ NOTE_TYPE_LABELS[option] }}
          </button>
        </div>
      </div>

      <div class="create-dialog__fields">
        <template v-if="type === 'plain'">
          <div class="create-dialog__field">
            <label class="create-dialog__label" for="create-dialog-body">正文</label>
            <textarea
              id="create-dialog-body"
              ref="bodyInput"
              v-model="body"
              class="create-dialog__input"
              rows="6"
              placeholder="写下要记的事…"
            ></textarea>
          </div>
        </template>

        <template v-else-if="type === 'document'">
          <div class="create-dialog__field">
            <div class="create-dialog__label-row">
              <label class="create-dialog__label" for="create-dialog-doc-title">标题（可选）</label>
              <span class="create-dialog__counter">{{ title.length }}/200</span>
            </div>
            <input
              id="create-dialog-doc-title"
              ref="titleInput"
              v-model="title"
              class="create-dialog__input create-dialog__input--single"
              data-doc-title
              type="text"
              maxlength="200"
              placeholder="例如：概率论复习提纲"
            />
          </div>
          <div class="create-dialog__field">
            <label class="create-dialog__label" for="create-dialog-doc-body">正文（Markdown）</label>
            <textarea
              id="create-dialog-doc-body"
              ref="bodyInput"
              v-model="body"
              class="create-dialog__input create-dialog__input--doc"
              data-doc-body
              rows="12"
              placeholder="# 标题&#10;&#10;- 列表项"
            ></textarea>
          </div>
        </template>

        <template v-else-if="type === 'event'">
          <div class="create-dialog__field">
            <div class="create-dialog__label-row">
              <label class="create-dialog__label" for="create-dialog-title">名称</label>
              <span class="create-dialog__counter">{{ title.length }}/{{ TASK_TITLE_MAX }}</span>
            </div>
            <input
              id="create-dialog-title"
              ref="titleInput"
              v-model="title"
              class="create-dialog__input create-dialog__input--single"
              type="text"
              maxlength="200"
              placeholder="例如：组会 / 健身"
            />
            <p v-if="eventForm.titleError" class="create-dialog__field-error" data-field-error="title">
              {{ eventForm.titleError }}
            </p>
          </div>

          <div class="create-dialog__grid">
            <div class="create-dialog__field">
              <label class="create-dialog__label" for="create-dialog-event-day">日期</label>
              <input
                id="create-dialog-event-day"
                v-model="eventDay"
                class="create-dialog__input create-dialog__input--single"
                data-event-day
                type="date"
              />
              <p v-if="eventForm.dayError" class="create-dialog__field-error" data-field-error="day">
                {{ eventForm.dayError }}
              </p>
            </div>
            <div class="create-dialog__field">
              <span class="create-dialog__label">全天</span>
              <label class="create-dialog__checkbox">
                <input v-model="allDay" data-event-allday type="checkbox" />
                <span>{{ allDay ? '全天日程' : '定时日程' }}</span>
              </label>
            </div>
          </div>

          <label v-if="!allDay" class="create-dialog__checkbox"><input v-model="isPoint" data-point-toggle type="checkbox" /> 时间点（DDL）</label>
          <div v-if="!allDay" class="create-dialog__grid">
            <div class="create-dialog__field">
              <label class="create-dialog__label" for="create-dialog-event-start">{{ isPoint ? '时间点' : '开始时间' }}</label>
              <input
                id="create-dialog-event-start"
                v-model="startTime"
                class="create-dialog__input create-dialog__input--single"
                data-event-start
                type="time"
              />
              <p v-if="eventForm.startError" class="create-dialog__field-error" data-field-error="start">
                {{ eventForm.startError }}
              </p>
            </div>
            <div v-if="!isPoint" class="create-dialog__field">
              <label class="create-dialog__label" for="create-dialog-event-end">结束时间</label>
              <input
                id="create-dialog-event-end"
                v-model="endTime"
                class="create-dialog__input create-dialog__input--single"
                data-event-end
                type="time"
              />
              <p v-if="eventForm.endError" class="create-dialog__field-error" data-field-error="end">
                {{ eventForm.endError }}
              </p>
            </div>
          </div>
          <p v-else class="create-dialog__hint">全天日程只占当天全天行，没有起止时间。</p>
        </template>

        <template v-else>
          <div class="create-dialog__field">
            <div class="create-dialog__label-row">
              <label class="create-dialog__label" for="create-dialog-title">
                {{ type === 'book' ? '本名' : type === 'eventSeries' ? '名称' : '任务名' }}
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
              :placeholder="
                type === 'book'
                  ? '例如：数学复习'
                  : type === 'eventSeries'
                    ? '例如：每周组会 / 健身'
                    : '例如：整理 Java 笔试错题'
              "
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
                    : type === 'eventSeries'
                      ? 'create-dialog-event-series-body'
                      : 'create-dialog-repeat-body'
              "
            >
              {{ type === 'book' ? '说明（可选）' : type === 'eventSeries' ? '描述（可选）' : '正文（可选）' }}
            </label>
            <textarea
              :id="
                type === 'task'
                  ? 'create-dialog-task-body'
                  : type === 'book'
                    ? 'create-dialog-book-body'
                    : type === 'eventSeries'
                      ? 'create-dialog-event-series-body'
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

          <template v-if="type === 'eventSeries'">
            <div class="create-dialog__grid">
              <div class="create-dialog__field">
                <span class="create-dialog__label">全天</span>
                <label class="create-dialog__checkbox">
                  <input v-model="allDay" data-series-allday type="checkbox" />
                  <span>{{ allDay ? '全天重复日程' : '定时重复日程' }}</span>
                </label>
              </div>
            </div>
            <div v-if="!allDay" class="create-dialog__grid">
              <div class="create-dialog__field">
                <label class="create-dialog__label" for="create-dialog-series-start">开始时刻</label>
                <input
                  id="create-dialog-series-start"
                  v-model="startTime"
                  class="create-dialog__input create-dialog__input--single"
                  data-series-start
                  type="time"
                />
                <p
                  v-if="eventSeriesForm.startTimeError"
                  class="create-dialog__field-error"
                  data-field-error="seriesStart"
                >
                  {{ eventSeriesForm.startTimeError }}
                </p>
              </div>
              <div class="create-dialog__field">
                <label class="create-dialog__label" for="create-dialog-series-end">结束时刻</label>
                <input
                  id="create-dialog-series-end"
                  v-model="endTime"
                  class="create-dialog__input create-dialog__input--single"
                  data-series-end
                  type="time"
                />
                <p
                  v-if="eventSeriesForm.endTimeError"
                  class="create-dialog__field-error"
                  data-field-error="seriesEnd"
                >
                  {{ eventSeriesForm.endTimeError }}
                </p>
              </div>
            </div>
            <p v-else class="create-dialog__hint">全天重复日程没有起止时刻，只占当天全天行。</p>
          </template>

          <template v-if="type === 'repeat' || type === 'eventSeries'">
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
                v-if="ruleForm.intervalError"
                class="create-dialog__field-error"
                data-field-error="interval"
              >
                {{ ruleForm.intervalError }}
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
                v-if="ruleForm.weekdaysError"
                class="create-dialog__field-error"
                data-field-error="weekdays"
              >
                {{ ruleForm.weekdaysError }}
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
                  v-if="ruleForm.startDayError"
                  class="create-dialog__field-error"
                  data-field-error="startDay"
                >
                  {{ ruleForm.startDayError }}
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
                  v-if="ruleForm.untilDayError"
                  class="create-dialog__field-error"
                  data-field-error="untilDay"
                >
                  {{ ruleForm.untilDayError }}
                </p>
              </div>
            </div>
          </template>

          <button
            v-if="type !== 'eventSeries'"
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

          <div v-if="moreOpen && type !== 'eventSeries'" class="create-dialog__more-panel">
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
                      @click="dueDay = ''; dueTime = ''"
                    >
                      清空
                    </button>
                  </div>
                  <div v-if="type === 'task' && dueDay" class="create-dialog__inline due-clock">
                    <label for="create-due-time">截止时刻</label>
                    <input id="create-due-time" type="time" v-model="dueTime" class="create-dialog__input create-dialog__input--single" />
                    <button v-if="dueTime" type="button" class="create-dialog__clear" @click="dueTime = ''">改为全天</button>
                    <span v-else>可选，留空全天</span>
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
          v-if="type === 'repeat' || type === 'eventSeries'"
          class="create-dialog__preview"
          data-repeat-preview
        >
          <span class="create-dialog__preview-label">规则预览</span>
          <span class="create-dialog__preview-text">{{ shownRepeatPreview }}</span>
        </p>
        <p v-if="(type === 'repeat' || type === 'eventSeries') && !untilDay" class="repeat-warning">
          未设结束日期，{{ type === 'repeat' ? '每个符合规则的日期都会在白板生成任务。' : '日历将持续生成日程。' }}
        </p>

        <p v-if="error !== null" class="create-dialog__field-error" data-create-error>
          {{ error }}
        </p>
      </div>

      <footer class="create-dialog__footer">
        <label v-if="type === 'plain' || type === 'task'" class="create-dialog__checkbox place-today" title="直接放到今天的白板上">
          <input v-model="onBoard" data-place-today type="checkbox" /> 今天上板
        </label>
        <p class="create-dialog__hint" :class="{ 'is-warning': !canCreate && !saving }">
          <template v-if="saving">正在创建…</template>
          <template v-else-if="type === 'plain' && bodyEmpty">正文不能为空，填写内容后才能创建。</template>
          <template v-else-if="titleError !== null">
            填写{{ type === 'book' ? '本名' : type === 'event' || type === 'eventSeries' ? '名称' : '任务名' }}后才能创建。
          </template>
          <template v-else-if="type === 'plain'">支持 Markdown 格式</template>
        </p>
        <button class="create-dialog__button" type="button" @click="emit('cancel')">取消</button>
        <button
          class="create-dialog__button create-dialog__button--primary"
          type="button"
          :disabled="!canCreate"
          @click="submit"
        >
          创建 <small class="enter-key">Enter ↵</small>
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
  display: grid;
  grid-template-columns: 168px minmax(0,1fr);
  grid-template-rows: auto minmax(0,1fr) auto;
  width: min(760px,100%);
  height: min(554px,calc(100vh - 66px));
  background: #fbfcfb;
  border-top: 3px solid var(--color-ink);
  box-shadow: 0 18px 58px #0c141d36;
  overflow: hidden;
}
.create-dialog__header {
  grid-column: 1 / -1;
  display:flex;
  align-items:center;
  gap: 12px;
  padding: 17px 24px;
  border-bottom: 1px solid var(--color-line);
}
.create-dialog__header::before {
  width: 8px;
  height: 20px;
  content: '';
  background: var(--signal);
  transform: skewX(-15deg);
}
.create-dialog__keys {
  margin-left: auto;
  padding: 3px 8px;
  font: 12px var(--font-mono);
  color: #606a70;
  border: 1px solid var(--color-line);
  border-radius: 3px;
}
.create-dialog__title { margin: 0; font-size: 20px; }
.create-dialog__types {
  grid-row: 2 / -1;
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 15px 12px;
  background: #eff1f0;
  border-right: 1px solid var(--color-line-soft);
  overflow-y:auto;
  scrollbar-width: thin;
}
.create-group { display:grid; gap: 2px; }
.create-group > span { padding: 0 12px 3px; font-size: 11px; color: #667077; letter-spacing: .08em; }
.create-dialog__type-option {
  height: 36px;
  padding: 0 12px;
  border: 0;
  background: transparent;
  text-align: left;
  font-size: 13px;
  cursor: pointer;
}
.create-dialog__type-option:hover { background: #fff; }
.create-dialog__type-option.is-active {
  color: white;
  font-weight: 600;
  background: var(--color-ink);
  box-shadow: inset 3px 0 var(--signal);
}
.create-dialog__fields { overflow-y:auto; scrollbar-width:thin; padding: 22px 26px; }
.create-dialog__fields:has(#create-dialog-body) > .create-dialog__field {
  display:flex;
  flex-direction: column;
  height: 100%;
  margin:0;
}
#create-dialog-body {
  flex:1;
  resize:none;
  padding: 14px;
  background: repeating-linear-gradient(to bottom,transparent 0 27px,#22292e11 27px 28px) 0 10px/100% 28px,#fff;
  font-size: 16px;
  line-height: 28px;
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

.create-dialog__input--doc {
  min-height: 240px;
  line-height: 1.6;
  resize: vertical;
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

.create-dialog__checkbox {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: var(--hit-area-min);
  color: var(--color-ink);
  font-size: var(--text-body);
}

.create-dialog__hint.is-warning {
  color: var(--color-error);
}

.create-dialog__footer {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-control);
  padding: 14px 24px;
  align-items: center;
  border-top: 1px solid var(--color-line-soft);
}
.create-dialog__footer .create-dialog__hint { margin: 0 auto 0 0; color:#5a656a; }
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
.place-today { white-space:nowrap; cursor:pointer; }
.place-today input { accent-color:#22272a; }
.enter-key { font:600 11px var(--font-mono); border:1px solid currentColor; border-radius:2px; padding:1px 4px; opacity:.78; margin-left:4px; }
.due-clock { margin-top:6px; font-size:12px; color:var(--color-muted); flex-wrap:wrap; }
.due-clock .create-dialog__input { flex:0 1 102px; min-width:90px; }
</style>
