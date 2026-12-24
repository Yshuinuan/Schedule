<script setup lang="ts">
/**
 * 资源库页（第三个主页面）：搜索（200ms 防抖）+ 筛选 + 列表行 + 导入/添加网址 + 关联/解除。
 * 三个页面由 App 用 v-show 保留，本页滚动位置与对话框状态在切页后不丢。
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'

import AddUrlDialog from '../components/AddUrlDialog.vue'
import CreateNoteDialog from '../components/CreateNoteDialog.vue'
import DocumentReferenceDialog from '../components/DocumentReferenceDialog.vue'
import ResourceDeleteDialog from '../components/ResourceDeleteDialog.vue'
import ResourceLinkPicker from '../components/ResourceLinkPicker.vue'
import type { ResourceDto, ResourceFilter, ResourceLinkDto } from '../../shared/api'
import { todayOf } from '../../shared/date'
import type { CreateNotePayload } from '../lib/taskNote'
import {
  RESOURCE_FILTERS,
  linkedCountLabel,
  matchedInLabel,
  resourceDetailLine,
  resourceKindLabel,
  splitSnippet,
} from '../lib/resource'
import { useResourcesStore } from '../stores/resources'
import { useResourceExport } from '../composables/useResourceExport'
import { useBoardStore } from '../stores/board'

const props = defineProps<{ active: boolean }>()

const store = useResourcesStore()
const { exporting, exportResource, exportMessage, exportFailed } = useResourceExport()
const board = useBoardStore()
const {
  filter,
  resources,
  loading,
  error,
  notice,
  noticeTone,
  pickerOpen,
  pickerMode,
  pickerResource,
  targets,
  targetsLoading,
  pickerError,
  saving,
  rows,
  deleteOpen,
  deleteResource,
  deleteLinks,
  deleteDocCardDays,
  deleteLoading,
  deleteSaving,
  deleteError,
  deleteConflictMessage,
} = storeToRefs(store)

const searchInput = ref('')
const urlOpen = ref(false)
const docOpen = ref(false)
const docError = ref<string | null>(null)
const referenceResource = ref<ResourceDto | null>(null)
const referenceError = ref<string | null>(null)
let debounceTimer: ReturnType<typeof setTimeout> | null = null

/**
 * 每次切到资源库页都重拉（与日历页一致）。本地 SQLite 列表很便宜，优先正确：
 * 用户可能先逛空库、再去白板归档文档/建资源，切回时必须直接看到新行。
 * 重拉只复用 store 里的搜索词/筛选，不重置输入；列表 DOM 由 v-show 保留滚动位置。
 */
onMounted(() => {
  if (props.active) void store.load()
})

watch(
  () => props.active,
  (active) => {
    if (active) void store.load()
  },
)

watch(searchInput, (value) => {
  if (debounceTimer !== null) clearTimeout(debounceTimer)
  debounceTimer = setTimeout(() => {
    store.setQuery(value)
  }, 200)
})

onBeforeUnmount(() => {
  if (debounceTimer !== null) clearTimeout(debounceTimer)
})

const emptyText = computed(() => {
  if (loading.value) return '正在读取资源…'
  if (store.query.trim() !== '') return '没有匹配的资源'
  if (filter.value !== 'all') return '没有符合条件的资源'
  return '资源库还是空的；可以先导入文件或添加网址'
})

function chooseFilter(next: ResourceFilter): void {
  if (filter.value === next) return
  store.setFilter(next)
}

async function importFiles(): Promise<void> {
  await store.importFiles()
}

function openUrlDialog(): void {
  urlOpen.value = true
  store.setNotice(null)
}

async function submitUrl(payload: { name: string; url: string }): Promise<void> {
  if (await store.addUrl(payload.name, payload.url)) urlOpen.value = false
}

function link(resource: ResourceDto): void {
  store.openPicker(resource, 'link')
}

