<script setup lang="ts">
/**
 * 拖选后的任务选择对话框：先确认时段，再选任务。
 * - 时段初值来自拖选（已吸附 15 分钟），但这里可精确到分钟（例如 08:30–10:05）；
 * - 只列可排期类型 task / child / repeat，可按标题搜索；
 * - 确认后由日历 store 调 `block.save`（冲突不阻止保存）。
 */
import { computed, ref, watch } from 'vue'

import type { SchedulableItemDto } from '../../shared/api'
import { diffLocalMinutes } from '../lib/calendar'

interface Props {
  selection: { startLocal: string; endLocal: string }
  candidates: SchedulableItemDto[]
  loadingCandidates: boolean
  saving: boolean
  error: string | null
}

const props = defineProps<Props>()

const emit = defineEmits<{
  cancel: []
  confirm: [payload: { itemId: string; startLocal: string; endLocal: string }]
}>()

const TYPE_LABELS: Record<string, string> = {
  task: '任务',
  child: '子任务',
  repeat: '重复任务',
}

const search = ref('')
const selectedId = ref<string | null>(null)
const startLocal = ref(props.selection.startLocal)
const endLocal = ref(props.selection.endLocal)

watch(
  () => props.selection,
  (selection) => {
    startLocal.value = selection.startLocal
    endLocal.value = selection.endLocal
    selectedId.value = null
    search.value = ''
  },
)

const filtered = computed(() => {
  const keyword = search.value.trim().toLowerCase()
  if (keyword === '') return props.candidates
  return props.candidates.filter(
    (item) =>
      item.title.toLowerCase().includes(keyword) ||
      (item.parentTitle ?? '').toLowerCase().includes(keyword),
  )
})

/** 按 kind 分组（任务 → 子任务 → 重复任务），只显示非空组。 */
const groups = computed(() => {
  const order: Array<{ kind: SchedulableItemDto['kind']; label: string }> = [
    { kind: 'task', label: '任务' },
    { kind: 'child', label: '子任务' },
    { kind: 'repeat', label: '重复任务' },
  ]
  return order
    .map((group) => ({
      ...group,
      items: filtered.value.filter((item) => item.kind === group.kind),
    }))
    .filter((group) => group.items.length > 0)
})

const selected = computed(
  () => props.candidates.find((item) => item.id === selectedId.value) ?? null,
)
const duration = computed(() => {
  if (startLocal.value === '' || endLocal.value === '') return null
  return diffLocalMinutes(startLocal.value, endLocal.value)
})
const timeError = computed(() => {
  if (startLocal.value === '' || endLocal.value === '') return '开始与结束时间都要填写'
  if (duration.value === null) return null
  return duration.value > 0 ? null : '结束时间必须晚于开始时间'
})
const canConfirm = computed(
  () => selected.value !== null && timeError.value === null && !props.saving,
)

function confirm(): void {
  if (!canConfirm.value || selected.value === null) return
  emit('confirm', {
    itemId: selected.value.id,
    startLocal: startLocal.value,
    endLocal: endLocal.value,
  })
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault()
    emit('cancel')
  }
}
</script>

<template>
  <div class="picker" data-block-picker @keydown="onKeydown">
    <div class="picker__overlay" aria-hidden="true" @click.self.stop="!saving && emit('cancel')"></div>
    <section class="picker__panel" role="dialog" aria-modal="true" aria-labelledby="block-picker-heading">
      <header class="picker__header">
        <h2 id="block-picker-heading" class="picker__title" data-block-picker-title>安排时间块</h2>
        <p class="picker__hint">拖动已吸附到 15 分钟；这里可精确到分钟。</p>
      </header>

      <div class="picker__times">
        <label class="picker__field">
          <span class="picker__label">开始</span>
          <input v-model="startLocal" class="picker__input" data-block-start type="datetime-local" />
        </label>
        <label class="picker__field">
          <span class="picker__label">结束</span>
          <input v-model="endLocal" class="picker__input" data-block-end type="datetime-local" />
        </label>
      </div>
      <p v-if="timeError !== null" class="picker__error" data-block-error="time">{{ timeError }}</p>
      <p v-else-if="duration !== null" class="picker__duration" data-block-duration>
        共 {{ duration }} 分钟
      </p>

      <label class="picker__field">
        <span class="picker__label">选择任务</span>
        <input
          v-model="search"
          class="picker__input"
          data-block-search
          type="search"
          placeholder="搜索任务标题…"
        />
      </label>

      <div class="picker__list" data-block-candidate-list>
        <p v-if="loadingCandidates" class="picker__empty" data-block-candidates-loading>
          正在读取任务…
        </p>
        <p v-else-if="filtered.length === 0" class="picker__empty" data-block-candidates-empty>
          没有可排期的任务（只列任务、子任务、重复任务）
        </p>
        <template v-else>
          <div
            v-for="group in groups"
            :key="group.kind"
            class="picker__group"
            data-block-group
            :data-group-kind="group.kind"
          >
            <p class="picker__group-title" data-block-group-title>{{ group.label }}</p>
            <button
              v-for="item in group.items"
              :key="item.id"
              class="picker__candidate"
              :class="{ 'is-selected': selectedId === item.id }"
              data-block-candidate
              :data-item-id="item.id"
              :data-item-kind="item.kind"
              type="button"
              @click="selectedId = item.id"
            >
              <span class="picker__candidate-title">{{ item.title }}</span>
              <span v-if="item.parentTitle !== null" class="picker__candidate-parent" data-candidate-parent>
                来自「{{ item.parentTitle }}」
              </span>
              <span class="picker__candidate-kind">{{ TYPE_LABELS[item.kind] ?? item.kind }}</span>
            </button>
          </div>
        </template>
      </div>

      <p v-if="error !== null" class="picker__error" data-block-error="save">{{ error }}</p>

      <footer class="picker__footer">
        <button class="picker__button" data-block-cancel type="button" @click="emit('cancel')">
          取消
        </button>
        <button
          class="picker__button picker__button--primary"
          data-block-confirm
          type="button"
          :disabled="!canConfirm"
          @click="confirm"
        >
          保存时间块
        </button>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.picker {
  position: fixed;
  inset: 0;
  z-index: 50;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}

