/**
 * 资源库页唯一状态源：列表/筛选/搜索、导入去重提示、网址、关联与解除。
 *
 * 关联目标来自现有只读入口：`calendar.candidates()`（任务/子任务/重复任务）+
 * `board.listBookTray()`（便签本）。契约暂无“查某资源关联清单”的命令，因此解除只按
 * 已知上下文里的一个事项解除；总数用 `ResourceDto.linkedItemCount` 展示。
 */
import { computed, ref } from 'vue'
import { defineStore } from 'pinia'

import type {
  ItemKind,
  LinkResourceInput,
  ResourceDeleteImpactDto,
  ResourceDto,
  ResourceFilter,
  ResourceLinkDto,
  ResourceSearchHitDto,
} from '../../shared/api'
import { boardDataSource, calendarDataSource, resourceDataSource } from '../data'
import type { BoardDataSource } from '../data/BoardDataSource'
import type { CalendarDataSource } from '../data/CalendarDataSource'
import { isBoardDataError } from '../data/errors'
import type { ResourceDataSource } from '../data/ResourceDataSource'

export type ResourceTargetKind = ItemKind | 'book'

export interface ResourceTarget {
  id: string
  name: string
  kind: ResourceTargetKind
  /** 子任务显示所属本名；其它为空。 */
  parentTitle: string | null
}

function mapResourceError(error: unknown): string {
  if (!isBoardDataError(error)) {
    return error instanceof Error ? error.message : String(error)
  }
  switch (error.code) {
    case 'BUSY':
      return '数据库忙，请重试'
    case 'IO_FAILED':
      return `数据库不可用：${error.message}`
    case 'INVALID_INPUT':
    case 'API_FAILED':
    case 'REFERENCED':
    case 'STALE_VERSION':
    case 'NOT_IMPLEMENTED':
    default:
      return error.message
  }
}

