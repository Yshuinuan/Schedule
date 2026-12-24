<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import type { ResourceDto, ResourceKind } from '../../shared/api'
import { resourceDetailLine, resourceKindLabel } from '../lib/resource'
import { useResourceExport } from '../composables/useResourceExport'

const props = defineProps<{
  choices: ResourceDto[]
  linked: ResourceDto[]
  loading: boolean
  saving: boolean
  error: string | null
}>()
const emit = defineEmits<{
  link: [id: string]
  unlink: [id: string]
  open: [id: string]
  retry: []
}>()

const { exporting, exportResource, exportMessage, exportFailed } = useResourceExport()
const search = ref<HTMLInputElement>()
const grid = ref<HTMLElement>()
const query = ref('')
const linkedOnly = ref(false)
const kinds = ['all', 'file', 'url', 'markdown'] as const
const kind = ref<ResourceKind | 'all'>('all')
const page = ref(1)
const pageSize = 12
const linkedIds = computed(() => new Set(props.linked.map(r => r.id)))
const results = computed(() => {
  const words = query.value.trim().toLowerCase().split(/\s+/)
  return (linkedOnly.value ? props.linked : props.choices).filter(r => {
    if (kind.value !== 'all' && kind.value !== r.kind) return false
    const text = [r.name, r.canonicalUrl, resourceKindLabel(r.kind)].join(' ').toLowerCase()
    return words.every(word => text.includes(word))
  })
})
const pageCount = computed(() => Math.max(1, Math.ceil(results.value.length / pageSize)))
const visible = computed(() => results.value.slice((page.value - 1) * pageSize, page.value * pageSize))
onMounted(() => search.value?.focus())
watch([query, kind, linkedOnly], () => { page.value = 1 })
watch(pageCount, limit => { page.value = Math.min(page.value, limit) })
watch([page, query, kind, linkedOnly], () => { if (grid.value) grid.value.scrollTop = 0 })
</script>

<template>
  <section class="picker" data-detail-resources :aria-busy="loading || saving">
    <div class="tools">
      <div class="tabs">
        <button type="button" :aria-pressed="!linkedOnly" @click="linkedOnly = false">资源库</button>
        <button type="button" :aria-pressed="linkedOnly" data-linked-only @click="linkedOnly = true">已关联 {{ linked.length }}</button>
      </div>
      <label class="search">
        <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/>
        </svg>
        <input ref="search" v-model="query" type="search" placeholder="搜索名称或网址" aria-label="搜索名称或网址" />
      </label>
    </div>
    <div class="filters">
      <button v-for="key in kinds" :key="key" type="button" :data-kind="key"
        :aria-pressed="kind === key" @click="kind = key">{{ key === 'all' ? '全部' : resourceKindLabel(key) }}</button>
      <span aria-live="polite">{{ results.length }} 项</span>
    </div>
    <p v-if="error" class="notice" role="alert">{{ error }} <button type="button" @click="emit('retry')">重新加载</button></p>
    <p v-if="loading && !saving" class="empty">正在读取资源…</p>
    <div v-else-if="visible.length" ref="grid" class="grid">
      <article v-for="r in visible" :key="r.id" :data-resource-id="r.id" :class="{ linked: linkedIds.has(r.id) }">
        <div class="icon" :title="resourceKindLabel(r.kind)">
          <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
            <path v-if="r.kind === 'url'" d="m8 16 8-8m-6-2 2-2a5.65 5.65 0 0 1 8 8l-2 2M6 10l-2 2a5.65 5.65 0 0 0 8 8l2-2"/>
            <path v-else-if="r.kind === 'file'" d="M5 2h9l5 5v15H5zM14 2v6h5M8 12h8m-8 4h6"/>
            <path v-else d="M2 5h20v14H2zM5 16V8l4 5 4-5v8m4-8v7m-2-2 2 2 2-2"/>
          </svg>
        </div>
        <strong :title="r.name">{{ r.name }}</strong>
        <small :title="r.canonicalUrl ?? resourceDetailLine(r)">{{ resourceDetailLine(r) }}</small>
        <div class="actions">
          <template v-if="linkedIds.has(r.id)">
            <button v-if="r.kind !== 'markdown'" type="button" class="open" :disabled="saving"
              :aria-label="'打开' + r.name" @click="emit('open', r.id)">打开 ↗</button>
            <small v-else>在全文窗查看</small>
          </template>
          <button type="button" data-resource-export :aria-label="'导出 ' + r.name"
            :disabled="saving || exporting !== null" @click="exportResource(r)">{{ exporting === r.id ? '导出中' : '导出' }}</button>
          <button v-if="linkedIds.has(r.id)" type="button" class="unlink" :aria-label="'解除关联 ' + r.name"
            :disabled="saving || loading" @click="emit('unlink', r.id)">✓ 已关联 · 解除</button>
          <button v-else type="button" class="link" :aria-label="'关联 ' + r.name"
            :disabled="saving || loading" @click="emit('link', r.id)">＋ 关联</button>
        </div>
      </article>
    </div>
    <p v-else-if="!error" class="empty">
      {{ query.trim() || kind !== 'all' ? '没有匹配的资源' : linkedOnly ? '这张便签还没有关联资源' : '资源库为空，可将文件拖入应用添加' }}
    </p>
    <footer>
      <span v-if="exportMessage" role="status" :class="{ notice: exportFailed }" :title="exportMessage">{{ exportMessage }}</span>
      <span v-else>{{ saving ? '正在保存…' : '更改自动保存，解除关联会保留原资源' }}</span>
      <template v-if="pageCount > 1">
        <button type="button" :disabled="page === 1" @click="page--">上一页</button>
        {{ page }} / {{ pageCount }}
        <button type="button" :disabled="page === pageCount" @click="page++">下一页</button>
      </template>
    </footer>
  </section>
