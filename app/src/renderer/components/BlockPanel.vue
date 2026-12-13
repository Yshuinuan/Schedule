<script setup lang="ts">
/**
 * 点击弹性块打开的小面板：任务标题、完整时段、「删除这一段」（二次确认）。
 * 删除的是整个块（跨日时两天分段一起消失），任务与投入保留。
 */
import { computed, ref } from 'vue'

import type { PlanBlockDto } from '../../shared/api'

interface Props {
  block: PlanBlockDto
  title: string
  saving: boolean
  error: string | null
}

const props = defineProps<Props>()

const emit = defineEmits<{
  close: []
  delete: []
  openItem: [itemId: string]
}>()

const confirmOpen = ref(false)

const timeText = computed(() => {
  const start = props.block.startLocal
  const end = props.block.endLocal
  if (start.slice(0, 10) === end.slice(0, 10)) {
    return `${start.slice(5, 10)} ${start.slice(11, 16)} – ${end.slice(11, 16)}`
  }
  return `${start.slice(5, 10)} ${start.slice(11, 16)} – ${end.slice(5, 10)} ${end.slice(11, 16)}`
})

const crossDay = computed(() => props.block.startLocal.slice(0, 10) !== props.block.endLocal.slice(0, 10))

function confirmDelete(): void {
  if (props.saving) return
  confirmOpen.value = false
  emit('delete')
}
</script>

<template>
  <aside class="block-panel" data-block-panel @keydown.esc="emit('close')">
    <header class="block-panel__header">
      <p class="block-panel__title" data-block-panel-title>{{ title }}</p>
      <button class="block-panel__close" data-block-panel-close type="button" aria-label="关闭" @click="emit('close')">
        ×
      </button>
    </header>
    <p class="block-panel__time" data-block-panel-time>{{ timeText }}</p>
    <p v-if="crossDay" class="block-panel__cross-day">跨日时间块，按天分段显示</p>
    <p class="block-panel__note" data-block-panel-note>块只改计划，不改任务内容与完成状态。</p>

    <div v-if="confirmOpen" class="block-panel__confirm" data-block-delete-confirm>
      <p class="block-panel__confirm-text" data-block-delete-confirm-text>
        确定删除这一段吗？跨日分段会一起删除，任务本身与投入不会删除。
      </p>
      <div class="block-panel__confirm-actions">
        <button class="block-panel__button" data-block-delete-cancel type="button" @click="confirmOpen = false">
          取消
        </button>
        <button
          class="block-panel__button block-panel__button--danger"
          data-block-delete-confirm-yes
          type="button"
          :disabled="saving"
          @click="confirmDelete"
        >
          删除
        </button>
      </div>
    </div>

    <p v-if="error !== null" class="block-panel__error" data-block-panel-error>{{ error }}</p>

    <footer class="block-panel__footer">
      <button
        class="block-panel__button"
        data-block-open-task
        type="button"
        @click="emit('openItem', block.itemId)"
      >
        查看原任务
      </button>
      <button
        class="block-panel__button block-panel__button--danger"
        data-block-delete
        type="button"
        :disabled="saving"
        @click="confirmOpen = true"
      >
        删除这一段
      </button>
    </footer>
  </aside>
</template>

<style scoped>
.block-panel {
  position: absolute;
  right: 16px;
  bottom: 72px;
  z-index: 45;
  width: min(300px, calc(100% - 32px));
  padding: var(--space-control) var(--space-panel);
  border: 1px solid var(--color-glass-border);
  border-radius: var(--radius-panel);
  background: var(--color-glass-fill);
  box-shadow: var(--shadow-panel);
  backdrop-filter: blur(6px);
}

.block-panel__header {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}

.block-panel__title {
  margin: 0;
  overflow: hidden;
  font-size: var(--text-panel-title);
  font-weight: var(--font-weight-semibold);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.block-panel__close {
  flex: none;
  width: 26px;
  height: 26px;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--color-muted);
  font-size: 18px;
  line-height: 1;
  cursor: pointer;
}

.block-panel__close:hover {
  background: var(--color-hover-fill);
}

.block-panel__time {
  margin: 6px 0 0;
  color: var(--color-ink);
  font-size: var(--text-body);
  font-variant-numeric: tabular-nums;
}

.block-panel__cross-day {
  margin: 4px 0 0;
  color: var(--color-muted);
  font-size: var(--text-aux);
}

.block-panel__confirm {
  margin-top: var(--space-control);
  padding: 8px;
  border: 1px solid var(--color-line);
  border-radius: 8px;
  background: rgba(250, 249, 244, 0.9);
}

.block-panel__confirm-text {
  margin: 0 0 8px;
  font-size: var(--text-aux);
  line-height: 1.6;
}

.block-panel__confirm-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
}

.block-panel__error {
  margin: 8px 0 0;
  color: var(--color-error);
  font-size: var(--text-aux);
  line-height: 1.5;
}

.block-panel__footer {
  display: flex;
  justify-content: space-between;
  gap: 6px;
  margin-top: var(--space-control);
}

.block-panel__note {
  margin: 4px 0 0;
  color: var(--color-muted);
  font-size: 10.5px;
  line-height: 1.5;
}

.block-panel__button {
  min-height: 32px;
  padding: 0 12px;
  border: 1px solid var(--color-line);
  border-radius: 6px;
  background: transparent;
  color: var(--color-ink);
  font-size: var(--text-aux);
  cursor: pointer;
}

.block-panel__button--danger {
  border-color: rgba(150, 63, 56, 0.5);
  color: var(--color-error);
}

.block-panel__button--danger:hover:not(:disabled) {
  background: rgba(150, 63, 56, 0.08);
}

.block-panel__button:disabled {
  cursor: not-allowed;
  opacity: 0.42;
}
</style>
