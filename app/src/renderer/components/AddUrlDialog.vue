<script setup lang="ts">
/**
 * 添加网址表单：名称必填；URL 仅 http/https，非法就地给原因。
 * 真正的持久化由 ResourceView 调 store.addUrl（数据层再校验一次）。
 */
import { computed, ref } from 'vue'

interface Props {
  saving: boolean
  error: string | null
}

const props = defineProps<Props>()

const emit = defineEmits<{
  close: []
  submit: [payload: { name: string; url: string }]
}>()

const name = ref('')
const url = ref('')
const localError = ref<string | null>(null)

const urlError = computed(() => {
  const value = url.value.trim()
  if (value === '') return '网址不能为空'
  try {
    const parsed = new URL(value)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '仅支持 http:// 或 https:// 网址'
    }
    return null
  } catch {
    return '网址格式不合法'
  }
})

const canSubmit = computed(
  () => name.value.trim() !== '' && urlError.value === null && !props.saving,
)

function submit(): void {
  if (!canSubmit.value) {
    localError.value = name.value.trim() === '' ? '名称不能为空' : urlError.value
    return
  }
  localError.value = null
  emit('submit', { name: name.value.trim(), url: url.value.trim() })
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault()
    emit('close')
  }
}
</script>

<template>
  <div class="url-dialog" data-add-url-dialog @keydown="onKeydown">
    <div class="url-dialog__overlay" aria-hidden="true" @click.self.stop="!saving && emit('close')"></div>
    <section class="url-dialog__panel" role="dialog" aria-modal="true" aria-labelledby="url-dialog-heading">
      <h2 id="url-dialog-heading" class="url-dialog__title" data-add-url-title>添加网址</h2>
      <label class="url-dialog__field">
        <span class="url-dialog__label">名称</span>
        <input v-model="name" class="url-dialog__input" data-add-url-name type="text" maxlength="200" />
      </label>
      <label class="url-dialog__field">
        <span class="url-dialog__label">网址</span>
        <input
          v-model="url"
          class="url-dialog__input"
          data-add-url-url
          type="url"
          placeholder="https://example.com"
        />
      </label>
      <p v-if="url.trim() !== '' && urlError !== null" class="url-dialog__error" data-add-url-url-error>
        {{ urlError }}
      </p>
      <p v-if="localError !== null" class="url-dialog__error" data-add-url-local-error>
        {{ localError }}
      </p>
      <p v-if="error !== null" class="url-dialog__error" data-add-url-error>{{ error }}</p>
      <footer class="url-dialog__footer">
        <button class="url-dialog__button" data-add-url-cancel type="button" @click="emit('close')">
          取消
        </button>
        <button
          class="url-dialog__button url-dialog__button--primary"
          data-add-url-submit
          type="button"
          :disabled="!canSubmit"
          @click="submit"
        >
          添加
        </button>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.url-dialog {
  position: fixed;
  inset: 0;
  z-index: 55;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}

.url-dialog__overlay {
  position: absolute;
  inset: 0;
  background: var(--color-overlay);
  backdrop-filter: blur(2px);
}

.url-dialog__panel {
  position: relative;
  display: flex;
  width: min(420px, 100%);
  flex-direction: column;
  gap: var(--space-control);
  padding: var(--space-panel);
  border: 1px solid var(--color-glass-border);
  border-radius: var(--radius-panel);
  background: var(--color-paper-white);
  box-shadow: 0 10px 32px rgba(48, 66, 71, 0.2);
}

.url-dialog__title {
  margin: 0 0 4px;
  font-size: var(--text-panel-title);
  font-weight: var(--font-weight-semibold);
}

.url-dialog__field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.url-dialog__label {
  color: var(--color-muted);
  font-size: var(--text-aux);
}

.url-dialog__input {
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

.url-dialog__error {
  margin: 0;
  color: var(--color-error);
  font-size: var(--text-aux);
}

.url-dialog__footer {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-control);
  margin-top: 4px;
}

.url-dialog__button {
  min-height: var(--hit-area-min);
  padding: 0 14px;
  border: 1px solid var(--color-line);
  border-radius: 6px;
  background: transparent;
  color: var(--color-ink);
  cursor: pointer;
}

.url-dialog__button--primary {
  border-color: var(--color-accent);
  background: var(--color-accent);
  color: #fffdf6;
}

.url-dialog__button:disabled {
  cursor: not-allowed;
  opacity: 0.42;
}
</style>
