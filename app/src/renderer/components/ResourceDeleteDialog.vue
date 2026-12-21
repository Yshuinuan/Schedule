<script setup lang="ts">
/**
 * 删除资源前的引用清单弹窗。
 * - 有引用：确认删除禁用，逐项「解除」；文档卡引用只列日期（本轮无解除命令）。
 * - REFERENCED 是预期数据：同弹窗展示 conflict 清单，不走通用错误 toast。
 * - 文案不承诺释放磁盘空间（副本由后台回收队列清理）。
 */
import { computed } from 'vue'

import type { ResourceDto, ResourceLinkDto } from '../../shared/api'
import { linkKindLabel, resourceKindLabel } from '../lib/resource'

interface Props {
  resource: ResourceDto
  links: ResourceLinkDto[]
  docCardDays: string[]
  loading: boolean
  saving: boolean
  error: string | null
  conflictMessage: string | null
}

const props = defineProps<Props>()

const emit = defineEmits<{
  close: []
  unlink: [link: ResourceLinkDto]
  confirm: []
}>()

const referenceCount = computed(() => props.links.length + props.docCardDays.length)
const canConfirm = computed(
  () => !props.loading && !props.saving && referenceCount.value === 0,
)
</script>

<template>
  <div class="delete-dialog" data-resource-delete-dialog @keydown.esc="emit('close')">
    <div class="delete-dialog__overlay" aria-hidden="true" @click.self.stop="!saving && emit('close')"></div>
    <section class="delete-dialog__panel" role="dialog" aria-modal="true" aria-labelledby="delete-dialog-heading">
      <header class="delete-dialog__header">
        <h2 id="delete-dialog-heading" class="delete-dialog__title">删除资源</h2>
        <p class="delete-dialog__resource">
          <span data-delete-resource-name>{{ resource.name }}</span>
          <span class="delete-dialog__kind">· {{ resourceKindLabel(resource.kind) }}</span>
        </p>
      </header>

      <p class="delete-dialog__warning" data-delete-file-note>
        只删除库内记录，你的原始文件不会被删除；磁盘副本由后台回收队列清理。
      </p>

      <p v-if="loading" class="delete-dialog__state" data-delete-loading>正在读取引用…</p>

      <p
        v-if="conflictMessage !== null"
        class="delete-dialog__conflict"
        data-delete-conflict-message
      >
        {{ conflictMessage }}
      </p>

      <p class="delete-dialog__count" data-delete-reference-count>
        <template v-if="referenceCount > 0">还有 {{ referenceCount }} 处引用</template>
        <template v-else-if="!loading">没有引用，可以删除</template>
      </p>

      <div v-if="links.length > 0" class="delete-dialog__section" data-delete-links>
        <p class="delete-dialog__section-title">事项引用</p>
        <div
          v-for="link in links"
          :key="`item-${link.itemId}`"
          class="delete-dialog__link"
          data-delete-link
          :data-item-id="link.itemId"
          :data-link-archived="link.archived"
        >
          <div class="delete-dialog__link-main">
            <p class="delete-dialog__link-title">
              {{ link.title }}
              <span class="delete-dialog__link-kind">{{ linkKindLabel(link.kind) }}</span>
              <span
                v-if="link.archived"
                class="delete-dialog__archived"
                data-delete-link-archived
              >
                已归档
              </span>
            </p>
            <p v-if="link.parentTitle !== null" class="delete-dialog__link-sub">
              来自「{{ link.parentTitle }}」
            </p>
            <p v-if="link.cardDays.length > 0" class="delete-dialog__link-days" data-delete-card-days>
              白板：{{ link.cardDays.join('、') }}
            </p>
          </div>
          <button
            class="delete-dialog__button"
            data-delete-unlink
            type="button"
            :disabled="saving"
            @click="emit('unlink', link)"
          >
            解除
          </button>
        </div>
      </div>

      <div v-if="docCardDays.length > 0" class="delete-dialog__section" data-delete-doc-days>
        <p class="delete-dialog__section-title">文档卡引用</p>
        <p class="delete-dialog__doc-days">{{ docCardDays.join('、') }}</p>
        <p class="delete-dialog__link-sub">本轮暂不支持在该清单中移除文档卡引用。</p>
      </div>

      <p v-if="error !== null" class="delete-dialog__error" data-delete-error>{{ error }}</p>

      <footer class="delete-dialog__footer">
        <button class="delete-dialog__button" data-delete-cancel type="button" @click="emit('close')">
          取消
        </button>
        <button
          class="delete-dialog__button delete-dialog__button--danger"
          data-delete-confirm
          type="button"
          :disabled="!canConfirm"
          @click="emit('confirm')"
        >
          确认删除
        </button>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.delete-dialog {
  position: fixed;
  inset: 0;
  z-index: 58;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}

