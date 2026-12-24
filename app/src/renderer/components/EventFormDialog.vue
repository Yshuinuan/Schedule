<script setup lang="ts">
/**
 * 固定日程表单（编辑既有日程）：名称 / 日期 / 全天开关 / 起止时分。
 * 保存走 `saveEvent`（带 id + expectedVersion），删除需二次确认。
 * 新建日程走统一「新建」面板的「日程」类型，不在本组件内。
 */
import { computed, ref, watch } from 'vue'
import { addDays, isValidDay } from '../../shared/date'
import { expandCourse, resolveCourse } from '../../shared/courses'
import { readPeriods } from '../lib/coursePeriods'
import { calendarDataSource } from '../data'

import type { CreateLinkedNoteInput, FixedEventDto, ItemDto, SaveEventInput } from '../../shared/api'
import {
  eventFormFromDto,
  validateEventForm,
  type EventFormValues,
} from '../lib/calendar'

interface Props {
  event: FixedEventDto
  saving: boolean
  error: string | null
  /** 联建便签（打开编辑时由页面先查；删除提示也用它）。 */
  searchNotes?: (query: string) => Promise<ItemDto[]>
  linkedNotes?: ItemDto[]
  linkedNotesLoading?: boolean
  linkedNotesSaving?: boolean
  linkedNotesError?: string | null
  /** 新建成功信号：父组件递增后收起新建表单并提示。 */
  linkedNotesSavedToken?: number
}

const props = withDefaults(defineProps<Props>(), {
  linkedNotes: () => [],
  linkedNotesLoading: false,
  linkedNotesSaving: false,
  linkedNotesError: null,
  linkedNotesSavedToken: 0,
})

const emit = defineEmits<{
  cancel: []
  save: [input: SaveEventInput]
  delete: []
  skip: []
  createLinkedNote: [input: Omit<CreateLinkedNoteInput, 'eventId'>]
  linkNote: [itemId: string]
  unlinkNote: [itemId: string]
}>()

function initialValues(): EventFormValues {
  return eventFormFromDto(props.event)
}

const form = ref<EventFormValues>(initialValues())
const teacher = ref(props.event.course?.teacher ?? '')
const room = ref(props.event.course?.location ?? '')
const change = ref('')
const editing = ref(false)
const courseHint = ref('')
const weekday = (day: string) => new Date(day + 'T00:00:00Z').getUTCDay() || 7
const monday = computed(() => addDays(props.event.eventDay, 1 - weekday(props.event.eventDay) - 7 * ((props.event.course?.week ?? 1) - 1)))
const week = computed(() => isValidDay(form.value.eventDay)
  ? Math.floor((Date.parse(form.value.eventDay) - Date.parse(monday.value)) / 604800000) + 1 : 0)
const badWeek = computed(() => !!props.event.course && (week.value < 1 || week.value > 53))

async function editWithAi() {
  if (!calendarDataSource.recognizeCourses || !change.value.trim() || editing.value) return
  const originalId = props.event.id
  editing.value = true
  courseHint.value = ''
  try {
    const current = {
      title: form.value.title, weeks: String(week.value), weekday: weekday(form.value.eventDay),
      teacher: teacher.value, location: room.value, start: form.value.startTime, end: form.value.endTime,
    }
    const instruction = '只改这一节课，返回一个课次。保留未要求改变的内容。指定新节次时清空旧的 start 和 end，只返回新节次 first、last。原课次：' + JSON.stringify(current) + '。要求：' + change.value
    const result = await calendarDataSource.recognizeCourses({ instruction })
    if (props.event.id !== originalId) return
    const draft = result.courses[0]
    if (result.courses.length !== 1 || !draft) throw Error('这里只能调整一次课，多周课程请在日历中使用「＋ 课程」')
    if (draft.first && draft.last) draft.start = draft.end = ''
    const slots = expandCourse(monday.value, resolveCourse(draft, readPeriods()))
    if (slots.length !== 1) throw Error('请指明单个教学周、星期和有效节次')
    const slot = slots[0]
    Object.assign(form.value, { title: slot.title, eventDay: slot.eventDay,
      startTime: slot.startLocal.slice(11), endTime: slot.endLocal.slice(11) })
    teacher.value = slot.course.teacher
    room.value = slot.course.location
    courseHint.value = '已填入建议，核对后点保存，仅修改这一次课。'
  } catch (e) { courseHint.value = e instanceof Error ? e.message : '生成建议失败' }
  finally { editing.value = false }
}
const deleteConfirmOpen = ref(false)
const skipConfirmOpen = ref(false)

