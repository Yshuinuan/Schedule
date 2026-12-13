<script setup lang="ts">
/** AI 长期记忆抽屉：列表/新增/编辑/删除/清空（条数二次确认）+ 候选「记住/跳过」。 */
import { computed, ref } from 'vue'

import type { MemoryCandidateDto, MemoryDto } from '../../shared/api'
import { memoryClearConfirmText } from '../lib/ai'

interface Props {
  memories: MemoryDto[]
  candidates: MemoryCandidateDto[]
  busy: boolean
  error: string | null
}

const props = defineProps<Props>()

const emit = defineEmits<{
  close: []
  add: [payload: { text: string; topic: string }]
  update: [payload: { id: string; text: string }]
  remove: [id: string]
  clear: []
  confirmCandidate: [id: string]
  skipCandidate: [id: string]
}>()

const addText = ref('')
const addTopic = ref('')
const addError = ref<string | null>(null)
const editingId = ref<string | null>(null)
const editingText = ref('')
const clearConfirm = ref(false)

const clearText = computed(() => memoryClearConfirmText(props.memories.length))

function submitAdd(): void {
  if (addText.value.trim() === '') {
    addError.value = '记忆内容不能为空'
    return
  }
  addError.value = null
  emit('add', { text: addText.value.trim(), topic: addTopic.value.trim() })
  addText.value = ''
  addTopic.value = ''
}

function beginEdit(memory: MemoryDto): void {
  editingId.value = memory.id
  editingText.value = memory.text
}

function saveEdit(): void {
  const id = editingId.value
  if (id === null) return
  if (editingText.value.trim() === '') {
    addError.value = '记忆内容不能为空'
    return
  }
  addError.value = null
  emit('update', { id, text: editingText.value.trim() })
  editingId.value = null
  editingText.value = ''
}

function cancelEdit(): void {
  editingId.value = null
  editingText.value = ''
}

function remove(id: string): void {
  emit('remove', id)
  if (editingId.value === id) cancelEdit()
}

function requestClear(): void {
  clearConfirm.value = true
}

function confirmClear(): void {
  clearConfirm.value = false
  emit('clear')
}
</script>