function unlink(resource: ResourceDto): void {
  if (resource.linkedItemCount === 0) return
  store.openPicker(resource, 'unlink')
}

function requestDelete(resource: ResourceDto): void {
  void store.beginDelete(resource)
}

async function unlinkFromDelete(link: ResourceLinkDto): Promise<void> {
  await store.unlinkFromDelete(link)
}

async function confirmDelete(): Promise<void> {
  await store.confirmDelete()
}

async function confirmTarget(target: Parameters<typeof store.confirmTarget>[0]): Promise<void> {
  await store.confirmTarget(target)
}

/* ------------------------- 文档复用（验收 #6） ------------------------- */
const todayDay = computed(() => (board.today !== '' ? board.today : todayOf(new Date())))

function openDocumentCreate(): void {
  docOpen.value = true
  docError.value = null
  store.setNotice(null)
}

async function onCreateDocument(payload: CreateNotePayload): Promise<void> {
  if (payload.kind !== 'document') return
  docError.value = null
  const ok = await board.createDocumentOn(todayDay.value, payload.title, payload.bodyMd)
  if (ok) {
    docOpen.value = false
    store.setNotice('已创建 Markdown 文档并放到今天的白板', 'success')
  } else {
    docError.value = board.lastError ?? '创建文档失败'
  }
}

function openReference(resource: ResourceDto): void {
  if (resource.kind !== 'markdown' || resource.docId === null) return
  referenceResource.value = resource
  referenceError.value = null
  store.setNotice(null)
}

async function confirmReference(day: string): Promise<void> {
  const resource = referenceResource.value
  if (resource === null || resource.docId === null) return
  referenceError.value = null
  const ok = await board.placeDocumentOn(day, resource.docId)
  if (ok) {
    referenceResource.value = null
    store.setNotice(`已引用到 ${day}`, 'success')
  } else {
    referenceError.value = board.lastError ?? '引用文档失败'
  }
}
</script>