/* 联建便签：新建表单（plain 无标题 / task 必填标题）。 */
const noteFormOpen = ref(false)
const picking = ref(false)
const query = ref('')
const results = ref<ItemDto[]>([])
const fetching = ref(false)
const searchError = ref('')
watch([picking, query, () => props.linkedNotes], ([open], _, cleanup) => {
  if (!open || !props.searchNotes) return
  const search = props.searchNotes
  let stale = false
  fetching.value = true
  searchError.value = ''
  const timer = setTimeout(async () => {
    try {
      const items = await search(query.value.trim())
      if (!stale) results.value = items
    } catch {
      if (!stale) searchError.value = '未能读取便签，请重新搜索'
    } finally {
      if (!stale) fetching.value = false
    }
  }, 150)
  cleanup(() => { stale = true; clearTimeout(timer) })
})
const noteKind = ref<'plain' | 'task'>('plain')
const noteTitle = ref('')
const noteBody = ref('')
const noteError = ref<string | null>(null)
const noteNotice = ref<string | null>(null)

const canCreateNote = computed(() => {
  if (props.linkedNotesSaving) return false
  if (noteKind.value === 'task' && noteTitle.value.trim() === '') return false
  return true
})

const deleteConfirmText = computed(() => {
  const count = props.linkedNotes.length
  if (count > 0) {
    return `该日程关联 ${count} 个便签；删除日程不会删除这些便签。确认删除？`
  }
  return '删除这一次日程？此操作不可恢复。'
})

watch(
  () => props.event.id,
  () => {
    picking.value = false
    query.value = ''
    form.value = initialValues()
    teacher.value = props.event.course?.teacher ?? ''
    room.value = props.event.course?.location ?? ''
    change.value = courseHint.value = ''
    deleteConfirmOpen.value = false
    skipConfirmOpen.value = false
    noteFormOpen.value = false
    noteError.value = null
    noteNotice.value = null
  },
)

watch(
  () => props.linkedNotesSavedToken,
  () => {
    if (props.linkedNotesSavedToken === 0) return
    noteFormOpen.value = false
    noteKind.value = 'plain'
    noteTitle.value = ''
    noteBody.value = ''
    noteError.value = null
    noteNotice.value = '已收入便签框'
  },
)

function openNoteForm(): void {
  picking.value = false
  noteFormOpen.value = true
  noteError.value = null
  noteNotice.value = null
}

function submitLinkedNote(): void {
  if (!canCreateNote.value) {
    noteError.value = noteKind.value === 'task' ? '任务标题不能为空' : null
    return
  }
  noteError.value = null
  emit('createLinkedNote', {
    kind: noteKind.value,
    ...(noteKind.value === 'task' ? { title: noteTitle.value.trim() } : {}),
    bodyMd: noteBody.value,
  })
}

function noteTitleOf(note: ItemDto): string {
  if (note.title.trim() !== '') return note.title
  return note.kind === 'task' ? '未命名任务' : '普通便签'
}

const validation = computed(() => {
  const event = props.event
  return validateEventForm(form.value, {
    id: event.id,
    expectedVersion: event.version,
  })
})

function submit(): void {
  const input = validation.value.input
  if (input === null || props.saving) return
  if (badWeek.value || editing.value) return
  if (props.event.course) input.course = { week: week.value, teacher: teacher.value.trim(), location: room.value.trim() }
  emit('save', input)
}

function confirmDelete(): void {
  if (props.saving) return
  deleteConfirmOpen.value = false
  emit('delete')
}

function confirmSkip(): void {
  if (props.saving) return
  skipConfirmOpen.value = false
  emit('skip')
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault()
    emit('cancel')
  }
}
</script>