<template>
  <section class="ai-memory" data-ai-memory>
    <header class="ai-memory__header">
      <div>
        <h3 class="ai-memory__title">长期记忆</h3>
        <p class="ai-memory__count">{{ memories.length }} 条</p>
      </div>
      <button class="ai-memory__close" data-ai-memory-close type="button" @click="emit('close')">
        返回
      </button>
    </header>

    <div class="ai-memory__body">
      <p v-if="error !== null" class="ai-memory__error" data-ai-memory-error>{{ error }}</p>

      <div class="ai-memory__add">
        <textarea
          v-model="addText"
          class="ai-memory__input"
          data-ai-memory-add-text
          rows="2"
          placeholder="记一条偏好或习惯…"
        ></textarea>
        <div class="ai-memory__add-row">
          <input
            v-model="addTopic"
            class="ai-memory__topic"
            data-ai-memory-add-topic
            type="text"
            placeholder="主题（可空）"
          />
          <button
            class="ai-memory__button ai-memory__button--primary"
            data-ai-memory-add
            type="button"
            :disabled="busy"
            @click="submitAdd"
          >
            添加
          </button>
        </div>
        <p v-if="addError !== null" class="ai-memory__error" data-ai-memory-add-error>
          {{ addError }}
        </p>
      </div>

      <p v-if="memories.length === 0" class="ai-memory__empty" data-ai-memory-empty>
        还没有长期记忆；可以在对话中确认建议，或在上方手动添加。
      </p>
      <ul v-else class="ai-memory__list">
        <li
          v-for="memory in memories"
          :key="memory.id"
          class="ai-memory__item"
          data-ai-memory-item
          :data-memory-id="memory.id"
        >
          <template v-if="editingId === memory.id">
            <textarea
              v-model="editingText"
              class="ai-memory__input"
              data-ai-memory-edit-text
              rows="2"
            ></textarea>
            <div class="ai-memory__item-actions">
              <button
                class="ai-memory__button"
                data-ai-memory-edit-cancel
                type="button"
                @click="cancelEdit"
              >
                取消
              </button>
              <button
                class="ai-memory__button ai-memory__button--primary"
                data-ai-memory-edit-save
                type="button"
                :disabled="busy"
                @click="saveEdit"
              >
                保存
              </button>
            </div>
          </template>
          <template v-else>
            <p class="ai-memory__text" data-ai-memory-text>{{ memory.text }}</p>
            <p v-if="memory.topic !== ''" class="ai-memory__topic-label">主题：{{ memory.topic }}</p>
            <div class="ai-memory__item-actions">
              <button
                class="ai-memory__button"
                data-ai-memory-edit
                type="button"
                @click="beginEdit(memory)"
              >
                编辑
              </button>
              <button
                class="ai-memory__button"
                data-ai-memory-remove
                type="button"
                :disabled="busy"
                @click="remove(memory.id)"
              >
                删除
              </button>
            </div>
          </template>
        </li>
      </ul>

      <div v-if="candidates.length > 0" class="ai-memory__candidates">
        <p class="ai-memory__section-title">候选建议</p>
        <div
          v-for="candidate in candidates"
          :key="candidate.id"
          class="ai-candidate"
          data-ai-candidate
          :data-candidate-id="candidate.id"
        >
          <p class="ai-candidate__summary" data-ai-candidate-summary>{{ candidate.summary }}</p>
          <p class="ai-candidate__meta">
            主题：{{ candidate.topic }} · 出现 {{ candidate.observationCount }} 次
          </p>
          <div class="ai-candidate__actions">
            <button
              class="ai-memory__button"
              data-ai-candidate-skip
              type="button"
              :disabled="busy"
              @click="emit('skipCandidate', candidate.id)"
            >
              跳过
            </button>
            <button
              class="ai-memory__button ai-memory__button--primary"
              data-ai-candidate-remember
              type="button"
              :disabled="busy"
              @click="emit('confirmCandidate', candidate.id)"
            >
              记住
            </button>
          </div>
        </div>
      </div>

      <div v-if="clearConfirm" class="ai-memory__clear-confirm" data-ai-memory-clear-confirm>
        <p>{{ clearText }}</p>
        <div class="ai-memory__item-actions">
          <button
            class="ai-memory__button"
            data-ai-memory-clear-cancel
            type="button"
            @click="clearConfirm = false"
          >
            取消
          </button>
          <button
            class="ai-memory__button ai-memory__button--danger"
            data-ai-memory-clear-confirm-button
            type="button"
            :disabled="busy"
            @click="confirmClear"
          >
            确认清空
          </button>
        </div>
      </div>
      <button
        v-if="memories.length > 0 && !clearConfirm"
        class="ai-memory__clear"
        data-ai-memory-clear
        type="button"
        :disabled="busy"
        @click="requestClear"
      >
        清空全部记忆（{{ memories.length }} 条）
      </button>
    </div>
  </section>
</template>

<style scoped>
.ai-memory {
  position: absolute;
  inset: 0;
  z-index: 2;
  display: flex;
  flex-direction: column;
  background: var(--color-paper-white);
  border-radius: inherit;
}

.ai-memory__header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
  padding: 12px 14px;
  border-bottom: 1px solid var(--color-line-soft);
}

.ai-memory__title {
  margin: 0;
  color: var(--color-ink);
  font-size: var(--text-panel-title);
  font-weight: var(--font-weight-semibold);
}

.ai-memory__count {
  margin: 2px 0 0;
  color: var(--color-muted);
  font-size: 10.5px;
}