.picker__overlay {
  position: absolute;
  inset: 0;
  background: var(--color-overlay);
  backdrop-filter: blur(2px);
}

.picker__panel {
  position: relative;
  display: flex;
  width: min(460px, 100%);
  max-height: calc(100vh - 48px);
  flex-direction: column;
  gap: var(--space-control);
  overflow-y: auto;
  padding: var(--space-panel);
  border: 1px solid var(--color-glass-border);
  border-radius: var(--radius-panel);
  background: rgba(255, 253, 246, 0.97);
  box-shadow: 0 10px 32px rgba(48, 66, 71, 0.2);
}

.picker__title {
  margin: 0;
  font-size: var(--text-panel-title);
  font-weight: var(--font-weight-semibold);
}

.picker__hint {
  margin: 4px 0 0;
  color: var(--color-muted);
  font-size: var(--text-aux);
}

.picker__times {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--space-control);
}

.picker__field {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 4px;
}

.picker__label {
  color: var(--color-muted);
  font-size: var(--text-aux);
}

.picker__input {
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

.picker__duration {
  margin: 0;
  color: var(--color-muted);
  font-size: var(--text-aux);
}

.picker__list {
  display: flex;
  min-height: 88px;
  max-height: 240px;
  flex-direction: column;
  gap: 2px;
  overflow-y: auto;
  padding: 4px;
  border: 1px solid var(--color-line-soft);
  border-radius: 8px;
  background: rgba(250, 249, 244, 0.6);
}

.picker__candidate {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 32px;
  padding: 0 8px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--color-ink);
  font-size: var(--text-body);
  text-align: left;
  cursor: pointer;
}

.picker__group + .picker__group {
  margin-top: 4px;
  padding-top: 4px;
  border-top: 1px solid var(--color-line-soft);
}

.picker__group-title {
  margin: 2px 8px 2px;
  color: var(--color-muted);
  font-size: 10.5px;
  letter-spacing: 0.4px;
}

.picker__candidate-parent {
  flex: 1;
  overflow: hidden;
  color: var(--color-muted);
  font-size: var(--text-aux);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.picker__candidate:hover {
  background: var(--color-hover-fill);
}

.picker__candidate.is-selected {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
}

.picker__candidate-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.picker__candidate-kind {
  flex: none;
  color: var(--color-muted);
  font-size: var(--text-aux);
}

.picker__empty {
  margin: 12px 8px;
  color: var(--color-muted);
  font-size: var(--text-aux);
  line-height: 1.6;
}

.picker__error {
  margin: 0;
  color: var(--color-error);
  font-size: var(--text-aux);
  line-height: 1.6;
}

.picker__footer {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-control);
}

.picker__button {
  min-height: var(--hit-area-min);
  padding: 0 14px;
  border: 1px solid var(--color-line);
  border-radius: 6px;
  background: transparent;
  color: var(--color-ink);
  cursor: pointer;
}

.picker__button--primary {
  border-color: var(--color-accent);
  background: var(--color-accent);
  color: #fffdf6;
}

.picker__button:disabled {
  cursor: not-allowed;
  opacity: 0.42;
}
</style>
