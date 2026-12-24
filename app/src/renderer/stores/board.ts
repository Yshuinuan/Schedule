/**
 * 白板页面唯一状态源（不再新建平行 store）。
 *
 * 职责：当前日期、当日板卡、当日便签框、拖拽暂态、保存/错误反馈；所有取数与写入
 * 都经注入的 `BoardDataSource`，本文件不出现 IPC / `window.api`。
 *
 * 拖拽约定：拖动过程中卡片坐标不落库，只有指针抬起且落点有效时才调用
 * `move` / `place` / `remove` 一次；取消或落点无效不产生任何数据源调用。
 */
import { computed, ref } from 'vue'
import { defineStore } from 'pinia'

import type {
  AddChildInput,
  ArchivedItemsDto,
  BoardCardDto,
  BoardItemDto,
  BookDetailDto,
  BookSummaryDto,
  CreateBookInput,
  CreateRepeatInput,
  CreateTaskInput,
  Day,
  DocumentDetailDto,
  DocumentDto,
  ItemDetailDto,
  ItemDto,
  UpdateContentInput,
  UpdateTaskRuleInput,
  ResourceDto,
  TaskStatus,
  WorkLogInput,
} from '../../shared/api'
import type { BoardDataSource } from '../data/BoardDataSource'
import type { ResourceDataSource } from '../data/ResourceDataSource'
import { resourceDataSource } from '../data'
import { isBoardDataError, type BoardDataError } from '../data/errors'
import { isValidDay } from '../../shared/date'
import { ARCHIVE_STALE_MESSAGE } from '../lib/archive'
import { mergeTrayEntries } from '../lib/book'
import { canBoardStep, stepBoardDay } from '../lib/dateNav'
import type { Point, RelativePosition, RelativeSize, PixelSize } from '../lib/geometry'
import { actionsForStatus, statusHint, type TaskAction, type TaskActionTarget } from '../lib/taskStatus'
import { filterTrayItems } from '../lib/tray'

/** STALE_VERSION 的固定提示（任务书要求文案）。 */
export const STALE_VERSION_MESSAGE = '这张便签在别处被改过，已刷新到最新位置'
/** BUSY 的固定提示；只提示可重试，不做自动重试。 */
export const BUSY_MESSAGE = '数据库忙，请重试'

/** 一次拖拽的暂态：来源、跟随指针的尺寸/偏移、当前落点与是否悬停在便签框图标上。 */
export interface DragState {
  kind: 'tray' | 'board'
  item: ItemDto | null
  card: BoardCardDto | null
  sizePx: PixelSize
  pointer: Point
  grab: Point
  drop: RelativePosition | null
  overTray: boolean
  overDock: boolean
}

/**
 * 把数据源错误落成可展示中文；非 BoardDataError（如传输层异常）保留原文。
 * 错误码 → 提示的映射集中在这里，组件只读 `lastError`。
 */
function mapDataError(error: unknown): string {
  if (!isBoardDataError(error)) {
    return error instanceof Error ? error.message : String(error)
  }
  switch (error.code) {
    case 'STALE_VERSION':
      return STALE_VERSION_MESSAGE
    case 'BUSY':
      return BUSY_MESSAGE
    case 'IO_FAILED':
      return `数据库不可用：${error.message}`
    case 'INVALID_INPUT':
    case 'API_FAILED':
    case 'REFERENCED':
    case 'NOT_IMPLEMENTED':
      return error.message
    default:
      return error.message
  }
}

/** 从 STALE_VERSION 的 conflict 里取出最新卡（主进程 board.move 带的是 BoardCardDto）。 */
function extractConflictCard(conflict: unknown): BoardCardDto | null {
  if (typeof conflict !== 'object' || conflict === null) return null
  const candidate = conflict as Partial<BoardCardDto>
  if (
    typeof candidate.id !== 'string' ||
    typeof candidate.itemId !== 'string' ||
    typeof candidate.x !== 'number' ||
    typeof candidate.y !== 'number' ||
    typeof candidate.w !== 'number' ||
    typeof candidate.h !== 'number' ||
    typeof candidate.zOrder !== 'number' ||
    typeof candidate.version !== 'number'
  ) {
    return null
  }
  return candidate as BoardCardDto
}

function sortCards(cards: BoardCardDto[]): BoardCardDto[] {
  return [...cards].sort((a, b) => {
    if (a.zOrder !== b.zOrder) return a.zOrder - b.zOrder
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  })
}