<template>
  <main class="resources-page" :class="{ 'is-active': active }" data-resources-page>
    <section class="resources" aria-label="资源库">
      <header class="resources__header">
        <p class="resources__brand mast-title">资源库<span aria-hidden="true">LIBRARY</span></p>
        <p class="resources__count" data-resources-count>
          {{ resources.length }} 项{{ loading ? ' · 读取中' : '' }}
        </p>
        <div class="resources__actions">
          <button class="resources__button" data-resource-import type="button" @click="importFiles">
            导入文件
          </button>
          <button class="resources__button" data-resource-add-url type="button" @click="openUrlDialog">
            添加网址
          </button>
          <button
            class="resources__button"
            data-resources-create-doc
            type="button"
            @click="openDocumentCreate"
          >
            新建文档
          </button>
        </div>
      </header>

      <div class="resources__toolbar">
        <input
          v-model="searchInput"
          class="resources__search"
          data-resource-search
          type="search"
          placeholder="按名称搜索…"
        />
        <div class="resources__filters" role="group" aria-label="资源筛选">
          <button
            v-for="option in RESOURCE_FILTERS"
            :key="option.value"
            class="resources__filter"
            :class="{ 'is-active': filter === option.value }"
            :data-resource-filter="option.value"
            type="button"
            :aria-pressed="filter === option.value"
            @click="chooseFilter(option.value)"
          >
            {{ option.label }}
          </button>
        </div>
      </div>

      <p v-if="exportMessage" role="status" :class="exportFailed ? 'resources__error' : 'resources__notice is-success'">
        {{ exportMessage }}
      </p>
      <p
        v-else-if="notice !== null"
        class="resources__notice"
        :class="`is-${noticeTone}`"
        data-resource-notice
        role="status"
      >
        {{ notice }}
      </p>
      <p v-if="error !== null" class="resources__error" data-resource-error>{{ error }}</p>

      <div class="resources__list" data-resource-list>
        <p v-if="rows.length === 0" class="resources__empty" data-resource-empty>
          <svg width="68" height="56" viewBox="0 0 68 56" fill="none" stroke="currentColor" aria-hidden="true">
            <path d="M7 19h53v32H7z" fill="#e6eae9"/>
            <path d="M11 19v-6h20l4-6h21v12M18 28h32m-32 5h22" />
            <path fill="var(--signal)" d="M43 4h9l6 7H43Z" stroke="none"/>
            <path d="M49 46h7m-3-3v6M1 5h9m-5-4v9"/>
          </svg>
          {{ emptyText }}
        </p>
        <article
          v-for="row in rows"
          :key="row.resource.id"
          class="resource-row"
          data-resource-row
          :data-resource-id="row.resource.id"
          :data-resource-kind="row.resource.kind"
        >
          <span class="resource-row__icon" :class="`is-${row.resource.kind}`" aria-hidden="true">
            <svg v-if="row.resource.kind === 'file'" viewBox="0 0 20 20">
              <path d="M5 2.8h6.2L15 6.6v10.6H5z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" />
              <path d="M11.2 2.9v3.8H15" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" />
            </svg>
            <svg v-else-if="row.resource.kind === 'url'" viewBox="0 0 20 20">
              <circle cx="10" cy="10" r="7" fill="none" stroke="currentColor" stroke-width="1.3" />
              <path d="M3.4 10h13.2M10 3c2.2 2.2 2.2 11.8 0 14M10 3c-2.2 2.2-2.2 11.8 0 14" fill="none" stroke="currentColor" stroke-width="1.1" />
            </svg>
            <svg v-else viewBox="0 0 20 20">
              <rect x="4" y="3" width="12" height="14" rx="1.4" fill="none" stroke="currentColor" stroke-width="1.3" />
              <path d="M6.6 7h6.8M6.6 10h6.8M6.6 13h4.2" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" />
            </svg>
          </span>

          <div class="resource-row__main">
            <p class="resource-row__name" data-resource-name>{{ row.resource.name }}</p>
            <p class="resource-row__detail" data-resource-detail>
              {{ resourceDetailLine(row.resource) }}
            </p>
            <p v-if="row.hit !== null" class="resource-row__snippet" data-resource-snippet>
              <span class="resource-row__matched" data-resource-matched-in>
                {{ matchedInLabel(row.hit.matchedIn) }}
              </span>
              <template v-if="row.hit.snippet !== ''">
                <span
                  v-for="(segment, index) in splitSnippet(row.hit.snippet)"
                  :key="index"
                  :class="{ 'is-highlight': segment.highlight }"
                  :data-snippet-highlight="segment.highlight ? '' : undefined"
                  >{{ segment.text }}</span
                >
              </template>
            </p>
          </div>
          <span class="resource-row__kind" data-resource-kind-label>
            {{ resourceKindLabel(row.resource.kind) }}
          </span>
          <span class="resource-row__linked" data-resource-linked>
            {{ linkedCountLabel(row.resource.linkedItemCount) }}
          </span>
          <div class="resource-row__actions">
            <button
              v-if="row.resource.kind === 'markdown'"
              class="resource-row__action"
              data-resource-reference
              type="button"
              :disabled="row.resource.docId === null"
              @click="openReference(row.resource)"
            >
              引用到某日
            </button>
            <button
              v-if="row.resource.kind !== 'markdown'"
              class="resource-row__action"
              data-resource-open
              type="button"
              @click="store.openResource(row.resource)"
            >
              {{ row.resource.kind === 'file' ? '打开副本' : '打开链接' }}
            </button>
            <button class="resource-row__action" data-resource-export type="button"
              :aria-label="'导出 ' + row.resource.name" :disabled="exporting !== null"
              @click="exportResource(row.resource)">
              {{ exporting === row.resource.id ? '导出中' : '导出' }}
            </button>
            <button class="resource-row__action" data-resource-link type="button" @click="link(row.resource)">
              关联
            </button>
            <button
              class="resource-row__action"
              data-resource-unlink
              type="button"
              :disabled="row.resource.linkedItemCount === 0"
              @click="unlink(row.resource)"
            >
              解除
            </button>
            <button
              class="resource-row__action resource-row__action--danger"
              data-resource-delete
              type="button"
              @click="requestDelete(row.resource)"
            >
              删除
            </button>
          </div>
        </article>
      </div>
    </section>

    <ResourceDeleteDialog
      v-if="deleteOpen && deleteResource !== null"
      :resource="deleteResource"
      :links="deleteLinks"
      :doc-card-days="deleteDocCardDays"
      :loading="deleteLoading"
      :saving="deleteSaving"
      :error="deleteError"
      :conflict-message="deleteConflictMessage"
      @close="store.closeDelete()"
      @unlink="unlinkFromDelete"
      @confirm="confirmDelete"
    />

    <ResourceLinkPicker
      v-if="pickerOpen && pickerResource !== null"
      :mode="pickerMode"
      :resource="pickerResource"
      :targets="targets"
      :loading="targetsLoading"
      :saving="saving"
      :error="pickerError"
      @close="store.closePicker()"
      @confirm="confirmTarget"
    />

    <AddUrlDialog
      v-if="urlOpen"
      :saving="saving"
      :error="error"
      @close="urlOpen = false"
      @submit="submitUrl"
    />

    <CreateNoteDialog
      v-if="docOpen"
      :saving="board.saving"
      :board-day="todayDay"
      :allowed-types="['document']"
      :error="docError"
      @cancel="docOpen = false"
      @submit="onCreateDocument"
    />

    <DocumentReferenceDialog
      v-if="referenceResource !== null"
      title="引用文档到某日"
      hint="Markdown 文档会以文档卡出现在目标日期；已归档文档可跨日引用，未归档只能引用回它的首页日期。"
      :initial-day="todayDay"
      confirm-label="引用"
      :saving="board.saving"
      :error="referenceError"
      @cancel="referenceResource = null"
      @confirm="confirmReference"
    />
  </main>
