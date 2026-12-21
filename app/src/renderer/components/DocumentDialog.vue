<script setup lang="ts">
/**
 * Markdown 全文窗（视觉 09 节）：标题 + 编辑/预览切换 + 保存/关闭/存入资源库。
 * STALE_VERSION 时不丢用户输入，由父级刷新版本后在这里给「覆盖保存 / 放弃我的修改」。
 */
import { computed, ref, watch } from 'vue'

import type { DocumentDto, DocumentRevisionDto } from '../../shared/api'
import { renderMarkdown } from '../lib/markdown'

interface Props {
  document: DocumentDto
  revisions: DocumentRevisionDto[]
  readonly: boolean
  readonlyReason: string
  saving: boolean
  error: string | null
  stale: boolean
  hint: string | null
  resetToken: number
}

const props = defineProps<Props>()

const emit = defineEmits<{
  close: []
  save: [payload: { title: string; bodyMd: string }]
  overwrite: [payload: { title: string; bodyMd: string }]
  discard: []
  archive: []
}>()

const title = ref(props.document.title)
const bodyMd = ref(props.document.bodyMd)
const mode = ref<'edit' | 'preview'>(props.readonly ? 'preview' : 'edit')

function fromDocument(): void {
  title.value = props.document.title
  bodyMd.value = props.document.bodyMd
  mode.value = props.readonly ? 'preview' : 'edit'
}

watch(() => props.document.id, fromDocument)
watch(() => props.resetToken, fromDocument)

const previewHtml = computed(() => renderMarkdown(bodyMd.value))
const bodyEmpty = computed(() => bodyMd.value.trim() === '')
const wordCount = computed(() => bodyMd.value.replace(/\s+/g, '').length)
const archived = computed(() => props.document.archived)

function submit(): void {
  if (props.readonly || props.saving) return
  emit('save', { title: title.value.trim(), bodyMd: bodyMd.value })
}

function overwrite(): void {
  if (props.saving) return
  emit('overwrite', { title: title.value.trim(), bodyMd: bodyMd.value })
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault()
    emit('close')
  }
}
</script>