export const useBoardStore = defineStore('board', () => {
  // 数据源不在响应式范围里（只是方法集合），页面通过 init 注入。
  let dataSource: BoardDataSource | null = null
  /** 资源计数/详情资源区走既有 ResourceDataSource（p0z 的 listForItem）。 */
  let resourceSource: ResourceDataSource = resourceDataSource

  const today = ref<Day>('')
  const currentDay = ref<Day>('')
  const cards = ref<BoardCardDto[]>([])
  const trayItems = ref<ItemDto[]>([])
  const trayOpen = ref(false)
  const createOpen = ref(false)
  const loading = ref(false)
  const saving = ref(false)
  const ready = ref(false)
  const lastError = ref<string | null>(null)
  const dragState = ref<DragState | null>(null)
  /** 卡片引用的事项（含按日状态）：来自 getBoard 的视图数据、框列表与新建/放置结果。 */
  const itemsById = ref<Record<string, BoardItemDto>>({})
  /** 文档卡引用的文档（正文唯一真源；保存后同步所有引用）。 */
  const documentsById = ref<Record<string, DocumentDto>>({})
  /** 文档全文窗。 */
  const documentOpen = ref(false)
  const documentId = ref('')
  const documentDetail = ref<DocumentDetailDto | null>(null)
  const documentLoading = ref(false)
  const documentSaving = ref(false)
  const documentError = ref<string | null>(null)
  const documentStale = ref(false)
  const documentHint = ref<string | null>(null)
  const documentResetToken = ref(0)
  const documentReadonly = ref(false)
  const documentReadonlyReason = ref('')
  /** 文档卡默认尺寸（相对板面；本轮不做缩放拖角，固定比例，汇报说明）。 */
  const DOCUMENT_CARD_W = 0.24
  const DOCUMENT_CARD_H = 0.3
  /** 详情面板状态（任务详情 / 执行记录）。 */
  const detailOpen = ref(false)
  const detailSection = ref('属性')
  const detailItemId = ref<string>('')
  const detail = ref<ItemDetailDto | null>(null)
  const detailLoading = ref(false)
  const detailSaving = ref(false)
  const detailError = ref<string | null>(null)
  /** 事项关联资源计数（白板卡「关联资源 · N」）。 */
  const workByItem = ref<Record<string, { actualMin: number; workLogCount: number; dayMin?: number }>>({})
  const resourceLabels = ref<Record<string, string>>({})
  const availableResources = ref<ResourceDto[]>([])
  const resourceOptionsLoading = ref(false)
  let resourceRequest = 0
  async function loadResourceOptions() {
    const request = ++resourceRequest
    resourceOptionsLoading.value = true
    availableResources.value = []
    detailResourceMessage.value = null
    try {
      const result = await resourceSource.list({})
      if (request === resourceRequest) availableResources.value = result
    } catch (error) {
      if (request === resourceRequest) detailResourceMessage.value = mapDataError(error)
    } finally {
      if (request === resourceRequest) resourceOptionsLoading.value = false
    }
  }
  async function linkResource(resourceId: string) {
    const itemId = detailItemId.value
    if (!itemId || !resourceId || detailSaving.value) return
    detailSaving.value = true
    try {
      await resourceSource.link({ resourceId, itemId })
      await loadDetailResources(itemId)
      await refreshResourceCounts()
    } catch (error) { detailResourcesError.value = mapDataError(error) }
    finally { detailSaving.value = false }
  }
  function updateTotals(itemId: string, info: ItemDetailDto) {
    const dayMin = info.workLogs.reduce((sum, row) => sum + (row.workDay === currentDay.value ? row.minutes ?? 0 : 0), 0)
    workByItem.value[itemId] = { ...info.totals, dayMin }
  }
  async function linkedEventFor(itemId: string) {
    if (!dataSource) return
    try {
      const note = await dataSource.detail(itemId)
      if (!note.linkedEvent) lastError.value = '日程已删除或关联已解除'
      return note.linkedEvent
    } catch (error) {
      lastError.value = mapDataError(error)
    }
  }

  async function loadCardTotals(itemId: string) {
    if (!dataSource) return
    try {
      const info = await dataSource.detail(itemId)
      const old = workByItem.value[itemId]
      if (!old || info.totals.workLogCount >= old.workLogCount) updateTotals(itemId, info)
    } catch { /* 卡片仍可操作，打开浮窗后可重试读取。 */ }
  }
  const resourceCountByItem = ref<Record<string, number>>({})
  /** 详情面板资源区。 */
  const detailResources = ref<ResourceDto[]>([])
  const detailResourcesLoading = ref(false)
  const detailResourcesError = ref<string | null>(null)
  /** 打开资源的就地提示（成功静默；失败显示可读原因）。 */
  const detailResourceMessage = ref<string | null>(null)
  /** 便签框里的本（未归档，按 trayOrder 排序）。 */
  const books = ref<BookSummaryDto[]>([])
  /** 本内视图（叠放/翻页）状态。 */
  const bookOpen = ref(false)
  const openBookId = ref<string>('')
  const bookDetail = ref<BookDetailDto | null>(null)
  const bookLoading = ref(false)
  const bookSaving = ref(false)
  const bookError = ref<string | null>(null)
  /** 便签框页签：平铺区 / 归档（只读）。 */
  const trayTab = ref<'notes' | 'archived'>('notes')
  const archived = ref<ArchivedItemsDto | null>(null)
  const archivedLoading = ref(false)
  const archivedError = ref<string | null>(null)
  /** 详情面板是否只读（归档项/归档本内子任务）。 */
  const detailReadonly = ref(false)
  /** 本内视图是否只读（从归档页打开）。 */
  const bookReadonly = ref(false)
  /** 本内视图关闭后回哪个页签。 */
  const bookReturnTab = ref<'notes' | 'archived'>('notes')

  /**
   * 本内视图实际可见的子任务：叠放只展示「还在本里」的（当前板上已取出的子任务不重复出现；
   * 拖回框图标收纳后自动回到叠层）。计数仍用服务端 BookSummaryDto（总数含已取出的）。
   */
  const bookChildren = computed<ItemDto[]>(() => {
    const detail = bookDetail.value
    if (detail === null) return []
    const placed = new Set(cards.value.map((card) => card.itemId))
    return detail.children.filter((child) => !placed.has(child.id))
  })

  const trayList = computed(() => filterTrayItems(trayItems.value, cards.value))
  /** 平铺区条目：单张便签与本按 trayOrder 合并。 */
  const trayEntries = computed(() => mergeTrayEntries(trayList.value, books.value))
  const showTray = computed(() => trayOpen.value && dragState.value?.kind !== 'tray')
  const isDragging = computed(() => dragState.value !== null)
  const canGoPrevious = computed(
    () => currentDay.value !== '' && today.value !== '' && canBoardStep(currentDay.value, today.value, -1),
  )
  const canGoNext = computed(
    () => currentDay.value !== '' && today.value !== '' && canBoardStep(currentDay.value, today.value, 1),
  )

  /** 子任务所属本名：先查框内本列表，再查已打开的本详情；其它事项为 null。 */
  function parentTitleFor(item: ItemDto): string | null {
    if (item.kind !== 'child' || item.parentId === null) return null
    const fromTray = books.value.find((book) => book.id === item.parentId)
    if (fromTray) return fromTray.title
    const opened = bookDetail.value
    if (opened !== null && opened.book.id === item.parentId) return opened.book.title
    return null
  }

  /** 详情面板展示的事项：优先当日板面事项（含该日状态），其次详情读模型。 */
  const detailItem = computed<BoardItemDto | null>(() => {
    if (detailItemId.value === '') return null
    const boardItem = itemsById.value[detailItemId.value]
    if (boardItem) return boardItem
    const loaded = detail.value
    if (loaded !== null) {
      return {
        ...loaded.item,
        statusOnDay: loaded.item.status,
        statusChangeDay: null,
        parentTitle: parentTitleFor(loaded.item),
        // ItemDetailDto 不带 repeatLabel：重复实例的详情面板都从板上卡打开，
        // 走到这里时没有规则文案来源，保持 null 由面板显示「自定义」。
        repeatLabel: null,
      }
    }
    return null
  })
  const detailStatus = computed<TaskStatus>(() => detailItem.value?.statusOnDay ?? 'pending')
  /** 重复实例所属 seriesId（仅 kind==='repeat' 有值；「删除本次」要用）。 */
  const detailSeriesId = computed<string | null>(() => {
    const item = detailItem.value
    if (item === null || item.kind !== 'repeat') return null
    return item.seriesId
  })
  /**
   * 面板可用操作：按当日状态给候选，并剔除「目标状态等于当前整体状态」的项
   * （后端会以 INVALID_INPUT「状态未变化」拒绝，历史板补记时尤其容易撞上）。
   */
  const detailActions = computed<TaskAction[]>(() => {
    const currentStatus = detailItem.value?.status
    return actionsForStatus(detailStatus.value).filter((action) => action.target !== currentStatus)
  })
  const detailHint = computed(() => statusHint(detailStatus.value))
  /** 记录投入的默认发生日：当前板日；未来板回退到今天（且日期控件的 max 也是今天）。 */
  const detailDefaultDay = computed<Day>(() => {
    if (currentDay.value === '') return today.value
    if (today.value !== '' && currentDay.value > today.value) return today.value
    return currentDay.value
  })

  /** 板上事项（含该日生效状态）；缺项时页面画「正文缺失」错误态。 */
  function itemFor(itemId: string): BoardItemDto | null {
    return itemsById.value[itemId] ?? null
  }

  function setResourceSource(source: ResourceDataSource): void {
    resourceSource = source
  }

  function resourceCountFor(itemId: string): number {
    return resourceCountByItem.value[itemId] ?? 0
  }

  /**
   * 刷新当前板面/框内事项的资源计数。只读查询，失败静默为 0（卡面不能因此报错）；
   * 详情资源区失败才在面板内显示原因。
   */
  async function refreshResourceCounts(): Promise<void> {
    const ids = new Set<string>()
    for (const item of Object.values(itemsById.value)) ids.add(item.id)
    for (const item of trayItems.value) ids.add(item.id)
    for (const card of cards.value) if (card.itemId !== null) ids.add(card.itemId)
    if (ids.size === 0) {
      resourceCountByItem.value = {}
      return
    }
    const next: Record<string, number> = {}
    await Promise.all(
      [...ids].map(async (itemId) => {
        try {
          const linked = await resourceSource.listForItem({ itemId })
          next[itemId] = linked.length
          resourceLabels.value[itemId] = linked.map(r => r.name).join('、')
        } catch {
          next[itemId] = 0
        }
      }),
    )
    resourceCountByItem.value = next
  }

  async function loadDetailResources(itemId: string): Promise<void> {
    detailResourcesLoading.value = true
    detailResourcesError.value = null
    try {
      const resources = await resourceSource.listForItem({ itemId })
      if (detailItemId.value === itemId) detailResources.value = resources
    } catch (error) {
      if (detailItemId.value === itemId) detailResourcesError.value = mapDataError(error)
    } finally {
      if (detailItemId.value === itemId) detailResourcesLoading.value = false
    }
  }

  /** 详情面板打开资源：file 打开库内副本、url 交给系统浏览器；失败就地提示。 */
  async function openDetailResource(resourceId: string): Promise<boolean> {
    const resource = detailResources.value.find((entry) => entry.id === resourceId)
    detailResourceMessage.value = null
    if (resource === undefined) {
      detailResourceMessage.value = '资源不存在，请刷新后重试'
      return false
    }
    if (resource.kind === 'markdown') {
      detailResourceMessage.value = 'Markdown 文档请在全文窗查看'
      return false
    }
    try {
      await resourceSource.open({ resourceId })
      return true
    } catch (error) {
      detailResourceMessage.value = mapDataError(error)
      return false
    }
  }

  /** 详情面板解除一条关联：成功后同步资源区与卡上计数。 */
  async function unlinkDetailResource(resourceId: string): Promise<boolean> {
    const itemId = detailItemId.value
    if (!itemId || detailSaving.value) return false
    detailSaving.value = true
    detailResourcesError.value = null
    try {
      await resourceSource.unlink({ resourceId, itemId })
      await loadDetailResources(itemId)
      await refreshResourceCounts()
      return true
    } catch (error) {
      detailResourcesError.value = mapDataError(error)
      return false
    } finally {
      detailSaving.value = false
    }
  }

  /**
   * 合并事项正文。框列表/新建返回的是普通 `ItemDto`，没有按日状态：
   * 历史板卡和回框任务可共用一个 id，不能用框里的最新状态覆盖历史板的按日状态。
   */
  function rememberItems(items: ItemDto[]): void {
    if (items.length === 0) return
    const merged: Record<string, BoardItemDto> = { ...itemsById.value }
    for (const item of items) {
      if (item.returnedFromDay && currentDay.value <= item.returnedFromDay &&
          merged[item.id] && cards.value.some(card => card.itemId === item.id)) continue
      merged[item.id] =
        'statusOnDay' in item
          ? (item as BoardItemDto)
          : {
              ...item,
              statusOnDay: item.status,
              statusChangeDay: null,
              parentTitle: parentTitleFor(item),
              // 重复实例只由数据层物化到板上、不会出现在框/新建返回里；
              // 若真走到这里（例如外部注入），没有规则文案来源，保持 null。
              repeatLabel: null,
            }
    }
    itemsById.value = merged
  }

  async function loadDay(day: Day): Promise<void> {
    if (!dataSource) return
    // 今天的 getBoard 会整理之前的白板，回框列表要在整理完成后读取。
    const snapshot = await dataSource.getBoard(day)
    const [tray, bookTray] = await Promise.all([
      dataSource.listTray(day),
      dataSource.listBookTray(),
    ])
    // 快速连点三角时丢弃过期响应，避免 A 日的卡落到 B 日。
    if (currentDay.value !== day) return
    cards.value = sortCards(snapshot.cards)
    for (const card of cards.value) {
      if (card.itemId) {
        const summary = snapshot.itemsById[card.itemId]?.workSummary
        if (summary) workByItem.value[card.itemId] = summary
        else delete workByItem.value[card.itemId]
      }
    }
    itemsById.value = { ...snapshot.itemsById }
    documentsById.value = { ...(snapshot.documentsById ?? {}) }
    trayItems.value = tray
    books.value = bookTray
    rememberItems(tray)
    void refreshResourceCounts()
  }

  async function refreshTray(): Promise<void> {
    if (!dataSource || currentDay.value === '') return
    const [tray, bookTray] = await Promise.all([
      dataSource.listTray(currentDay.value),
      dataSource.listBookTray(),
    ])
    trayItems.value = tray
    books.value = bookTray
    rememberItems(tray)
    void refreshResourceCounts()
  }

  /**
   * STALE_VERSION 恢复：先提示固定文案，`conflict` 里有最新卡就先覆盖本地卡，
   * 然后重新 `getBoard` 拉取当日快照（含正文与框），回到服务端最新位置。
   * 刷新失败时把原因追加到提示里，卡片本身保留（不静默丢弃）。
   */
  async function recoverFromStaleVersion(error: BoardDataError): Promise<void> {
    lastError.value = STALE_VERSION_MESSAGE
    const latest = extractConflictCard(error.conflict)
    if (latest !== null) {
      cards.value = sortCards(cards.value.map((card) => (card.id === latest.id ? latest : card)))
    }
    try {
      await loadDay(currentDay.value)
    } catch (refreshError) {
      lastError.value = `${STALE_VERSION_MESSAGE}；刷新白板失败：${mapDataError(refreshError)}`
    }
  }

  /** 页面加载：取今日日期，再载入板面和便签框。 */
  async function init(source: BoardDataSource): Promise<void> {
    dataSource = source
    loading.value = true
    lastError.value = null
    try {
      const day = await source.today()
      today.value = day
      currentDay.value = day
      await loadDay(day)
    } catch (error) {
      lastError.value = mapDataError(error)
    } finally {
      loading.value = false
      ready.value = true
    }
  }

  /** 持续开着应用跨过午夜时也整理旧板，保留当前查看日期及未提交的输入。 */
  let syncingDay = false
  async function syncToday(): Promise<void> {
    if (!dataSource || !ready.value || loading.value || saving.value || syncingDay) return
    syncingDay = true
    try {
      const day = await dataSource.today()
      if (day === today.value) return
      if (day === currentDay.value) await loadDay(day)
      else {
        await dataSource.getBoard(day)
        await refreshTray()
      }
      today.value = day
    } catch (error) {
      lastError.value = mapDataError(error)
    } finally {
      syncingDay = false
    }
  }

  /** 昨日/今日/明日的三角切换；边界上不变化。 */
  async function switchDay(delta: -1 | 1): Promise<void> {
    if (!dataSource || today.value === '' || currentDay.value === '') return
    if (detailOpen.value) closeDetail()
    if (bookOpen.value) closeBook()
    if (documentOpen.value) closeDocument()
    const next = stepBoardDay(currentDay.value, today.value, delta)
    if (next === currentDay.value) return
    const previous = currentDay.value
    currentDay.value = next
    cards.value = []
    trayItems.value = []
    loading.value = true
    lastError.value = null
    try {
      await loadDay(next)
    } catch (error) {
      lastError.value = mapDataError(error)
      currentDay.value = previous
      try {
        await loadDay(previous)
      } catch (reloadError) {
        lastError.value = mapDataError(reloadError)
      }
    } finally {
      loading.value = false
    }
  }

  /** 从日历跳转到任意日期（可超出昨天/今天/明天窗口）；返回白板时日期保持不变。 */
  async function openDay(day: Day): Promise<void> {
    if (!dataSource || !isValidDay(day)) return
    if (detailOpen.value) closeDetail()
    if (bookOpen.value) closeBook()
    if (documentOpen.value) closeDocument()
    if (day === currentDay.value) return
    const previous = currentDay.value
    currentDay.value = day
    cards.value = []
    trayItems.value = []
    loading.value = true
    lastError.value = null
    try {
      await loadDay(day)
    } catch (error) {
      lastError.value = mapDataError(error)
      const fallback = previous === '' ? today.value : previous
      currentDay.value = fallback
      try {
        await loadDay(fallback)
      } catch (reloadError) {
        lastError.value = mapDataError(reloadError)
      }
    } finally {
      loading.value = false
    }
  }

  async function finishCreate(item: ItemDto, position?: RelativePosition) {
    rememberItems([item])
    if (position) {
      const opened = trayOpen.value
      const placed = await placeCard(item, position, { w: .215, h: .24 })
      trayOpen.value = opened
      if (!placed) {
        const reason = lastError.value
        await refreshTray()
        lastError.value = '已创建到便签框，放置失败：' + reason
      }
    } else await refreshTray()
    return true
  }

  async function createPlainNote(bodyMd: string, position?: RelativePosition): Promise<boolean> {
    if (!dataSource) return false
    if (bodyMd.trim() === '') {
      lastError.value = '正文不能为空，填写内容后才能创建便签'
      return false
    }
    saving.value = true
    lastError.value = null
    try {
      const item = await dataSource.createPlainNote({ bodyMd })
      return await finishCreate(item, position)
    } catch (error) {
      lastError.value = mapDataError(error)
      return false
    } finally {
      saving.value = false
    }
  }

  /** 新建独立任务（kind='task'）：入框末位；失败时保留面板已填内容并显示原因。 */
  async function createTask(input: CreateTaskInput, position?: RelativePosition): Promise<boolean> {
    if (!dataSource) return false
    if (input.title.trim() === '') {
      lastError.value = '任务名不能为空，请填写任务名后再创建'
      return false
    }
    saving.value = true
    lastError.value = null
    try {
      const item = await dataSource.createTask(input)
      return await finishCreate(item, position)
    } catch (error) {
      lastError.value = mapDataError(error)
      return false
    } finally {
      saving.value = false
    }
  }

  /** 从便签框拖出并放置到板上；成功后框自动重新展开。 */
  async function placeCard(
    item: ItemDto,
    position: RelativePosition,
    size: RelativeSize,
  ): Promise<boolean> {
    if (!dataSource || currentDay.value === '') return false
    const day = currentDay.value
    saving.value = true
    lastError.value = null
    try {
      const card = await dataSource.place({
        day,
        itemId: item.id,
        x: position.x,
        y: position.y,
        w: size.w,
        h: size.h,
      })
      if (currentDay.value === day) {
        cards.value = sortCards([...cards.value.filter((existing) => existing.id !== card.id), card])
        void loadCardTotals(item.id)
        trayOpen.value = true
      }
      rememberItems([item])
      await refreshTray()
      return true
    } catch (error) {
      lastError.value = mapDataError(error)
      return false
    } finally {
      saving.value = false
    }
  }

  /** 松手立即停在落点，避免等待数据库写入时闪回原位。 */
  async function moveCard(card: BoardCardDto, position: RelativePosition): Promise<boolean> {
    if (!dataSource) return false
    saving.value = true
    lastError.value = null
    try {
      cards.value = cards.value.map(row => row.id === card.id ? { ...row, ...position } : row)
      const updated = await dataSource.move({
        cardId: card.id,
        x: position.x,
        y: position.y,
        expectedVersion: card.version,
      })
      cards.value = sortCards(
        cards.value.map((existing) => (existing.id === updated.id ? updated : existing)),
      )
      return true
    } catch (error) {
      cards.value = cards.value.map(row => row.id === card.id && row.version === card.version ? card : row)
      if (isBoardDataError(error) && error.code === 'STALE_VERSION') {
        await recoverFromStaleVersion(error)
      } else {
        lastError.value = mapDataError(error)
      }
      return false
    } finally {
      saving.value = false
    }
  }

  /** 松手缩放：只提交 w/h，坐标用服务端返回（夹紧可能改 x/y 也不由前端改）。 */
  async function resizeCard(
    card: BoardCardDto,
    size: { w: number; h: number },
  ): Promise<boolean> {
    if (!dataSource) return false
    saving.value = true
    lastError.value = null
    try {
      const updated = await dataSource.resizeCard({
        cardId: card.id,
        w: size.w,
        h: size.h,
        expectedVersion: card.version,
      })
      cards.value = sortCards(
        cards.value.map((existing) => (existing.id === updated.id ? updated : existing)),
      )
      return true
    } catch (error) {
      if (isBoardDataError(error) && error.code === 'STALE_VERSION') {
        await recoverFromStaleVersion(error)
      } else {
        lastError.value = mapDataError(error)
      }
      return false
    } finally {
      saving.value = false
    }
  }

  /** 拖到左下便签框图标：仅移除该日摆放，内容保留并回到框末位。 */
  async function recycleCard(card: BoardCardDto): Promise<boolean> {
    if (!dataSource || currentDay.value === '') return false
    const day = currentDay.value
    saving.value = true
    lastError.value = null
    try {
      if (card.docId !== null) {
        // 文档卡：只移除该日引用，不删除文档与其它日卡片（R26）。
        await dataSource.removeDocument({ day, docId: card.docId })
        if (currentDay.value === day) {
          cards.value = cards.value.filter((existing) => existing.id !== card.id)
        }
        return true
      }
      if (card.itemId === null) return false
      await dataSource.remove({ day, itemId: card.itemId })
      if (currentDay.value === day) {
        cards.value = cards.value.filter((existing) => existing.id !== card.id)
      }
      await refreshTray()
      return true
    } catch (error) {
      lastError.value = mapDataError(error)
      return false
    } finally {
      saving.value = false
    }
  }

  /** 文档卡当前正文快照（按 docId 查）。 */
  function documentFor(docId: string): DocumentDto | null {
    return documentsById.value[docId] ?? null
  }

  function rememberDocuments(documents: DocumentDto[]): void {
    if (documents.length === 0) return
    const merged = { ...documentsById.value }
    for (const document of documents) merged[document.id] = document
    documentsById.value = merged
  }

  function canEditDocument(document: DocumentDto): boolean {
    return document.archived || document.homeDay === currentDay.value
  }

  /** 打开全文窗：拉详情并计算只读原因（未归档且不在 homeDay → 只读）。 */
  async function openDocument(docId: string): Promise<void> {
    if (!dataSource) return
    documentId.value = docId
    documentOpen.value = true
    documentDetail.value = null
    documentLoading.value = true
    documentSaving.value = false
    documentError.value = null
    documentStale.value = false
    documentHint.value = null
    try {
      const detail = await dataSource.documentDetail(docId)
      if (documentId.value !== docId) return
      documentDetail.value = detail
      rememberDocuments([detail.doc])
      documentReadonly.value = !canEditDocument(detail.doc)
      documentReadonlyReason.value = documentReadonly.value
        ? `未归档文档只能在所属白板（${detail.doc.homeDay}）编辑`
        : ''
    } catch (error) {
      if (documentId.value === docId) documentError.value = mapDataError(error)
    } finally {
      if (documentId.value === docId) documentLoading.value = false
    }
  }

  function closeDocument(): void {
    documentOpen.value = false
    documentId.value = ''
    documentDetail.value = null
    documentLoading.value = false
    documentSaving.value = false
    documentError.value = null
    documentStale.value = false
    documentHint.value = null
    documentReadonly.value = false
    documentReadonlyReason.value = ''
  }

  /** 只重拉详情，不动全文窗里未保存的输入（STALE 时保住用户内容）。 */
  async function refreshDocument(): Promise<void> {
    if (!dataSource || documentId.value === '') return
    const docId = documentId.value
    try {
      const detail = await dataSource.documentDetail(docId)
      if (documentId.value !== docId) return
      documentDetail.value = detail
      rememberDocuments([detail.doc])
      documentReadonly.value = !canEditDocument(detail.doc)
      documentReadonlyReason.value = documentReadonly.value
        ? `未归档文档只能在所属白板（${detail.doc.homeDay}）编辑`
        : ''
    } catch (error) {
      if (documentId.value === docId) documentError.value = mapDataError(error)
    }
  }

  async function saveDocumentSnapshot(title: string, bodyMd: string): Promise<boolean> {
    if (!dataSource || documentDetail.value === null) return false
    const current = documentDetail.value.doc
    documentSaving.value = true
    documentError.value = null
    try {
      const saved = await dataSource.documentSave({
        id: current.id,
        homeDay: current.homeDay,
        title,
        bodyMd,
        expectedVersion: current.version,
      })
      rememberDocuments([saved])
      documentDetail.value = { ...(documentDetail.value as DocumentDetailDto), doc: saved }
      documentStale.value = false
      await refreshDocument()
      return true
    } catch (error) {
      if (isBoardDataError(error) && error.code === 'STALE_VERSION') {
        // 关键：不丢输入。先刷新服务端最新版本，由对话框提供“覆盖保存/放弃”。
        await refreshDocument()
        documentStale.value = true
        documentError.value = '这篇文档已在别处更新，已刷新'
      } else {
        documentError.value = mapDataError(error)
      }
      return false
    } finally {
      documentSaving.value = false
    }
  }

  /** STALE 后覆盖保存：用最新版本号 + 对话框里用户当前的输入。 */
  async function overwriteDocument(title: string, bodyMd: string): Promise<boolean> {
    if (!dataSource || documentDetail.value === null) return false
    documentSaving.value = true
    documentError.value = null
    try {
      await refreshDocument()
      if (documentDetail.value === null) return false
      const latest = documentDetail.value.doc
      const saved = await dataSource.documentSave({
        id: latest.id,
        homeDay: latest.homeDay,
        title,
        bodyMd,
        expectedVersion: latest.version,
      })
      rememberDocuments([saved])
      documentDetail.value = { ...(documentDetail.value as DocumentDetailDto), doc: saved }
      documentStale.value = false
      await refreshDocument()
      return true
    } catch (error) {
      documentError.value = isBoardDataError(error) && error.code === 'STALE_VERSION'
        ? '文档又更新了，请再确认一次'
        : mapDataError(error)
      return false
    } finally {
      documentSaving.value = false
    }
  }

  /** STALE 后放弃本地修改：刷新到服务端最新并重置对话框输入。 */
  async function discardDocumentChanges(): Promise<void> {
    documentStale.value = false
    documentError.value = null
    await refreshDocument()
    documentResetToken.value += 1
  }

  async function archiveDocument(): Promise<boolean> {
    if (!dataSource || documentDetail.value === null) return false
    const current = documentDetail.value.doc
    documentSaving.value = true
    documentError.value = null
    try {
      const archived = await dataSource.documentArchive({
        id: current.id,
        expectedVersion: current.version,
      })
      rememberDocuments([archived])
      documentDetail.value = { ...(documentDetail.value as DocumentDetailDto), doc: archived }
      documentHint.value = '已归档，可在其它日期引用'
      documentStale.value = false
      await refreshDocument()
      return true
    } catch (error) {
      if (isBoardDataError(error) && error.code === 'STALE_VERSION') {
        await refreshDocument()
        documentError.value = '这篇文档已在别处更新，已刷新'
      } else {
        documentError.value = mapDataError(error)
      }
      return false
    } finally {
      documentSaving.value = false
    }
  }

  /** 新建文档并落到当前板日（homeDay=当前板日）。 */
  async function createDocument(title: string, bodyMd: string): Promise<boolean> {
    if (!dataSource || currentDay.value === '') return false
    const day = currentDay.value
    saving.value = true
    lastError.value = null
    try {
      const document = await dataSource.documentCreate({ homeDay: day, title, bodyMd })
      rememberDocuments([document])
      const count = cards.value.length
      const card = await dataSource.placeDocument({
        day,
        docId: document.id,
        x: Math.min(0.08 + (count % 3) * 0.26, 1 - DOCUMENT_CARD_W),
        y: Math.min(0.12 + Math.floor(count / 3) * 0.32, 1 - DOCUMENT_CARD_H),
        w: DOCUMENT_CARD_W,
        h: DOCUMENT_CARD_H,
      })
      if (currentDay.value === day) {
        cards.value = sortCards([...cards.value.filter((existing) => existing.id !== card.id), card])
      }
      return true
    } catch (error) {
      lastError.value = mapDataError(error)
      return false
    } finally {
      saving.value = false
    }
  }

  /** 新建文档并落到指定日（跨页新建用；不强制切页）。 */
  async function createDocumentOn(day: Day, title: string, bodyMd: string): Promise<boolean> {
    if (!dataSource || !isValidDay(day)) return false
    saving.value = true
    lastError.value = null
    try {
      const document = await dataSource.documentCreate({ homeDay: day, title, bodyMd })
      rememberDocuments([document])
      const count = currentDay.value === day ? cards.value.length : 0
      const card = await dataSource.placeDocument({
        day,
        docId: document.id,
        x: Math.min(0.08 + (count % 3) * 0.26, 1 - DOCUMENT_CARD_W),
        y: Math.min(0.12 + Math.floor(count / 3) * 0.32, 1 - DOCUMENT_CARD_H),
        w: DOCUMENT_CARD_W,
        h: DOCUMENT_CARD_H,
      })
      if (currentDay.value === day) {
        cards.value = sortCards([...cards.value.filter((existing) => existing.id !== card.id), card])
      }
      return true
    } catch (error) {
      lastError.value = mapDataError(error)
      return false
    } finally {
      saving.value = false
    }
  }

  /** 把既有文档引用到某日（已归档可跨日；未归档只能 homeDay，失败保留原因）。 */
  async function placeDocumentOn(day: Day, docId: string): Promise<boolean> {
    if (!dataSource || !isValidDay(day)) return false
    saving.value = true
    lastError.value = null
    try {
      const count = currentDay.value === day ? cards.value.length : 0
      const card = await dataSource.placeDocument({
        day,
        docId,
        x: Math.min(0.08 + (count % 3) * 0.26, 1 - DOCUMENT_CARD_W),
        y: Math.min(0.12 + Math.floor(count / 3) * 0.32, 1 - DOCUMENT_CARD_H),
        w: DOCUMENT_CARD_W,
        h: DOCUMENT_CARD_H,
      })
      if (currentDay.value === day) {
        cards.value = sortCards([...cards.value.filter((existing) => existing.id !== card.id), card])
      }
      return true
    } catch (error) {
      lastError.value = mapDataError(error)
      return false
    } finally {
      saving.value = false
    }
  }

  /** 打开任务详情：先占位打开并拉 `item.detail`；失败在面板内就地显示原因。 */
  async function openDetail(itemId: string, options: { readonly?: boolean; section?: string } = {}): Promise<void> {
    if (!dataSource) return
    detailSection.value = options.section ?? '属性'
    detailOpen.value = true
    detailItemId.value = itemId
    detailReadonly.value = options.readonly ?? false
    detail.value = null
    detailError.value = null
    detailResources.value = []
    detailResourcesError.value = null
    detailLoading.value = true
    try {
      const next = await dataSource.detail(itemId)
      if (detailItemId.value === itemId) {
        detail.value = next
        updateTotals(itemId, next)
        void loadDetailResources(itemId)
      }
    } catch (error) {
      if (detailItemId.value === itemId) detailError.value = mapDataError(error)
    } finally {
      if (detailItemId.value === itemId) detailLoading.value = false
    }
  }

  function closeDetail(): void {
    detailOpen.value = false
    detailItemId.value = ''
    detail.value = null
    detailReadonly.value = false
    detailError.value = null
    detailLoading.value = false
    detailSaving.value = false
    detailResources.value = []
    detailResourcesError.value = null
    detailResourcesLoading.value = false
    detailResourceMessage.value = null
  }

  /** 重新拉当前面板事项的读模型（写入成功后刷新汇总/复盘/版本号）。 */
  async function refreshDetail(): Promise<void> {
    if (!dataSource || detailItemId.value === '') return
    const itemId = detailItemId.value
    try {
      const next = await dataSource.detail(itemId)
      if (detailItemId.value === itemId) {
        detail.value = next
        updateTotals(itemId, next)
        detailError.value = null
      }
    } catch (error) {
      if (detailItemId.value === itemId) detailError.value = mapDataError(error)
    }
  }

  /** 当前白板已不在新规则内时，定位到首个有效日期。 */
  async function updateTaskRule(input: UpdateTaskRuleInput): Promise<string | null> {
    if (!dataSource) return '白板还未就绪'
    try {
      const first = await dataSource.updateTaskRule(input)
      try {
        await refreshBoardSnapshot()
        if (!Object.values(itemsById.value).some(i => i.seriesId === input.seriesId)) await openDay(first)
      } catch (error) {
        lastError.value = '重复日期已保存，刷新失败：' + mapDataError(error)
      }
      return null
    } catch (error) {
      if (isBoardDataError(error) && error.code === 'STALE_VERSION') await Promise.allSettled([refreshBoardSnapshot()])
      return mapDataError(error)
    }
  }

  async function updateContent(input: UpdateContentInput): Promise<string | null> {
    if (!dataSource) return '白板还未就绪'
    try {
      await dataSource.updateContent(input)
    } catch (error) {
      if (isBoardDataError(error) && error.code === 'STALE_VERSION') {
        await Promise.allSettled([refreshBoardSnapshot(), refreshBookDetail()])
      }
      return mapDataError(error)
    }
    try {
      await Promise.all([refreshBoardSnapshot(), refreshBookDetail()])
    } catch (error) {
      lastError.value = '修改已保存，刷新失败：' + mapDataError(error)
    }
    return null
  }

  async function refreshBoardSnapshot(): Promise<void> {
    if (currentDay.value === '') return
    await loadDay(currentDay.value)
  }

  /** 任务端改/清期限：只改 dueDay；STALE 提示并重拉，不覆盖本地。 */
  async function updateDeadline(dueDay: Day | null, priority?: number, dueTime?: string | null): Promise<boolean> {
    if (!dataSource || detailItem.value === null) return false
    const itemId = detailItem.value.id
    const expectedVersion = detailItem.value.version
    detailSaving.value = true
    detailError.value = null
    try {
      const updated = await dataSource.updateDeadline({ itemId, dueDay, expectedVersion, ...(dueTime === undefined ? {} : { dueTime }), ...(priority === undefined ? {} : { priority }) })
      const boardItem = itemsById.value[itemId]
      if (boardItem !== undefined) {
        itemsById.value = {
          ...itemsById.value,
          [itemId]: { ...boardItem, priority: updated.priority, dueDay: updated.dueDay, dueTime: updated.dueTime, version: updated.version },
        }
      }
      await refreshDetail()
      await refreshBoardSnapshot()
      return true
    } catch (error) {
      if (isBoardDataError(error) && error.code === 'STALE_VERSION') {
        await refreshDetail()
        await refreshBoardSnapshot()
        // refreshDetail 成功会清空 detailError：STALE 提示必须放在重拉之后。
        detailError.value = STALE_VERSION_MESSAGE
      } else {
        detailError.value = mapDataError(error)
      }
      return false
    } finally {
      detailSaving.value = false
    }
  }

  /** 完成／取消／撤销（按发生日 = 当前板日）；成功后重新拉快照并刷新面板。 */
  async function transitionTask(target: TaskActionTarget): Promise<boolean> {
    if (!dataSource || detailItemId.value === '' || detailItem.value === null) return false
    if (currentDay.value === '') return false
    if (today.value !== '' && currentDay.value > today.value) {
      detailError.value = '未来日期不能修改任务状态'
      return false
    }
    const itemId = detailItemId.value
    detailSaving.value = true
    detailError.value = null
    try {
      await dataSource.transition({
        itemId,
        target,
        effectiveDay: currentDay.value,
        expectedVersion: detailItem.value.version,
      })
      await refreshBoardSnapshot()
      await refreshDetail()
      // 子任务完成/取消会改变本卡片计数，刷新框内本列表；本内视图开着时一起刷新。
      await refreshTray()
      if (bookOpen.value) await refreshBookDetail()
      return true
    } catch (error) {
      const message = mapDataError(error)
      detailError.value = message
      if (isBoardDataError(error) && error.code === 'STALE_VERSION') {
        try {
          await refreshBoardSnapshot()
          await refreshDetail()
        } catch {
          // 刷新失败时保留原始错误提示；卡片仍显示刷新前状态，不静默丢弃。
        }
        // refreshDetail 成功会清空错误位，这里恢复本次操作的可读原因。
        detailError.value = message
      }
      return false
    } finally {
      detailSaving.value = false
    }
  }

  /** 记录一次实际投入；成功后刷新详情（汇总与复盘列表），不改白板状态。 */
  async function recordWork(input: WorkLogInput): Promise<boolean> {
    if (!dataSource) return false
    detailSaving.value = true
    detailError.value = null
    try {
      await dataSource.record(input)
      await refreshDetail()
      return true
    } catch (error) {
      detailError.value = mapDataError(error)
      return false
    } finally {
      detailSaving.value = false
    }
  }

  /** 新建重复规则：成功后数据层会物化起始日实例，重拉当前板面与框。 */
  async function createRepeat(input: CreateRepeatInput): Promise<boolean> {
    if (!dataSource) return false
    saving.value = true
    lastError.value = null
    try {
      await dataSource.createRepeat(input)
      // 数据层在 board.get 时物化当天实例：整页重拉（板 + 框 + 本）。
      await loadDay(currentDay.value)
      return true
    } catch (error) {
      lastError.value = mapDataError(error)
      return false
    } finally {
      saving.value = false
    }
  }

  /**
   * 删除这一次（重复实例）：`series.skip({ seriesId, originDay })`，
   * 成功后卡片从板面消失并重拉快照；listTray 不受影响（实例从不在框里）。
   */
  async function skipRepeatInstance(): Promise<boolean> {
    if (!dataSource) return false
    const item = detailItem.value
    const seriesId = detailSeriesId.value
    if (item === null || item.kind !== 'repeat' || seriesId === null) {
      detailError.value = '缺少重复规则信息，暂时无法删除本次'
      return false
    }
    detailSaving.value = true
    detailError.value = null
    try {
      await dataSource.skipRepeat({ seriesId, originDay: item.originDay })
      closeDetail()
      await loadDay(currentDay.value)
      return true
    } catch (error) {
      detailError.value = mapDataError(error)
      return false
    } finally {
      detailSaving.value = false
    }
  }

  /**
   * 恢复归档事项（仅 readonly 详情）：成功后关闭详情、重拉归档列表与当前板/框。
   * `change === null` 表示未改状态，本方法不本地猜状态，只以重拉结果为准。
   */
  async function restoreArchivedItem(): Promise<boolean> {
    if (!dataSource || detail.value === null) return false
    const item = detail.value.item
    if (!item.archived) {
      detailError.value = '只有已归档的内容可以恢复'
      return false
    }
    detailSaving.value = true
    detailError.value = null
    try {
      await dataSource.restore({ itemId: item.id, expectedVersion: item.version })
      closeDetail()
      await loadArchived()
      await loadDay(currentDay.value)
      return true
    } catch (error) {
      if (isBoardDataError(error) && error.code === 'STALE_VERSION') {
        const message = ARCHIVE_STALE_MESSAGE
        detailError.value = message
        await refreshDetail()
        await loadArchived()
        // refreshDetail 成功会清空错误位；恢复本次提示，面板保持打开。
        if (detailOpen.value) detailError.value = message
      } else {
        detailError.value = mapDataError(error)
      }
      return false
    } finally {
      detailSaving.value = false
    }
  }

  async function deleteTrayItem(item: ItemDto): Promise<boolean> {
    if (!dataSource || saving.value || !trayList.value.some(row => row.id === item.id)) return false
    saving.value = true
    lastError.value = null
    try {
      await dataSource.delete({ itemId: item.id, expectedVersion: item.version, trayDay: currentDay.value })
      if (detailItemId.value === item.id) closeDetail()
      trayItems.value = trayItems.value.filter(row => row.id !== item.id)
      cards.value = cards.value.filter(card => card.itemId !== item.id)
      return true
    } catch (error) {
      lastError.value = mapDataError(error)
      return false
    } finally {
      saving.value = false
    }
  }

  /** 永久删除归档事项：成功后关闭详情、重拉归档列表与板面（卡片/记录级联已由数据层处理）。 */
  async function deleteArchivedItem(): Promise<boolean> {
    if (!dataSource || detail.value === null) return false
    const item = detail.value.item
    if (!item.archived) {
      detailError.value = '只有已归档的内容可以删除'
      return false
    }
    detailSaving.value = true
    detailError.value = null
    try {
      await dataSource.delete({ itemId: item.id, expectedVersion: item.version })
      closeDetail()
      await loadArchived()
      await loadDay(currentDay.value)
      return true
    } catch (error) {
      if (isBoardDataError(error) && error.code === 'STALE_VERSION') {
        const message = ARCHIVE_STALE_MESSAGE
        detailError.value = message
        await refreshDetail()
        await loadArchived()
        // refreshDetail 成功会清空错误位；恢复本次提示，面板保持打开。
        if (detailOpen.value) detailError.value = message
      } else {
        detailError.value = mapDataError(error)
      }
      return false
    } finally {
      detailSaving.value = false
    }
  }

  /** 恢复归档本：成功后关闭本内视图、重拉归档列表与框/板。 */
  async function restoreArchivedBook(): Promise<boolean> {
    if (!dataSource || bookDetail.value === null) return false
    const book = bookDetail.value.book
    if (!book.archived) {
      bookError.value = '只有已归档的便签本可以恢复'
      return false
    }
    bookSaving.value = true
    bookError.value = null
    try {
      await dataSource.restore({ itemId: book.id, expectedVersion: book.version })
      closeBook()
      await loadArchived()
      await loadDay(currentDay.value)
      return true
    } catch (error) {
      if (isBoardDataError(error) && error.code === 'STALE_VERSION') {
        const message = ARCHIVE_STALE_MESSAGE
        bookError.value = message
        await refreshBookDetail()
        await loadArchived()
        // refreshBookDetail 成功会清空错误位；恢复本次提示，本内视图保持打开。
        if (bookOpen.value) bookError.value = message
      } else {
        bookError.value = mapDataError(error)
      }
      return false
    } finally {
      bookSaving.value = false
    }
  }

  /** 永久删除便签本（连带子任务）：成功后关闭本内视图、重拉归档列表与框/板。 */
  async function deleteArchivedBook(): Promise<boolean> {
    if (!dataSource || bookDetail.value === null) return false
    const book = bookDetail.value.book
    if (bookSaving.value) return false
    const children = bookDetail.value.children
    bookSaving.value = true
    bookError.value = null
    try {
      await dataSource.delete({
        itemId: book.id, expectedVersion: book.version,
        ...(!book.archived ? { activeBookChildCount: children.length } : {}),
      })
      if (children.some(child => child.id === detailItemId.value)) closeDetail()
      closeBook()
      await loadArchived()
      await loadDay(currentDay.value)
      return true
    } catch (error) {
      if (isBoardDataError(error) && error.code === 'STALE_VERSION') {
        const message = ARCHIVE_STALE_MESSAGE
        bookError.value = message
        await refreshBookDetail()
        await loadArchived()
        // refreshBookDetail 成功会清空错误位；恢复本次提示，本内视图保持打开。
        if (bookOpen.value) bookError.value = message
      } else {
        bookError.value = mapDataError(error)
      }
      return false
    } finally {
      bookSaving.value = false
    }
  }

  /** 新建便签本：成功后刷新框（本进框末位）。 */
  async function createBook(input: CreateBookInput): Promise<boolean> {
    if (!dataSource) return false
    saving.value = true
    lastError.value = null
    try {
      await dataSource.createBook(input)
      await refreshTray()
      return true
    } catch (error) {
      lastError.value = mapDataError(error)
      return false
    } finally {
      saving.value = false
    }
  }

  /** 归档列表（只读）：进归档页时拉一次；失败就地显示原因。 */
  async function loadArchived(): Promise<void> {
    if (!dataSource) return
    archivedLoading.value = true
    archivedError.value = null
    try {
      archived.value = await dataSource.listArchived()
    } catch (error) {
      archivedError.value = mapDataError(error)
    } finally {
      archivedLoading.value = false
    }
  }

  /**
   * 切换便签框页签：便签 / 归档。
   * 归档是只读视图；切回便签不重新拉平铺区（DOM 保持挂载，滚动位置自然保留）。
   */
  async function setTrayTab(tab: 'notes' | 'archived'): Promise<void> {
    if (trayTab.value === tab) return
    if (detailOpen.value) closeDetail()
    if (bookOpen.value) closeBook()
    trayTab.value = tab
    if (tab === 'archived') await loadArchived()
  }

  /** 打开归档事项详情（只读，不提供记录/状态操作）。 */
  async function openArchivedItem(itemId: string): Promise<void> {
    await openDetail(itemId, { readonly: true })
  }

  /** 打开归档便签本的本内视图（只读，不提供添加/整本确认）。 */
  async function openArchivedBook(bookId: string): Promise<void> {
    await openBook(bookId, { readonly: true, returnTab: 'archived' })
  }

  /** 打开本内视图：拉 `book.detail`（children 顺序即叠放顺序）。 */
  async function openBook(
    bookId: string,
    options: { readonly?: boolean; returnTab?: 'notes' | 'archived' } = {},
  ): Promise<void> {
    if (!dataSource) return
    bookReadonly.value = options.readonly ?? false
    bookReturnTab.value = options.returnTab ?? 'notes'
    bookOpen.value = true
    openBookId.value = bookId
    bookDetail.value = null
    bookError.value = null
    bookLoading.value = true
    try {
      const detail = await dataSource.bookDetail(bookId)
      if (openBookId.value === bookId) bookDetail.value = detail
    } catch (error) {
      if (openBookId.value === bookId) bookError.value = mapDataError(error)
    } finally {
      if (openBookId.value === bookId) bookLoading.value = false
    }
  }

  function closeBook(): void {
    bookOpen.value = false
    openBookId.value = ''
    bookDetail.value = null
    bookError.value = null
    bookLoading.value = false
    bookSaving.value = false
    bookReadonly.value = false
    trayTab.value = bookReturnTab.value
    bookReturnTab.value = 'notes'
  }

  /** 重新拉当前打开的本详情（加子任务/计数变化/STALE 后刷新）。 */
  async function refreshBookDetail(): Promise<void> {
    if (!dataSource || openBookId.value === '') return
    const bookId = openBookId.value
    try {
      const detail = await dataSource.bookDetail(bookId)
      if (openBookId.value === bookId) {
        bookDetail.value = detail
        bookError.value = null
      }
    } catch (error) {
      if (openBookId.value === bookId) bookError.value = mapDataError(error)
    }
  }

  /** 本内「＋ 添加子任务」：成功后刷新本详情与框内计数。 */
  async function addBookChild(title: string): Promise<boolean> {
    if (!dataSource || openBookId.value === '') return false
    if (title.trim() === '') {
      bookError.value = '子任务名不能为空'
      return false
    }
    const input: AddChildInput = { bookId: openBookId.value, title: title.trim() }
    bookSaving.value = true
    bookError.value = null
    try {
      await dataSource.addBookChild(input)
      await refreshBookDetail()
      await refreshTray()
      return true
    } catch (error) {
      bookError.value = mapDataError(error)
      return false
    } finally {
      bookSaving.value = false
    }
  }

  /**
   * 整本确认归档：回传用户看到的 `remainingCount`。
   * STALE_VERSION（完成情况已变化）→ 提示并重拉本详情，不静默归档；成功→本从框内移除。
   */
  async function confirmBookDone(confirmedRemaining: number): Promise<boolean> {
    if (!dataSource || openBookId.value === '' || bookDetail.value === null) return false
    const bookId = openBookId.value
    bookSaving.value = true
    bookError.value = null
    try {
      await dataSource.confirmBookDone({
        bookId,
        expectedVersion: bookDetail.value.book.version,
        confirmedRemaining,
      })
      closeBook()
      await refreshTray()
      return true
    } catch (error) {
      if (isBoardDataError(error) && error.code === 'STALE_VERSION') {
        const message = '本的完成情况已变化，已刷新'
        bookError.value = message
        await refreshBookDetail()
        await refreshTray()
        // refreshBookDetail 成功会清空错误位，这里恢复本次操作的可读原因（不静默归档）。
        if (bookOpen.value) bookError.value = message
      } else {
        bookError.value = mapDataError(error)
      }
      return false
    } finally {
      bookSaving.value = false
    }
  }

  function beginDrag(state: DragState): void {
    dragState.value = state
  }

  function updateDrag(patch: Partial<DragState>): void {
    if (!dragState.value) return
    dragState.value = { ...dragState.value, ...patch }
  }

  function endDrag(): void {
    dragState.value = null
  }

  function openTray(): void {
    trayOpen.value = true
  }

  function closeTray(): void {
    trayOpen.value = false
  }

  function toggleTray(): void {
    trayOpen.value = !trayOpen.value
  }

  function openCreate(): void {
    createOpen.value = true
  }

  function closeCreate(): void {
    createOpen.value = false
  }

  function clearError(): void {
    lastError.value = null
  }

  return {
    today,
    currentDay,
    cards,
    trayItems,
    books,
    trayList,
    trayEntries,
    trayTab,
    archived,
    archivedLoading,
    archivedError,
    trayOpen,
    showTray,
    createOpen,
    loading,
    saving,
    ready,
    lastError,
    dragState,
    isDragging,
    canGoPrevious,
    canGoNext,
    detailOpen,
    detailSection,
    detailItemId,
    detail,
    detailLoading,
    detailSaving,
    detailError,
    detailItem,
    detailStatus,
    detailActions,
    detailHint,
    detailSeriesId,
    workByItem, resourceLabels, availableResources, resourceOptionsLoading, loadResourceOptions, linkResource,
    resourceCountByItem,
    detailResources,
    detailResourcesLoading,
    detailResourcesError,
    detailResourceMessage,
    resourceCountFor,
    refreshResourceCounts,
    refreshBoardSnapshot,
    updateContent,
    updateTaskRule,
    syncToday,
    loadDetailResources,
    openDetailResource,
    unlinkDetailResource,
    setResourceSource,
    detailDefaultDay,
    detailReadonly,
    bookOpen,
    openBookId,
    bookDetail,
    bookChildren,
    bookReadonly,
    bookLoading,
    bookSaving,
    bookError,
    itemFor,
    linkedEventFor,
    documentsById,
    documentOpen,
    documentId,
    documentDetail,
    documentLoading,
    documentSaving,
    documentError,
    documentStale,
    documentHint,
    documentResetToken,
    documentReadonly,
    documentReadonlyReason,
    documentFor,
    init,
    switchDay,
    openDay,
    createPlainNote,
    createTask,
    placeCard,
    moveCard,
    resizeCard,
    recycleCard,
    openDocument,
    closeDocument,
    refreshDocument,
    saveDocumentSnapshot,
    overwriteDocument,
    discardDocumentChanges,
    archiveDocument,
    createDocument,
    createDocumentOn,
    placeDocumentOn,
    openDetail,
    closeDetail,
    refreshDetail,
    updateDeadline,
    transitionTask,
    recordWork,
    createBook,
    createRepeat,
    skipRepeatInstance,
    loadArchived,
    setTrayTab,
    openArchivedItem,
    openArchivedBook,
    restoreArchivedItem,
    deleteTrayItem,
    deleteArchivedItem,
    restoreArchivedBook,
    deleteArchivedBook,
    openBook,
    closeBook,
    refreshBookDetail,
    addBookChild,
    confirmBookDone,
    beginDrag,
    updateDrag,
    endDrag,
    openTray,
    closeTray,
    toggleTray,
    openCreate,
    closeCreate,
    clearError,
    refreshTray,
  }
})