function validHttpUrl(value: string): boolean {
  try {
    const url = new URL(value.trim())
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

export const useResourcesStore = defineStore('resources', () => {
  let dataSource: ResourceDataSource = resourceDataSource
  let calendarSource: Pick<CalendarDataSource, 'candidates'> = calendarDataSource
  let boardSource: Pick<BoardDataSource, 'listBookTray'> = boardDataSource

  const filter = ref<ResourceFilter>('all')
  const query = ref('')
  const resources = ref<ResourceDto[]>([])
  const searchHits = ref<ResourceSearchHitDto[]>([])
  const loading = ref(false)
  const error = ref<string | null>(null)
  /** 导入/新增/关联的即时提示（成功或去重）。 */
  const notice = ref<string | null>(null)
  const noticeTone = ref<'info' | 'success'>('info')

  /** 关联/解除选择器。 */
  const pickerOpen = ref(false)
  const pickerMode = ref<'link' | 'unlink'>('link')
  const pickerResource = ref<ResourceDto | null>(null)
  const targets = ref<ResourceTarget[]>([])
  const targetsLoading = ref(false)
  const pickerError = ref<string | null>(null)
  const saving = ref(false)

  /** 删除影响清单弹窗。 */
  const deleteOpen = ref(false)
  const deleteResource = ref<ResourceDto | null>(null)
  const deleteLinks = ref<ResourceLinkDto[]>([])
  const deleteDocCardDays = ref<string[]>([])
  const deleteLoading = ref(false)
  const deleteSaving = ref(false)
  const deleteError = ref<string | null>(null)
  /** REFERENCED 的对话式说明（不是通用错误 toast）。 */
  const deleteConflictMessage = ref<string | null>(null)

  const searchActive = computed(() => query.value.trim() !== '')
  const visibleCount = computed(() => resources.value.length)
  /** 列表行：搜索时带命中片段，普通列表无 hit。 */
  const rows = computed<Array<{ resource: ResourceDto; hit: ResourceSearchHitDto | null }>>(() =>
    searchActive.value
      ? searchHits.value.map((hit) => ({ resource: hit.resource, hit }))
      : resources.value.map((resource) => ({ resource, hit: null })),
  )
  const deleteReferenceCount = computed(
    () => deleteLinks.value.length + deleteDocCardDays.value.length,
  )
  const canDelete = computed(
    () =>
      !deleteLoading.value &&
      !deleteSaving.value &&
      deleteReferenceCount.value === 0 &&
      deleteResource.value !== null,
  )

  function setSource(source: ResourceDataSource): void {
    dataSource = source
  }

  /** 测试注入关联目标来源（默认现有 calendar/board 数据源）。 */
  function setTargetSources(
    sources: {
      candidates?: Pick<CalendarDataSource, 'candidates'>
      books?: Pick<BoardDataSource, 'listBookTray'>
    },
  ): void {
    if (sources.candidates !== undefined) calendarSource = sources.candidates
    if (sources.books !== undefined) boardSource = sources.books
  }

  async function load(): Promise<void> {
    loading.value = true
    error.value = null
    try {
      const keyword = query.value.trim()
      if (keyword !== '') {
        // 服务端已完成归一化、排序并生成 snippet；renderer 不重排、不再归一化。
        searchHits.value = await dataSource.search({
          query: keyword,
          filter: filter.value,
        })
        resources.value = searchHits.value.map((hit) => hit.resource)
      } else {
        searchHits.value = []
        resources.value = await dataSource.list({
          filter: filter.value,
          query: '',
        })
      }
    } catch (caught) {
      error.value = mapResourceError(caught)
    } finally {
      loading.value = false
    }
  }

  function setFilter(next: ResourceFilter): void {
    filter.value = next
    void load()
  }

  function setQuery(next: string): void {
    query.value = next
    void load()
  }

  function setNotice(message: string | null, tone: 'info' | 'success' = 'info'): void {
    notice.value = message
    noticeTone.value = tone
  }

  /** 导入文件：逐条入列；deduped 只提示“已存在”，不重复展示为新资源。 */
  async function importFiles(): Promise<number> {
    loading.value = true
    error.value = null
    notice.value = null
    try {
      const imported = await dataSource.pickAndImport()
      const fresh = imported.filter((entry) => !entry.deduped)
      const deduped = imported.filter((entry) => entry.deduped)
      await load()
      if (imported.length === 0) {
        setNotice('没有选择文件')
        return 0
      }
      const parts: string[] = []
      if (fresh.length > 0) parts.push(`已导入 ${fresh.length} 个文件`)
      if (deduped.length > 0) {
        const names = deduped.map((entry) => entry.resource.name).join('、')
        parts.push(`已存在同内容副本：${names}`)
      }
      setNotice(parts.join('；'), fresh.length > 0 ? 'success' : 'info')
      return fresh.length
    } catch (caught) {
      error.value = mapResourceError(caught)
      return 0
    } finally {
      loading.value = false
    }
  }

  /** 添加网址：名称必填、仅 http/https（本地先校验，数据层再校验一次）。 */
  async function addUrl(name: string, url: string): Promise<boolean> {
    const trimmedName = name.trim()
    const trimmedUrl = url.trim()
    if (trimmedName === '') {
      error.value = '名称不能为空'
      return false
    }
    if (!validHttpUrl(trimmedUrl)) {
      error.value = '网址需以 http:// 或 https:// 开头'
      return false
    }
    saving.value = true
    error.value = null
    notice.value = null
    try {
      await dataSource.addUrl({ name: trimmedName, url: trimmedUrl })
      await load()
      setNotice(`已添加网址「${trimmedName}」`, 'success')
      return true
    } catch (caught) {
      error.value = mapResourceError(caught)
      return false
    } finally {
      saving.value = false
    }
  }

  async function loadTargets(): Promise<void> {
    targetsLoading.value = true
    pickerError.value = null
    try {
      const [candidates, books] = await Promise.all([
        calendarSource.candidates(),
        boardSource.listBookTray(),
      ])
      const merged = new Map<string, ResourceTarget>()
      for (const candidate of candidates) {
        merged.set(candidate.id, {
          id: candidate.id,
          name: candidate.title,
          kind: candidate.kind,
          parentTitle: candidate.parentTitle,
        })
      }
      for (const book of books) {
        merged.set(book.id, {
          id: book.id,
          name: book.title,
          kind: 'book',
          parentTitle: null,
        })
      }
      targets.value = [...merged.values()].sort((a, b) =>
        a.kind === b.kind ? (a.name < b.name ? -1 : 1) : a.kind < b.kind ? -1 : 1,
      )
    } catch (caught) {
      pickerError.value = mapResourceError(caught)
    } finally {
      targetsLoading.value = false
    }
  }

  function openPicker(resource: ResourceDto, mode: 'link' | 'unlink'): void {
    pickerMode.value = mode
    pickerResource.value = resource
    pickerOpen.value = true
    pickerError.value = null
    void loadTargets()
  }

  function closePicker(): void {
    pickerOpen.value = false
    pickerResource.value = null
    targets.value = []
    pickerError.value = null
  }

  /** 选中一个事项：关联或解除，然后重拉列表让 linkedItemCount 就地刷新。 */
  async function confirmTarget(target: ResourceTarget): Promise<boolean> {    const resource = pickerResource.value
    if (resource === null) return false
    saving.value = true
    pickerError.value = null
    try {
      const input: LinkResourceInput = { resourceId: resource.id, itemId: target.id }
      if (pickerMode.value === 'link') await dataSource.link(input)
      else await dataSource.unlink(input)
      await load()
      closePicker()
      const verb = pickerMode.value === 'link' ? '已关联' : '已解除'
      // pickerMode 在 closePicker 前语义仍是本次操作。
      setNotice(`${verb}「${target.name}」`, 'success')
      return true
    } catch (caught) {
      pickerError.value = mapResourceError(caught)
      return false
    } finally {
      saving.value = false
    }
  }

  /** 资源行「打开副本/打开链接」：失败走页面错误区，Markdown 提示走全文窗。 */
  async function openResource(resource: ResourceDto): Promise<boolean> {
    error.value = null
    if (resource.kind === 'markdown') {
      setNotice('Markdown 文档请在全文窗查看')
      return false
    }
    try {
      await dataSource.open({ resourceId: resource.id })
      return true
    } catch (caught) {
      error.value = mapResourceError(caught)
      return false
    }
  }

  /* ----------------------------- 删除资源 ----------------------------- */

  /** 行内删除：先打开影响清单弹窗并拉 listLinks。 */
  async function beginDelete(resource: ResourceDto): Promise<void> {
    deleteOpen.value = true
    deleteResource.value = resource
    deleteLinks.value = []
    deleteDocCardDays.value = []
    deleteError.value = null
    deleteConflictMessage.value = null
    deleteLoading.value = true
    try {
      deleteLinks.value = await dataSource.listLinks({ resourceId: resource.id })
    } catch (caught) {
      deleteError.value = mapResourceError(caught)
    } finally {
      deleteLoading.value = false
    }
  }

  function closeDelete(): void {
    deleteOpen.value = false
    deleteResource.value = null
    deleteLinks.value = []
    deleteDocCardDays.value = []
    deleteLoading.value = false
    deleteSaving.value = false
    deleteError.value = null
    deleteConflictMessage.value = null
  }

  async function refreshDeleteLinks(): Promise<void> {
    const resource = deleteResource.value
    if (resource === null) return
    deleteLoading.value = true
    try {
      deleteLinks.value = await dataSource.listLinks({ resourceId: resource.id })
    } catch (caught) {
      deleteError.value = mapResourceError(caught)
    } finally {
      deleteLoading.value = false
    }
  }

  /** 弹窗内逐项解除；解除后刷新清单、该行计数与列表。 */
  async function unlinkFromDelete(link: ResourceLinkDto): Promise<boolean> {
    const resource = deleteResource.value
    if (resource === null) return false
    deleteSaving.value = true
    deleteError.value = null
    try {
      await dataSource.unlink({ resourceId: resource.id, itemId: link.itemId })
      await refreshDeleteLinks()
      await load()
      if (
        deleteLinks.value.length === 0 &&
        deleteDocCardDays.value.length === 0
      ) {
        deleteConflictMessage.value = null
      }
      return true
    } catch (caught) {
      deleteError.value = mapResourceError(caught)
      return false
    } finally {
      deleteSaving.value = false
    }
  }

  function readImpact(conflict: unknown): ResourceDeleteImpactDto | null {
    if (typeof conflict !== 'object' || conflict === null) return null
    const record = conflict as Record<string, unknown>
    if (!Array.isArray(record.links) || !Array.isArray(record.docCardDays)) return null
    return {
      links: record.links as ResourceLinkDto[],
      docCardDays: record.docCardDays as string[],
      assetShared: record.assetShared === true,
    }
  }

  /** 确认删除：零引用才成功；REFERENCED 是预期数据，渲染同一份清单视图，不走通用错误。 */
  async function confirmDelete(): Promise<boolean> {
    const resource = deleteResource.value
    if (resource === null || !canDelete.value) return false
    deleteSaving.value = true
    deleteError.value = null
    try {
      await dataSource.delete({ resourceId: resource.id })
      const name = resource.name
      closeDelete()
      await load()
      setNotice(`已删除资源「${name}」`, 'success')
      return true
    } catch (caught) {
      if (isBoardDataError(caught) && caught.code === 'REFERENCED') {
        const impact = readImpact(caught.conflict)
        if (impact !== null) {
          deleteLinks.value = impact.links
          deleteDocCardDays.value = impact.docCardDays
        }
        deleteConflictMessage.value = caught.message
        // 明确不是通用 toast：deleteError 留空，弹窗保持打开。
      } else {
        deleteError.value = mapResourceError(caught)
      }
      return false
    } finally {
      deleteSaving.value = false
    }
  }

  return {
    filter,
    query,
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
    searchHits,
    searchActive,
    visibleCount,
    rows,
    deleteOpen,
    deleteResource,
    deleteLinks,
    deleteDocCardDays,
    deleteLoading,
    deleteSaving,
    deleteError,
    deleteConflictMessage,
    deleteReferenceCount,
    canDelete,
    setSource,
    setTargetSources,
    load,
    setFilter,
    setQuery,
    setNotice,
    importFiles,
    addUrl,
    openPicker,
    closePicker,
    confirmTarget,
    openResource,
    beginDelete,
    closeDelete,
    refreshDeleteLinks,
    unlinkFromDelete,
    confirmDelete,
  }
})