.delete-dialog__overlay {
  position: absolute;
  inset: 0;
  background: var(--color-overlay);
  backdrop-filter: blur(2px);
}

.delete-dialog__panel {
  position: relative;
  display: flex;
  width: min(520px, 100%);
  max-height: calc(100vh - 48px);
  flex-direction: column;
  gap: var(--space-control);
  overflow-y: auto;
  padding: var(--space-panel);
  border: 1px solid var(--color-glass-border);
  border-radius: var(--radius-panel);
  background: var(--color-paper-white);
  box-shadow: 0 12px 36px rgba(48, 66, 71, 0.22);
}

.delete-dialog__title {
  margin: 0;
  font-size: var(--text-panel-title);
  font-weight: var(--font-weight-semibold);
}

.delete-dialog__resource {
  margin: 4px 0 0;
  overflow: hidden;
  color: var(--color-ink);
  font-size: var(--text-body);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.delete-dialog__kind {
  color: var(--color-muted);
  font-size: var(--text-aux);
}

.delete-dialog__warning {
  margin: 0;
  padding: 6px 8px;
  border: 1px solid var(--color-line-soft);
  border-radius: 6px;
  background: rgba(250, 249, 244, 0.9);
  color: var(--color-muted);
  font-size: var(--text-aux);
  line-height: 1.6;
}

.delete-dialog__state,
.delete-dialog__count {
  margin: 0;
  color: var(--color-muted);
  font-size: var(--text-aux);
}

.delete-dialog__conflict {
  margin: 0;
  padding: 6px 8px;
  border: 1px solid rgba(150, 63, 56, 0.45);
  border-radius: 6px;
  background: rgba(255, 247, 246, 0.96);
  color: var(--color-error);
  font-size: var(--text-aux);
  line-height: 1.6;
}

.delete-dialog__section {
  padding: 6px 8px;
  border: 1px solid var(--color-line-soft);
  border-radius: 8px;
  background: rgba(250, 249, 244, 0.7);
}

.delete-dialog__section-title {
  margin: 0 0 4px;
  color: var(--color-muted);
  font-size: 10.5px;
}

.delete-dialog__link {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 5px 0;
  border-top: 1px solid var(--color-line-soft);
}

.delete-dialog__link:first-of-type {
  border-top: none;
}

.delete-dialog__link-main {
  min-width: 0;
  flex: 1;
}

.delete-dialog__link-title {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  overflow: hidden;
  color: var(--color-ink);
  font-size: var(--text-body);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.delete-dialog__link-kind {
  flex: none;
  color: var(--color-muted);
  font-size: var(--text-aux);
}

.delete-dialog__archived {
  flex: none;
  padding: 0 5px;
  border: 1px solid var(--color-line);
  border-radius: 4px;
  color: var(--color-muted);
  font-size: 10px;
}

.delete-dialog__link-sub,
.delete-dialog__link-days,
.delete-dialog__doc-days {
  margin: 2px 0 0;
  color: var(--color-muted);
  font-size: var(--text-aux);
  line-height: 1.5;
}

.delete-dialog__error {
  margin: 0;
  color: var(--color-error);
  font-size: var(--text-aux);
  line-height: 1.5;
}

.delete-dialog__footer {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-control);
  margin-top: 4px;
}

.delete-dialog__button {
  min-height: var(--hit-area-min);
  padding: 0 12px;
  border: 1px solid var(--color-line);
  border-radius: 6px;
  background: transparent;
  color: var(--color-ink);
  font-size: var(--text-aux);
  cursor: pointer;
}

.delete-dialog__button--danger {
  border-color: rgba(150, 63, 56, 0.5);
  color: var(--color-error);
}

.delete-dialog__button--danger:hover:not(:disabled) {
  background: rgba(150, 63, 56, 0.08);
}

.delete-dialog__button:disabled {
  cursor: not-allowed;
  opacity: 0.42;
}
</style>
