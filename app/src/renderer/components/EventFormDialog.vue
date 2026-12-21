<script setup lang="ts">
/**
 * 固定日程表单（编辑既有日程）：名称 / 日期 / 全天开关 / 起止时分。
 * 保存走 `saveEvent`（带 id + expectedVersion），删除需二次确认。
 * 新建日程走统一「新建」面板的「日程」类型，不在本组件内。
 */
import { computed, ref, watch } from 'vue'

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
  unlinkNote: [itemId: string]
}>()

function initialValues(): EventFormValues {
  return eventFormFromDto(props.event)
}

const form = ref<EventFormValues>(initialValues())
const deleteConfirmOpen = ref(false)
const skipConfirmOpen = ref(false)

/* 联建便签：新建表单（plain 无标题 / task 必填标题）。 */
const noteFormOpen = ref(false)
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
    form.value = initialValues()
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
          编辑日程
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
        <div class="event-dialog__field event-dialog__field--allday">
          <label class="event-dialog__label" for="event-dialog-allday">全天</label>
          <label class="event-dialog__switch">
            <input id="event-dialog-allday" v-model="form.allDay" data-event-allday type="checkbox" />
            <span>{{ form.allDay ? '全天日程' : '定时日程' }}</span>
          </label>
        </div>
      </div>

      <label v-if="!form.allDay"><input v-model="form.isPoint" type="checkbox" /> 时间点（DDL）</label>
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

      <p v-if="form.allDay" class="event-dialog__hint">全天日程没有起止时间，只占当天全天行。</p>
      <p v-if="event.seriesId !== null" class="event-dialog__hint" data-event-series-hint>
        这是重复日程的单次安排；可只跳过这一次，其它日期不受影响。
      </p>

      <section class="event-dialog__linked" data-event-linked-notes>
        <div class="event-dialog__linked-header">
          <h3 class="event-dialog__linked-title">联建便签</h3>
          <button
            class="event-dialog__button"
            data-linked-note-new
            type="button"
            @click="openNoteForm"
          >
            新建便签
          </button>
        </div>
        <p v-if="linkedNotesLoading" class="event-dialog__hint" data-linked-notes-loading>
          正在读取联建便签…
        </p>
        <p v-else-if="linkedNotesError !== null" class="event-dialog__error" data-linked-notes-error>
          {{ linkedNotesError }}
        </p>
        <p v-else-if="linkedNotes.length === 0" class="event-dialog__hint" data-linked-notes-empty>
          还没有联建便签；新建的便签会收入便签框，由你决定放到哪天。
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
            <span class="event-dialog__linked-kind">{{ note.kind === 'task' ? '任务' : '普通便签' }}</span>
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
        <p class="event-dialog__hint">解除只解除关联，便签仍在便签框。</p>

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
          :disabled="!validation.canSave || saving"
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
</style>