<template>
  <div class="event-dialog" data-event-dialog @keydown="onKeydown">
    <div class="event-dialog__overlay" aria-hidden="true" @click.self.stop="!saving && !linkedNotesSaving && emit('cancel')"></div>
    <section class="event-dialog__panel" role="dialog" aria-modal="true" aria-labelledby="event-dialog-heading">
      <header class="event-dialog__header">
        <h2 id="event-dialog-heading" class="event-dialog__title" data-event-dialog-title>
          {{ event.course ? '编辑课程 · 第 ' + week + ' 周' : '编辑日程' }}
        </h2>
      </header>

      <div class="event-dialog__field">
        <div class="event-dialog__label-row">
          <label class="event-dialog__label" for="event-dialog-title">名称</label>
          <span class="event-dialog__counter">{{ form.title.length }}/200</span>
        </div>
        <input
          id="event-dialog-title"
          v-model="form.title"
          class="event-dialog__input"
          data-event-title
          type="text"
          maxlength="200"
          placeholder="例如：组会 / 健身"
        />
        <p v-if="validation.titleError" class="event-dialog__error" data-event-error="title">
          {{ validation.titleError }}
        </p>
      </div>

      <div class="event-dialog__grid">
        <div class="event-dialog__field">
          <label class="event-dialog__label" for="event-dialog-day">日期</label>
          <input
            id="event-dialog-day"
            v-model="form.eventDay"
            class="event-dialog__input"
            data-event-day
            type="date"
          />
          <p v-if="validation.dayError" class="event-dialog__error" data-event-error="day">
            {{ validation.dayError }}
          </p>
        </div>
        <div v-if="!event.course" class="event-dialog__field event-dialog__field--allday">
          <label class="event-dialog__label" for="event-dialog-allday">全天</label>
          <label class="event-dialog__switch">
            <input id="event-dialog-allday" v-model="form.allDay" data-event-allday type="checkbox" />
            <span>{{ form.allDay ? '全天日程' : '定时日程' }}</span>
          </label>
        </div>
      </div>

      <label v-if="!form.allDay && !event.course"><input v-model="form.isPoint" type="checkbox" /> 时间点（DDL）</label>
      <div v-if="!form.allDay" class="event-dialog__grid">
        <div class="event-dialog__field">
          <label class="event-dialog__label" for="event-dialog-start">开始时间</label>
          <input
            id="event-dialog-start"
            v-model="form.startTime"
            class="event-dialog__input"
            data-event-start
            type="time"
          />
          <p v-if="validation.startError" class="event-dialog__error" data-event-error="start">
            {{ validation.startError }}
          </p>
        </div>
        <div v-if="!form.isPoint" class="event-dialog__field">
          <label class="event-dialog__label" for="event-dialog-end">结束时间</label>
          <input
            id="event-dialog-end"
            v-model="form.endTime"
            class="event-dialog__input"
            data-event-end
            type="time"
          />
          <p v-if="validation.endError" class="event-dialog__error" data-event-error="end">
            {{ validation.endError }}
          </p>
        </div>
      </div>

      <template v-if="event.course">
        <div class="event-dialog__grid">
          <label class="event-dialog__field">地点<input v-model="room" maxlength="200" class="event-dialog__input" /></label>
          <label class="event-dialog__field">教师<input v-model="teacher" maxlength="200" class="event-dialog__input" /></label>
        </div>
        <div class="course-change">
          <input v-model="change" maxlength="1500" class="event-dialog__input" placeholder="例：改到第 5 周周三第 3–4 节" />
          <button class="event-dialog__button" :disabled="!change.trim() || editing || saving" @click="editWithAi">{{ editing ? '生成中' : 'AI 试改' }}</button>
        </div>
        <p class="event-dialog__hint">{{ badWeek ? '请选择本学期第 1–53 周内的日期' : courseHint || 'AI 试改会把当前课次和要求发送给 DeepSeek，保存后才生效。' }}</p>
      </template>
      <p v-if="form.allDay"  class="event-dialog__hint">全天日程没有起止时间，只占当天全天行。</p>
      <p v-if="event.seriesId !== null" class="event-dialog__hint" data-event-series-hint>
        这是重复日程的单次安排；可只跳过这一次，其它日期不受影响。
      </p>

      <section class="event-dialog__linked" data-event-linked-notes>
        <div class="event-dialog__linked-header">
          <h3 class="event-dialog__linked-title">联建便签</h3>
          <button v-if="searchNotes" class="event-dialog__button" type="button" data-link-existing
            :aria-expanded="picking" @click="picking = !picking; noteFormOpen = false; noteNotice = null">
            {{ picking ? '收起选择' : '关联已有便签' }}
          </button>
          <button
            class="event-dialog__button"
            data-linked-note-new
            type="button"
            @click="openNoteForm"
          >
            新建便签
          </button>
        </div>
        <div v-if="picking" class="link-picker">
          <input v-model="query" maxlength="200" class="event-dialog__input" type="search" data-link-query
            aria-label="搜索已有便签" placeholder="搜索未关联的便签或任务" @keydown.enter.prevent />
          <p v-if="fetching" class="event-dialog__hint">查找中…</p>
          <p v-else-if="searchError || !results.length" class="event-dialog__hint">{{ searchError || '没有匹配的未关联便签' }}</p>
          <div v-else class="link-results">
            <button v-for="choice in results" :key="choice.id" type="button" :disabled="linkedNotesSaving"
              :data-link-choice="choice.id" @click="emit('linkNote',choice.id)">
              <small>{{ choice.kind === 'task' ? '任务' : '便签' }}</small>
              <span>{{ noteTitleOf(choice) }}</span><small>{{ choice.originDay }}</small><b>＋</b>
            </button>
          </div>
        </div>
        <p v-if="linkedNotesLoading" class="event-dialog__hint" data-linked-notes-loading>
          正在读取联建便签…
        </p>
        <p v-else-if="linkedNotesError !== null" class="event-dialog__error" data-linked-notes-error>
          {{ linkedNotesError }}
        </p>
        <p v-else-if="linkedNotes.length === 0" class="event-dialog__hint" data-linked-notes-empty>
          可以关联已有便签，或新建一张收入便签框。
        </p>
        <ul v-else class="event-dialog__linked-list" data-linked-note-list>
          <li
            v-for="note in linkedNotes"
            :key="note.id"
            class="event-dialog__linked-item"
            data-linked-note
            :data-linked-note-id="note.id"
            :data-linked-note-kind="note.kind"
          >
            <span class="event-dialog__linked-name">{{ noteTitleOf(note) }}</span>
            <span class="event-dialog__linked-kind">{{ note.kind === 'task' ? '任务 · ' + ({ pending:'未完成', in_progress:'部分完成', done:'已完成', cancelled:'已取消' })[note.status] : '普通便签' }}</span>
            <button
              class="event-dialog__button"
              data-linked-note-unlink
              type="button"
              :disabled="linkedNotesSaving"
              @click="emit('unlinkNote', note.id)"
            >
              解除
            </button>
          </li>
        </ul>
        <p class="event-dialog__hint">解除只会断开关联，保留便签、位置和排期。</p>

        <div v-if="noteFormOpen" class="event-dialog__note-form" data-linked-note-form>
          <div class="event-dialog__grid">
            <label class="event-dialog__field">
              <span class="event-dialog__label">类型</span>
              <select v-model="noteKind" class="event-dialog__input" data-linked-note-kind-select>
                <option value="plain">普通便签</option>
                <option value="task">独立任务</option>
              </select>
            </label>
            <label v-if="noteKind === 'task'" class="event-dialog__field">
              <span class="event-dialog__label">任务标题</span>
              <input
                v-model="noteTitle"
                class="event-dialog__input"
                data-linked-note-title
                type="text"
                maxlength="200"
              />
            </label>
          </div>
          <label class="event-dialog__field">
            <span class="event-dialog__label">正文（可空）</span>
            <textarea
              v-model="noteBody"
              class="event-dialog__input event-dialog__textarea"
              data-linked-note-body
              rows="2"
            ></textarea>
          </label>
          <p v-if="noteError !== null" class="event-dialog__error" data-linked-note-error>
            {{ noteError }}
          </p>
          <div class="event-dialog__confirm-actions">
            <button
              class="event-dialog__button"
              data-linked-note-cancel
              type="button"
              @click="noteFormOpen = false"
            >
              取消
            </button>
            <button
              class="event-dialog__button event-dialog__button--primary"
              data-linked-note-create
              type="button"
              :disabled="!canCreateNote"
              @click="submitLinkedNote"
            >
              新建便签
            </button>
          </div>
        </div>
        <p v-if="noteNotice !== null" class="event-dialog__notice" data-linked-note-notice>
          {{ noteNotice }}
        </p>
      </section>
      <p v-if="error !== null" class="event-dialog__error event-dialog__error--block" data-event-error="save">
        {{ error }}
      </p>

      <div v-if="skipConfirmOpen" class="event-dialog__confirm" data-event-skip-confirm>
        <p class="event-dialog__confirm-text" data-event-skip-confirm-text>
          跳过这一次？本次安排会消失，其它日期不受影响。
        </p>
        <div class="event-dialog__confirm-actions">
          <button class="event-dialog__button" data-event-skip-cancel type="button" @click="skipConfirmOpen = false">
            取消
          </button>
          <button
            class="event-dialog__button event-dialog__button--danger"
            data-event-skip-confirm-yes
            type="button"
            :disabled="saving"
            @click="confirmSkip"
          >
            跳过
          </button>
        </div>
      </div>

      <div v-if="deleteConfirmOpen" class="event-dialog__confirm" data-event-delete-confirm>
        <p class="event-dialog__confirm-text" data-event-delete-confirm-text>
          {{ deleteConfirmText }}
        </p>
        <div class="event-dialog__confirm-actions">
          <button class="event-dialog__button" data-event-delete-cancel type="button" @click="deleteConfirmOpen = false">
            取消
          </button>
          <button
            class="event-dialog__button event-dialog__button--danger"
            data-event-delete-confirm-yes
            type="button"
            :disabled="saving"
            @click="confirmDelete"
          >
            删除
          </button>
        </div>
      </div>

      <footer class="event-dialog__footer">
        <button
          v-if="event.seriesId !== null"
          class="event-dialog__button event-dialog__button--danger"
          data-event-skip
          type="button"
          :disabled="saving"
          @click="skipConfirmOpen = true"
        >
          跳过这一次
        </button>
        <button
          class="event-dialog__button event-dialog__button--danger"
          data-event-delete
          type="button"
          :disabled="saving || linkedNotesLoading"
          @click="deleteConfirmOpen = true"
        >
          删除
        </button>
        <span class="event-dialog__footer-spacer"></span>
        <button class="event-dialog__button" data-event-cancel type="button" @click="emit('cancel')">
          取消
        </button>
        <button
          class="event-dialog__button event-dialog__button--primary"
          data-event-save
          type="button"
          :disabled="!validation.canSave || saving || badWeek || editing"
          @click="submit"
        >
          保存
        </button>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.event-dialog {
  position: fixed;
  inset: 0;
  z-index: 50;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}