<template>
  <div class="doc-dialog" data-doc-dialog @keydown="onKeydown">
    <div class="doc-dialog__overlay" aria-hidden="true" @click.self.stop="!saving && emit('close')"></div>
    <section class="doc-dialog__panel" role="dialog" aria-modal="true" aria-labelledby="doc-dialog-heading">
      <header class="doc-dialog__header">
        <input
          v-if="!readonly"
          v-model="title"
          class="doc-dialog__title-input"
          data-doc-dialog-title
          type="text"
          maxlength="200"
          placeholder="未命名文档"
          aria-label="文档标题"
        />
        <h2 v-else id="doc-dialog-heading" class="doc-dialog__title" data-doc-dialog-title>
          {{ document.title.trim() === '' ? '未命名文档' : document.title }}
        </h2>
        <div class="doc-dialog__meta">
          <span v-if="archived" class="doc-dialog__archived" data-doc-dialog-archived>已归档</span>
          <span data-doc-dialog-version>v{{ document.version }}</span>
          <span data-doc-dialog-count>{{ wordCount }} 字</span>
          <div class="doc-dialog__modes" role="group" aria-label="编辑或预览">
            <button
              class="doc-dialog__mode"
              :class="{ 'is-active': mode === 'edit' }"
              data-doc-mode="edit"
              type="button"
              :disabled="readonly"
              @click="mode = 'edit'"
            >
              编辑
            </button>
            <button
              class="doc-dialog__mode"
              :class="{ 'is-active': mode === 'preview' }"
              data-doc-mode="preview"
              type="button"
              @click="mode = 'preview'"
            >
              预览
            </button>
          </div>
        </div>
      </header>

      <p v-if="readonly" class="doc-dialog__readonly" data-doc-readonly-reason>
        只读预览：{{ readonlyReason }}
      </p>
      <p v-if="hint !== null" class="doc-dialog__hint" data-doc-dialog-hint>{{ hint }}</p>

      <div class="doc-dialog__content">
        <textarea
          v-if="mode === 'edit' && !readonly"
          v-model="bodyMd"
          class="doc-dialog__editor"
          data-doc-dialog-body
          spellcheck="false"
          placeholder="# 标题&#10;&#10;正文支持 Markdown…"
        ></textarea>
        <div v-else class="doc-dialog__preview" data-doc-dialog-preview>
          <p v-if="bodyEmpty" class="doc-dialog__empty">（空白文档）</p>
          <div v-else class="doc-dialog__markdown" v-html="previewHtml"></div>
        </div>
      </div>

      <div v-if="stale" class="doc-dialog__stale" data-doc-stale>
        <p class="doc-dialog__stale-title" data-doc-stale-text>
          这篇文档已在别处更新，已刷新
        </p>
        <p class="doc-dialog__stale-hint">你的修改还在这里：可覆盖保存，或放弃本地修改使用最新版本。</p>
        <div class="doc-dialog__stale-actions">
          <button
            class="doc-dialog__button"
            data-doc-discard
            type="button"
            :disabled="saving"
            @click="emit('discard')"
          >
            放弃我的修改
          </button>
          <button
            class="doc-dialog__button doc-dialog__button--primary"
            data-doc-overwrite
            type="button"
            :disabled="saving"
            @click="overwrite"
          >
            覆盖保存
          </button>
        </div>
      </div>

      <p v-if="error !== null" class="doc-dialog__error" data-doc-dialog-error>{{ error }}</p>

      <footer class="doc-dialog__footer">
        <div class="doc-dialog__footer-left">
          <button
            v-if="!archived && !readonly"
            class="doc-dialog__button"
            data-doc-dialog-archive
            type="button"
            :disabled="saving"
            @click="emit('archive')"
          >
            存入资源库
          </button>
          <span v-if="revisions.length > 0" class="doc-dialog__revisions" data-doc-revision-count>
            历史版本 {{ revisions.length }}
          </span>
        </div>
        <button class="doc-dialog__button" data-doc-dialog-close type="button" @click="emit('close')">
          关闭
        </button>
        <button
          v-if="!readonly"
          class="doc-dialog__button doc-dialog__button--primary"
          data-doc-dialog-save
          type="button"
          :disabled="saving"
          @click="submit"
        >
          {{ saving ? '保存中…' : '保存' }}
        </button>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.doc-dialog {
  position: fixed;
  inset: 0;
  z-index: 50;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}

.doc-dialog__overlay {
  position: absolute;
  inset: 0;
  background: var(--color-overlay);
  backdrop-filter: blur(2px);
}

.doc-dialog__panel {
  position: relative;
  display: flex;
  width: min(720px, 100%);
  max-height: calc(100vh - 48px);
  flex-direction: column;
  gap: var(--space-control);
  overflow: hidden;
  padding: var(--space-panel);
  border: 1px solid var(--color-glass-border);
  border-radius: var(--radius-panel);
  background: var(--color-paper-white);
  box-shadow: 0 12px 36px rgba(48, 66, 71, 0.22);
}

.doc-dialog__header {
  display: flex;
  flex-shrink: 0;
  flex-direction: column;
  gap: 4px;
}

.doc-dialog__title-input {
  width: 100%;
  padding: 0 0 4px;
  border: none;
  border-bottom: 1px solid var(--color-line-soft);
  background: transparent;
  color: var(--color-ink);
  font-family: var(--font-sans);
  font-size: var(--text-page-title);
  font-weight: var(--font-weight-semibold);
}

.doc-dialog__title-input:focus {
  border-bottom-color: var(--color-accent);
  outline: none;
}