.ai-memory__close {
  min-height: 28px;
  padding: 0 8px;
  border: 1px solid var(--color-line);
  border-radius: 5px;
  background: transparent;
  color: var(--color-ink);
  font-size: var(--text-aux);
  cursor: pointer;
}

.ai-memory__body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 12px 14px;
}

.ai-memory__error {
  margin: 0 0 8px;
  color: var(--color-error);
  font-size: 10.5px;
}

.ai-memory__add {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-bottom: 12px;
  padding: 8px;
  border: 1px solid var(--color-line-soft);
  border-radius: 6px;
  background: rgba(250, 249, 244, 0.7);
}

.ai-memory__input {
  width: 100%;
  padding: 6px 8px;
  border: 1px solid var(--color-line);
  border-radius: 5px;
  background: var(--color-paper-white);
  color: var(--color-ink);
  font-family: var(--font-sans);
  font-size: 12px;
  line-height: 1.5;
  resize: vertical;
}

.ai-memory__add-row {
  display: flex;
  gap: 6px;
}

.ai-memory__topic {
  min-width: 0;
  flex: 1;
  height: 28px;
  padding: 0 8px;
  border: 1px solid var(--color-line);
  border-radius: 5px;
  background: var(--color-paper-white);
  color: var(--color-ink);
  font-size: 12px;
}

.ai-memory__button {
  min-height: 28px;
  padding: 0 9px;
  border: 1px solid var(--color-line);
  border-radius: 5px;
  background: transparent;
  color: var(--color-ink);
  font-size: 10.5px;
  cursor: pointer;
}

.ai-memory__button--primary {
  border-color: var(--color-accent);
  background: var(--color-accent);
  color: #fffdf6;
}

.ai-memory__button--danger {
  border-color: rgba(150, 63, 56, 0.45);
  color: var(--color-error);
}

.ai-memory__button:disabled {
  cursor: not-allowed;
  opacity: 0.4;
}

.ai-memory__empty {
  margin: 8px 0;
  color: var(--color-muted);
  font-size: 12px;
  line-height: 1.6;
}

.ai-memory__list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.ai-memory__item {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px;
  border: 1px solid var(--color-line-soft);
  border-radius: 6px;
}

.ai-memory__text {
  margin: 0;
  color: var(--color-ink);
  font-size: 12px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}

.ai-memory__topic-label {
  margin: 0;
  color: var(--color-muted);
  font-size: 10px;
}

.ai-memory__item-actions {
  display: flex;
  justify-content: flex-end;
  gap: 4px;
}

.ai-memory__candidates {
  margin-top: 12px;
}

.ai-memory__section-title {
  margin: 0 0 5px;
  color: var(--color-muted);
  font-size: 10.5px;
}

.ai-candidate {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 8px;
  border: 1px dashed var(--color-line);
  border-radius: 6px;
  background: rgba(250, 249, 244, 0.65);
}

.ai-candidate + .ai-candidate {
  margin-top: 6px;
}

.ai-candidate__summary {
  margin: 0;
  color: var(--color-ink);
  font-size: 12px;
  line-height: 1.5;
}

.ai-candidate__meta {
  margin: 0;
  color: var(--color-muted);
  font-size: 10px;
}

.ai-candidate__actions {
  display: flex;
  justify-content: flex-end;
  gap: 4px;
}

.ai-memory__clear-confirm {
  margin-top: 12px;
  padding: 8px;
  border: 1px solid rgba(150, 63, 56, 0.4);
  border-radius: 6px;
  background: rgba(255, 247, 246, 0.9);
  color: var(--color-error);
  font-size: 10.5px;
  line-height: 1.6;
}

.ai-memory__clear-confirm p {
  margin: 0 0 6px;
}

.ai-memory__clear {
  width: 100%;
  min-height: 30px;
  margin-top: 12px;
  border: 1px solid var(--color-line);
  border-radius: 5px;
  background: transparent;
  color: var(--color-muted);
  font-size: 10.5px;
  cursor: pointer;
}
</style>