</template>

<style scoped>
.resources-page {
  height: 100%;
  padding: var(--board-inset);
  background: var(--color-board-bg);
}

.resources {
  display: flex;
  height: 100%;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--color-line);
  border-radius: 6px;
  background: var(--color-board-bg);
}

.resources__header {
  display: flex;
  align-items: baseline;
  gap: var(--space-group);
  padding: 12px 22px 6px;
}

.resources__brand {
  margin: 0;
  color: var(--color-muted);
  font-family: var(--font-hand);
  font-size: 15px;
  letter-spacing: 1px;
  transform: rotate(-1.4deg);
}

.resources__count {
  margin: 0;
  color: var(--color-muted);
  font-size: var(--text-aux);
}

.resources__actions {
  display: flex;
  gap: var(--space-control);
  margin-left: auto;
}

.resources__button {
  min-height: 30px;
  padding: 0 10px;
  border: 1px solid var(--color-line);
  border-radius: 6px;
  background: transparent;
  color: var(--color-ink);
  font-size: var(--text-aux);
  cursor: pointer;
}

.resources__button:hover {
  background: var(--color-hover-fill);
}

.resources__toolbar {
  display: flex;
  align-items: center;
  gap: var(--space-control);
  padding: 4px 22px 8px;
}

.resources__search {
  width: 240px;
  min-height: var(--hit-area-min);
  padding: 6px 10px;
  border: 1px solid var(--color-line);
  border-radius: 6px;
  background: var(--color-paper-white);
  color: var(--color-ink);
  font-family: var(--font-sans);
  font-size: var(--text-body);
}

.resources__filters {
  display: flex;
  flex-wrap: nowrap;
  gap: 3px;
}

.resources__filter {
  min-height: 30px;
  padding: 0 10px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--color-ink);
  font-size: var(--text-aux);
  cursor: pointer;
}