.doc-dialog__title {
  margin: 0;
  overflow: hidden;
  font-size: var(--text-page-title);
  font-weight: var(--font-weight-semibold);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.doc-dialog__meta {
  display: flex;
  align-items: center;
  gap: 10px;
  color: var(--color-muted);
  font-size: var(--text-aux);
}

.doc-dialog__archived {
  padding: 0 6px;
  border: 1px solid var(--color-line);
  border-radius: 4px;
  color: var(--color-accent);
}

.doc-dialog__modes {
  display: flex;
  gap: 2px;
  margin-left: auto;
}

.doc-dialog__mode {
  min-height: 26px;
  padding: 0 10px;
  border: 1px solid transparent;
  border-radius: 5px;
  background: transparent;
  color: var(--color-ink);
  font-size: var(--text-aux);
  cursor: pointer;
}

.doc-dialog__mode.is-active {
  border-color: var(--color-line);
  background: var(--color-accent-soft);
  color: var(--color-accent);
}

.doc-dialog__mode:disabled {
  cursor: not-allowed;
  opacity: 0.42;
}

.doc-dialog__readonly {
  margin: 0;
  padding: 6px 8px;
  border: 1px dashed var(--color-line);
  border-radius: 6px;
  background: rgba(250, 249, 244, 0.9);
  color: var(--color-muted);
  font-size: var(--text-aux);
}

.doc-dialog__hint {
  margin: 0;
  color: var(--color-accent);
  font-size: var(--text-aux);
}

.doc-dialog__content {
  display: flex;
  flex: 1;
  min-height: 220px;
  flex-direction: column;
  overflow: hidden;
}

.doc-dialog__editor {
  flex: 1;
  min-height: 220px;
  padding: 10px 12px;
  border: 1px solid var(--color-line);
  border-radius: 6px;
  background: var(--color-board-bg);
  color: var(--color-ink);
  font-family: var(--font-sans);
  font-size: var(--text-body);
  line-height: 1.7;
  resize: none;
}

.doc-dialog__preview {
  flex: 1;
  min-height: 220px;
  overflow-y: auto;
  padding: 10px 12px;
  border: 1px solid var(--color-line-soft);
  border-radius: 6px;
  background: var(--color-paper-white);
}

.doc-dialog__markdown {
  font-size: var(--text-body);
  line-height: 1.75;
  overflow-wrap: anywhere;
}

.doc-dialog__markdown :deep(h1) {
  margin: 10px 0 6px;
  font-size: 22px;
}

.doc-dialog__markdown :deep(h2) {
  margin: 9px 0 5px;
  font-size: 18px;
}

.doc-dialog__markdown :deep(h3) {
  margin: 8px 0 4px;
  font-size: 16px;
}

.doc-dialog__markdown :deep(p) {
  margin: 0 0 6px;
}

.doc-dialog__markdown :deep(ul) {
  margin: 0 0 6px;
  padding-left: 20px;
}

.doc-dialog__empty {
  margin: 0;
  color: var(--color-muted);
  font-size: var(--text-aux);
}

.doc-dialog__stale {
  flex-shrink: 0;
  padding: 8px 10px;
  border: 1px solid rgba(150, 63, 56, 0.45);
  border-radius: 8px;
  background: rgba(255, 247, 246, 0.96);
}

.doc-dialog__stale-title {
  margin: 0;
  color: var(--color-error);
  font-size: var(--text-body);
  font-weight: var(--font-weight-semibold);
}

.doc-dialog__stale-hint {
  margin: 4px 0 6px;
  color: var(--color-muted);
  font-size: var(--text-aux);
}

.doc-dialog__stale-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.doc-dialog__error {
  margin: 0;
  color: var(--color-error);
  font-size: var(--text-aux);
}

.doc-dialog__footer {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: var(--space-control);
}

.doc-dialog__footer-left {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-right: auto;
}

.doc-dialog__revisions {
  color: var(--color-muted);
  font-size: var(--text-aux);
}

.doc-dialog__button {
  min-height: 34px;
  padding: 0 14px;
  border: 1px solid var(--color-line);
  border-radius: 6px;
  background: transparent;
  color: var(--color-ink);
  cursor: pointer;
}

.doc-dialog__button:hover:not(:disabled) {
  background: var(--color-hover-fill);
}

.doc-dialog__button--primary {
  border-color: var(--color-accent);
  background: var(--color-accent);
  color: #fffdf6;
}

.doc-dialog__button:disabled {
  cursor: not-allowed;
  opacity: 0.42;
}
</style>