</template>

<style scoped>
.picker { display:flex; flex-direction:column; gap:12px; min-height:0; flex:1; color:#202629; font-size:13px; }
.tools, .filters, .tabs, .search, footer { display:flex; align-items:center; gap:6px; }
.tools { justify-content:space-between; gap:12px; flex-wrap:wrap; }
button { cursor:pointer; border:0; border-radius:2px; font:inherit; font-weight:550; padding:6px 10px; color:inherit; background:transparent; white-space:nowrap; }
button:disabled { opacity:.48; cursor:default; }
button:enabled:hover { background:#ffed7a; color:#191e21; }
.tabs { gap:0; background:#e9edee; }
.tabs [aria-pressed="true"] { background:#212629; color:white; box-shadow:inset 0 -3px var(--signal); }
.search { flex:1; min-width:150px; max-width:310px; padding:0 9px; border:1px solid #cbd1d3; background:white; color:#53646b; }
.search:focus-within { border-color:#212629; }
input { min-width:0; width:100%; background:none; border:0; outline:none; padding:7px 0; font:inherit; color:#202629; }
svg { fill:none; stroke:currentColor; stroke-width:1.7; stroke-linejoin:round; flex-shrink:0; }
.filters { color:#526066; font-size:12px; flex-wrap:wrap; }
.filters [aria-pressed="true"] { background:var(--signal); color:#161b1e; }
.filters span { margin-left:auto; }
.grid { flex:1; overflow:auto; display:grid; grid-template-columns:repeat(auto-fill,minmax(min(214px,100%),1fr)); gap:9px; align-content:start; }
article { display:grid; grid-template-columns:30px minmax(0,1fr) auto; grid-template-rows:20px 19px 29px; align-items:center; column-gap:9px; padding:7px 10px; background:white; border:1px solid #d8dedf; border-radius:3px; }
article:hover { border-color:#848f94; }
.icon { grid-row:1/3; display:grid; place-items:center; height:32px; background:#edf1f2; color:#485a62; }
strong, small { grid-column:2/-1; white-space:nowrap; text-overflow:ellipsis; overflow:hidden; }
small { color:#66757c; font-size:11px; }
article button, footer button { font-size:12px; padding:4px 7px; }
.actions { grid-column:1/-1; grid-row:3; display:flex; gap:3px; align-items:center; min-width:0; }
.actions button { padding:5px; }
.link, .unlink { margin-left:auto; background:#ebeff0; }
.linked { border-color:#9bb6b0; background:#f2f9f7; }
.linked .icon, .unlink { background:#d9ebe5; color:#1f5a4d; }
.empty { margin:auto; color:#637076; text-align:center; }
.notice { margin:0; color:#a3361c; }
footer { margin-top:auto; border-top:1px solid #dde2e3; padding-top:8px; color:#59676d; font-size:12px; flex-wrap:wrap; }
footer span { margin-right:auto; min-width:0; flex:1; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
footer button { background:#ebeff0; }
</style>