.resources__filter:hover {
  background: var(--color-hover-fill);
}

.resources__filter.is-active {
  border-color: var(--color-line);
  background: var(--color-accent-soft);
  color: var(--color-accent);
}

.resources__notice {
  margin: 0 22px 6px;
  padding: 6px 10px;
  border: 1px solid var(--color-line);
  border-radius: 6px;
  background: rgba(250, 249, 244, 0.9);
  color: var(--color-ink);
  font-size: var(--text-aux);
}

.resources__notice.is-success {
  border-color: rgba(53, 101, 89, 0.4);
  color: var(--color-accent);
}

.resources__error {
  margin: 0 22px 6px;
  color: var(--color-error);
  font-size: var(--text-aux);
}

.resources__list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding-bottom: 64px;
  border-top: 1px solid var(--color-line-soft);
}

.resources__empty {
  margin: 28px 22px;
  color: var(--color-muted);
  font-size: var(--text-body);
}

.resource-row {
  display: flex;
  align-items: center;
  gap: var(--space-control);
  padding: 8px 22px;
  border-bottom: 1px solid var(--color-line-soft);
}

.resource-row:hover {
  background: rgba(255, 253, 246, 0.7);
}

.resource-row__icon {
  display: flex;
  width: 30px;
  height: 30px;
  flex: none;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--color-line-soft);
  border-radius: 6px;
  background: var(--color-paper-white);
  color: var(--color-muted);
}

.resource-row__icon svg {
  width: 18px;
  height: 18px;
}

.resource-row__main {
  min-width: 0;
  flex: 1;
}

.resource-row__name {
  margin: 0;
  overflow: hidden;
  color: var(--color-ink);
  font-size: var(--text-body);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.resource-row__detail {
  margin: 1px 0 0;
  overflow: hidden;
  color: var(--color-muted);
  font-size: var(--text-aux);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.resource-row__snippet {
  display: flex;
  min-width: 0;
  align-items: baseline;
  gap: 6px;
  margin: 2px 0 0;
  overflow: hidden;
  color: var(--color-muted);
  font-size: var(--text-aux);
  line-height: 1.5;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.resource-row__matched {
  flex: none;
  padding: 0 4px;
  border: 1px solid var(--color-line-soft);
  border-radius: 3px;
  font-size: 10px;
}

.resource-row__snippet :deep(.is-highlight) {
  background: rgba(53, 101, 89, 0.16);
  color: var(--color-ink);
  border-radius: 2px;
}

.resource-row__kind {
  flex: none;
  min-width: 58px;
  color: var(--color-muted);
  font-size: var(--text-aux);
  text-align: right;
}

.resource-row__linked {
  flex: none;
  min-width: 74px;
  color: var(--color-ink);
  font-size: var(--text-aux);
  text-align: right;
}

.resource-row__actions {
  display: flex;
  flex: none;
  gap: 4px;
}

.resource-row__action {
  min-height: 28px;
  padding: 0 8px;
  border: 1px solid var(--color-line);
  border-radius: 5px;
  background: transparent;
  color: var(--color-ink);
  font-size: var(--text-aux);
  cursor: pointer;
}

.resource-row__action:hover:not(:disabled) {
  background: var(--color-hover-fill);
}

.resource-row__action--danger {
  border-color: rgba(150, 63, 56, 0.38);
  color: var(--color-error);
}

.resource-row__action--danger:hover:not(:disabled) {
  background: rgba(150, 63, 56, 0.08);
}

.resource-row__action:disabled {
  cursor: not-allowed;
  opacity: 0.4;
}

@media (max-width: 1100px) {
  .resources__search {
    width: 180px;
  }

  .resource-row {
    gap: 6px;
    padding: 8px 14px;
  }

  .resource-row__kind {
    min-width: 46px;
  }

  .resource-row__linked {
    min-width: 62px;
  }
}
</style>
