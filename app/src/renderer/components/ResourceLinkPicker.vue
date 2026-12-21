<script setup lang="ts">
/**
 * 资源关联/解除的目标选择器。
 *
 * 契约缺口：没有“查询某资源关联清单”的命令，所以解除模式只按当前上下文里的一个事项
 * 解除；列表里的总数来自 `linkedItemCount`，不伪造关联项。
 */
import { computed, ref } from 'vue'

import type { ResourceDto } from '../../shared/api'
import type { ResourceTarget } from '../stores/resources'

interface Props {
  mode: 'link' | 'unlink'
  resource: ResourceDto
  targets: ResourceTarget[]
  loading: boolean
  saving: boolean
  error: string | null
}

const props = defineProps<Props>()

const emit = defineEmits<{
  close: []
  confirm: [target: ResourceTarget]
}>()

const search = ref('')
const selectedId = ref<string | null>(null)

const KIND_LABELS: Record<string, string> = {
  task: '任务',
  child: '子任务',
  repeat: '重复任务',
  book: '便签本',
}

const filtered = computed(() => {
  const keyword = search.value.trim().toLowerCase()
  if (keyword === '') return props.targets
  return props.targets.filter(
    (target) =>
      target.name.toLowerCase().includes(keyword) ||
      (target.parentTitle ?? '').toLowerCase().includes(keyword),
  )
})

const groups = computed(() => {
  const order = ['task', 'child', 'repeat', 'book']
  return order
    .map((kind) => ({
      kind,
      label: KIND_LABELS[kind] ?? kind,
      items: filtered.value.filter((target) => target.kind === kind),
    }))
    .filter((group) => group.items.length > 0)
})

const selected = computed(
  () => props.targets.find((target) => target.id === selectedId.value) ?? null,
)
const canConfirm = computed(() => selected.value !== null && !props.saving)

function confirm(): void {
  if (selected.value === null || props.saving) return
  emit('confirm', selected.value)
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault()
    emit('close')
  }
}
</script>

<template>
  <div class="link-picker" data-resource-link-picker @keydown="onKeydown">
    <div class="link-picker__overlay" aria-hidden="true" @click.self.stop="!saving && emit('close')"></div>
    <section class="link-picker__panel" role="dialog" aria-modal="true" aria-labelledby="link-picker-heading">
      <header class="link-picker__header">
        <h2 id="link-picker-heading" class="link-picker__title" data-link-picker-title>
          {{ mode === 'link' ? '关联到…' : '解除关联' }}
        </h2>
        <p class="link-picker__resource">{{ resource.name }}</p>
      </header>

      <p v-if="mode === 'unlink'" class="link-picker__gap" data-unlink-gap-note>
        当前共有 {{ resource.linkedItemCount }} 条关联。契约暂不支持查询关联清单，这里按当前事项解除一条；解除后计数会刷新。
      </p>

      <input
        v-model="search"
        class="link-picker__search"
        data-link-target-search
        type="search"
        placeholder="搜索事项名称…"
      />

      <div class="link-picker__list" data-link-target-list>
        <p v-if="loading" class="link-picker__empty" data-link-targets-loading>正在读取事项…</p>
        <p v-else-if="groups.length === 0" class="link-picker__empty" data-link-targets-empty>
          没有可关联的事项
        </p>
        <div v-for="group in groups" v-else :key="group.kind" class="link-picker__group" data-link-group>
          <p class="link-picker__group-title">{{ group.label }}</p>
          <button
            v-for="target in group.items"
            :key="target.id"
            class="link-picker__target"
            :class="{ 'is-selected': selectedId === target.id }"
            data-link-target
            :data-target-id="target.id"
            :data-target-kind="target.kind"
            type="button"
            @click="selectedId = target.id"
          >
            <span class="link-picker__target-name">{{ target.name }}</span>
            <span v-if="target.parentTitle !== null" class="link-picker__target-parent">
              来自「{{ target.parentTitle }}」
            </span>
          </button>
        </div>
      </div>

      <p v-if="error !== null" class="link-picker__error" data-link-picker-error>{{ error }}</p>

      <footer class="link-picker__footer">
        <button class="link-picker__button" data-link-picker-cancel type="button" @click="emit('close')">
          取消
        </button>
        <button
          class="link-picker__button link-picker__button--primary"
          data-link-picker-confirm
          type="button"
          :disabled="!canConfirm"
          @click="confirm"
        >
          {{ mode === 'link' ? '关联' : '解除' }}
        </button>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.link-picker {
  position: fixed;
  inset: 0;
  z-index: 55;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}

.link-picker__overlay {
  position: absolute;
  inset: 0;
  background: var(--color-overlay);
  backdrop-filter: blur(2px);
}

.link-picker__panel {
  position: relative;
  display: flex;
  width: min(440px, 100%);
  max-height: calc(100vh - 48px);
  flex-direction: column;
  gap: var(--space-control);
  overflow-y: auto;
  padding: var(--space-panel);
  border: 1px solid var(--color-glass-border);
  border-radius: var(--radius-panel);
  background: var(--color-paper-white);
  box-shadow: 0 10px 32px rgba(48, 66, 71, 0.2);
}

.link-picker__title {
  margin: 0;
  font-size: var(--text-panel-title);
  font-weight: var(--font-weight-semibold);
}

.link-picker__resource {
  margin: 4px 0 0;
  overflow: hidden;
  color: var(--color-muted);
  font-size: var(--text-aux);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.link-picker__gap {
  margin: 0;
  padding: 6px 8px;
  border: 1px dashed var(--color-line);
  border-radius: 6px;
  background: rgba(250, 249, 244, 0.9);
  color: var(--color-muted);
  font-size: var(--text-aux);
  line-height: 1.6;
}

.link-picker__search {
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

.link-picker__list {
  max-height: 260px;
  overflow-y: auto;
  padding: 4px;
  border: 1px solid var(--color-line-soft);
  border-radius: 8px;
  background: rgba(250, 249, 244, 0.6);
}

.link-picker__group + .link-picker__group {
  margin-top: 4px;
  padding-top: 4px;
  border-top: 1px solid var(--color-line-soft);
}

.link-picker__group-title {
  margin: 2px 8px;
  color: var(--color-muted);
  font-size: 10.5px;
}

.link-picker__target {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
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

.link-picker__target:hover {
  background: var(--color-hover-fill);
}

.link-picker__target.is-selected {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
}

.link-picker__target-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.link-picker__target-parent {
  flex: 1;
  overflow: hidden;
  color: var(--color-muted);
  font-size: var(--text-aux);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.link-picker__empty {
  margin: 12px 8px;
  color: var(--color-muted);
  font-size: var(--text-aux);
}

.link-picker__error {
  margin: 0;
  color: var(--color-error);
  font-size: var(--text-aux);
}

.link-picker__footer {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-control);
}

.link-picker__button {
  min-height: var(--hit-area-min);
  padding: 0 14px;
  border: 1px solid var(--color-line);
  border-radius: 6px;
  background: transparent;
  color: var(--color-ink);
  cursor: pointer;
}

.link-picker__button--primary {
  border-color: var(--color-accent);
  background: var(--color-accent);
  color: #fffdf6;
}

.link-picker__button:disabled {
  cursor: not-allowed;
  opacity: 0.42;
}
</style>
