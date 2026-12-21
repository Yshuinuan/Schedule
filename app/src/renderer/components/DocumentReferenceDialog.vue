<script setup lang="ts">
/** 选择日期后执行某个文档操作（资源库「引用到某日」等）。 */
import { computed, ref } from 'vue'

import { isValidDay } from '../../shared/date'

interface Props {
  title: string
  hint: string
  initialDay: string
  confirmLabel: string
  saving: boolean
  error: string | null
}

const props = defineProps<Props>()

const emit = defineEmits<{
  cancel: []
  confirm: [day: string]
}>()

const day = ref(props.initialDay)
const localError = ref<string | null>(null)
const message = computed(() => localError.value ?? props.error)
const canConfirm = computed(() => !props.saving && isValidDay(day.value))

function confirm(): void {
  if (!canConfirm.value) {
    localError.value = '请选择合法日期'
    return
  }
  localError.value = null
  emit('confirm', day.value)
}
</script>

<template>
  <div class="doc-ref" data-document-reference-dialog>
    <div class="doc-ref__overlay" aria-hidden="true" @click.self.stop="!saving && emit('cancel')"></div>
    <section class="doc-ref__panel" role="dialog" aria-modal="true" aria-labelledby="doc-ref-title">
      <h2 id="doc-ref-title" class="doc-ref__title" data-document-reference-title>{{ title }}</h2>
      <p class="doc-ref__hint">{{ hint }}</p>
      <label class="doc-ref__field">
        <span class="doc-ref__label">日期</span>
        <input v-model="day" class="doc-ref__input" data-document-reference-day type="date" />
      </label>
      <p v-if="message !== null" class="doc-ref__error" data-document-reference-error>
        {{ message }}
      </p>
      <div class="doc-ref__actions">
        <button class="doc-ref__button" data-document-reference-cancel type="button" @click="emit('cancel')">
          取消
        </button>
        <button
          class="doc-ref__button doc-ref__button--primary"
          data-document-reference-confirm
          type="button"
          :disabled="!canConfirm"
          @click="confirm"
        >
          {{ saving ? '处理中…' : confirmLabel }}
        </button>
      </div>
    </section>
  </div>
</template>

<style scoped>
.doc-ref {
  position: fixed;
  inset: 0;
  z-index: 50;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}

.doc-ref__overlay {
  position: absolute;
  inset: 0;
  background: var(--color-overlay);
}

.doc-ref__panel {
  position: relative;
  z-index: 1;
  width: min(380px, 100%);
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 18px;
  border: 1px solid var(--color-line);
  border-radius: 10px;
  background: var(--color-paper-white);
  box-shadow: var(--shadow-dialog);
}

.doc-ref__title {
  margin: 0;
  color: var(--color-ink);
  font-size: var(--text-body);
}

.doc-ref__hint {
  margin: 0;
  color: var(--color-muted);
  font-size: var(--text-aux);
  line-height: 1.5;
}

.doc-ref__field {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.doc-ref__label {
  color: var(--color-muted);
  font-size: var(--text-aux);
}

.doc-ref__input {
  min-height: 32px;
  padding: 5px 8px;
  border: 1px solid var(--color-line);
  border-radius: 6px;
  background: var(--color-paper-white);
  color: var(--color-ink);
  font-family: var(--font-sans);
  font-size: var(--text-body);
}

.doc-ref__error {
  margin: 0;
  color: var(--color-error);
  font-size: var(--text-aux);
}

.doc-ref__actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
}

.doc-ref__button {
  min-height: 30px;
  padding: 4px 10px;
  border: 1px solid var(--color-line);
  border-radius: 6px;
  background: transparent;
  color: var(--color-ink);
  font-family: var(--font-sans);
  font-size: var(--text-aux);
  cursor: pointer;
}

.doc-ref__button--primary {
  border-color: var(--color-accent);
  background: var(--color-accent);
  color: #fffdf6;
}

.doc-ref__button:disabled {
  cursor: not-allowed;
  opacity: 0.45;
}
</style>