.event-dialog__overlay {
  position: absolute;
  inset: 0;
  background: var(--color-overlay);
  backdrop-filter: blur(2px);
}

.event-dialog__panel {
  position: relative;
  width: min(440px, 100%);
  max-height: calc(100vh - 48px);
  overflow-y: auto;
  padding: var(--space-panel);
  border: 1px solid var(--color-glass-border);
  border-radius: var(--radius-panel);
  background: rgba(255, 253, 246, 0.96);
  box-shadow: 0 10px 32px rgba(48, 66, 71, 0.2);
}

.event-dialog__header {
  margin-bottom: var(--space-control);
}

.event-dialog__title {
  margin: 0;
  font-size: var(--text-panel-title);
  font-weight: var(--font-weight-semibold);
}

.event-dialog__field {
  margin-bottom: var(--space-control);
}

.event-dialog__grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--space-control);
}

.event-dialog__field--allday {
  display: flex;
  flex-direction: column;
}

.event-dialog__label-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-control);
}

.event-dialog__label {
  display: block;
  margin-bottom: 4px;
  color: var(--color-muted);
  font-size: var(--text-aux);
}

.event-dialog__counter {
  color: var(--color-muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.event-dialog__input {
  width: 100%;
  min-height: var(--hit-area-min);
  padding: 6px 10px;
  border: 1px solid var(--color-line);
  border-radius: 6px;
  background: var(--color-paper-white);
  color: var(--color-ink);
  font-family: var(--font-sans);
  font-size: var(--text-body);
}

.event-dialog__input:focus {
  border-color: var(--color-accent);
  outline: 1px solid var(--color-accent);
}

.event-dialog__switch {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: var(--hit-area-min);
  color: var(--color-ink);
  font-size: var(--text-body);
}

.event-dialog__linked {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 8px;
  border: 1px solid var(--color-line-soft);
  border-radius: 8px;
  background: rgba(250, 249, 244, 0.7);
}

.event-dialog__linked-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.event-dialog__linked-title {
  margin: 0;
  color: var(--color-ink);
  font-size: var(--text-aux);
  font-weight: var(--font-weight-semibold);
}

.event-dialog__linked-list {
  display: flex;
  flex-direction: column;
  gap: 3px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.event-dialog__linked-item {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 6px;
  border: 1px solid var(--color-line-soft);
  border-radius: 5px;
  background: var(--color-paper-white);
}

.event-dialog__linked-name {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  color: var(--color-ink);
  font-size: var(--text-aux);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.event-dialog__linked-kind {
  flex: none;
  color: var(--color-muted);
  font-size: 10px;
}

.event-dialog__note-form {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-top: 6px;
  border-top: 1px solid var(--color-line-soft);
}

.event-dialog__textarea {
  min-height: 54px;
  resize: vertical;
  font-family: var(--font-sans);
}

.event-dialog__notice {
  margin: 0;
  color: var(--color-accent);
  font-size: var(--text-aux);
}

.event-dialog__hint {
  margin: 0 0 var(--space-control);
  color: var(--color-muted);
  font-size: var(--text-aux);
  line-height: 1.6;
}

.event-dialog__error {
  margin: 4px 0 0;
  color: var(--color-error);
  font-size: var(--text-aux);
  line-height: 1.5;
}

.event-dialog__error--block {
  padding: 6px 8px;
  border: 1px solid rgba(150, 63, 56, 0.4);
  border-radius: 6px;
  background: rgba(255, 247, 246, 0.94);
}

.event-dialog__confirm {
  margin-top: var(--space-control);
  padding: 8px;
  border: 1px solid var(--color-line);
  border-radius: 8px;
  background: rgba(250, 249, 244, 0.85);
}

.event-dialog__confirm-text {
  margin: 0 0 8px;
  font-size: var(--text-aux);
  line-height: 1.6;
}

.event-dialog__confirm-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
}

.event-dialog__footer {
  display: flex;
  align-items: center;
  gap: var(--space-control);
  margin-top: var(--space-panel);
}

.event-dialog__footer-spacer {
  flex: 1;
}

.event-dialog__button {
  min-height: var(--hit-area-min);
  padding: 0 14px;
  border: 1px solid var(--color-line);
  border-radius: 6px;
  background: transparent;
  color: var(--color-ink);
  cursor: pointer;
}

.event-dialog__button:hover:not(:disabled) {
  background: var(--color-hover-fill);
}

.event-dialog__button--primary {
  border-color: var(--color-accent);
  background: var(--color-accent);
  color: #fffdf6;
}

.event-dialog__button--primary:hover:not(:disabled) {
  background: #2d564c;
}

.event-dialog__button--danger {
  border-color: rgba(150, 63, 56, 0.5);
  color: var(--color-error);
}

.event-dialog__button--danger:hover:not(:disabled) {
  background: rgba(150, 63, 56, 0.08);
}

.event-dialog__button:disabled {
  cursor: not-allowed;
  opacity: 0.42;
}
.course-change { display:flex; gap:8px; align-items:center; }
.course-change button { white-space:nowrap; }
.link-picker { padding:10px; background:#edf1ef; border-left:3px solid var(--signal); }
.link-picker input { width:100%; }
.link-results { max-height:155px; overflow:auto; margin-top:5px; }
.link-results button { display:grid; align-items:center; grid-template-columns:auto minmax(0,1fr) auto 18px; gap:8px; text-align:left; width:100%; border:0; padding:8px; background:transparent; color:var(--color-ink); cursor:pointer; }
.link-results span { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.link-results small { opacity:.65; }
.link-results button:hover { background:#222629; color:white; }
.link-results button:hover b { color:var(--signal); }
.event-dialog__linked-header { flex-wrap:wrap; gap:5px; }
</style>
