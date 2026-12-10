<script setup lang="ts">
/**
 * 中央新建面板（第 5 层）：本轮只允许普通便签。
 * 空正文时创建按钮禁用并说明原因；Esc / 取消关闭后底层板面与工具组状态保持不变。
 */
import { computed, onMounted, ref } from 'vue'

interface Props {
  saving: boolean
}

const props = defineProps<Props>()

const emit = defineEmits<{
  cancel: []
  create: [bodyMd: string]
}>()

const body = ref('')
const textarea = ref<HTMLTextAreaElement | null>(null)

const bodyEmpty = computed(() => body.value.trim() === '')
const canCreate = computed(() => !bodyEmpty.value && !props.saving)

onMounted(() => {
  textarea.value?.focus()
})

function submit(): void {
  if (!canCreate.value) return
  emit('create', body.value)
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
      aria-labelledby="create-dialog-title"
    >
      <header class="create-dialog__header">
        <h2 id="create-dialog-title" class="create-dialog__title">新建普通便签</h2>
        <span class="create-dialog__type">普通便签</span>
      </header>
      <label class="create-dialog__label" for="create-dialog-body">正文</label>
      <textarea
        id="create-dialog-body"
        ref="textarea"
        v-model="body"
        class="create-dialog__input"
        rows="6"
        placeholder="写点什么…（支持 # 标题、**粗体**、*斜体*、- 列表、~~删除线~~）"
      ></textarea>
      <p class="create-dialog__hint" :class="{ 'is-warning': !canCreate && !props.saving }">
        <template v-if="props.saving">正在创建…</template>
        <template v-else-if="bodyEmpty">正文不能为空，填写内容后才能创建。</template>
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
  width: min(440px, 100%);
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

.create-dialog__type {
  margin-left: auto;
  padding: 2px 8px;
  border-radius: 10px;
  background: var(--color-accent-soft);
  color: var(--color-accent);
  font-size: var(--text-aux);
  line-height: 18px;
}

.create-dialog__label {
  display: block;
  margin-bottom: 4px;
  color: var(--color-muted);
  font-size: var(--text-aux);
}

.create-dialog__input {
  width: 100%;
  min-height: 132px;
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

.create-dialog__input:focus {
  border-color: var(--color-accent);
  outline: 1px solid var(--color-accent);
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
