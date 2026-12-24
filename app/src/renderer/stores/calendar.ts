import { expandCourse } from '../../shared/courses'
/**
 * 日历页唯一状态源：周/月视图、当前期间、区间数据、日程表单/编辑状态。
 *
 * 数据语义（P0n）：`range({ startDay, endDay })` 两端都含——本 store 只把
 * `rangeFor(view, anchorDay)` 的结果原样传出，**不再减一天**；`deadlines` 只是投影，
 * 不参与时间轴/空闲计算（只在全天行与月格摘要使用）。
 */
import { computed, ref } from 'vue'
import { defineStore } from 'pinia'

import type {
  BlockOverlapDto,
  CalendarRangeDto,
  CreateEventSeriesInput,
  CreateLinkedNoteInput,
  Day,
  DeadlineDto,
  FixedEventDto,
  ItemDto,
  PlanBlockDto,
  SaveBlockInput,
  SaveEventInput,
  SchedulableItemDto,
  TaskStatus,
} from '../../shared/api'
import { todayOf } from '../../shared/date'
import type { BoardDataSource } from '../data/BoardDataSource'
import { boardDataSource, calendarDataSource } from '../data'
import type { CalendarDataSource } from '../data/CalendarDataSource'
import { isBoardDataError } from '../data/errors'
import {
  blockSegmentsByDay,
  indexCalendarRange,
  monthGrid,
  periodLabel,
  rangeFor,
  shiftPeriod,
  splitBlockByDay,
  startOfMonth,
  weekDays,
  type CalendarViewMode,
} from '../lib/calendar'

/** 日历写入遇到 STALE_VERSION 的固定提示（随后重拉，不关闭表单）。 */
export const CALENDAR_STALE_MESSAGE = '日程已在别处更新，已刷新'
/** 弹性块写入遇到 STALE_VERSION 的固定提示。 */
export const BLOCK_STALE_MESSAGE = '时间块已在别处更新，已刷新'

function mapCalendarError(error: unknown): string {
  if (!isBoardDataError(error)) {
    return error instanceof Error ? error.message : String(error)
  }
  switch (error.code) {
    case 'STALE_VERSION':
      return CALENDAR_STALE_MESSAGE
    case 'BUSY':
      return '数据库忙，请重试'
    case 'IO_FAILED':
      return `数据库不可用：${error.message}`
    default:
      return error.message
  }
}

export const useCalendarStore = defineStore('calendar', () => {
  let dataSource: CalendarDataSource = calendarDataSource
  let boardSource: BoardDataSource = boardDataSource

  const view = ref<CalendarViewMode>('week')
  const anchorDay = ref<Day>(todayOf(new Date()))
  const today = ref<Day>(todayOf(new Date()))
  const range = ref<CalendarRangeDto | null>(null)
  /** 白板左侧「今日日程」单独拉当天闭区间；不复用日历页的整屏 range。 */
  const boardDay = ref<Day | null>(null)
  const boardDayRange = ref<CalendarRangeDto | null>(null)
  const boardDayLoading = ref(false)
  const boardDayError = ref<string | null>(null)
  const loading = ref(false)
  const saving = ref(false)
  const error = ref<string | null>(null)
  /** 新建面板（新建日程走同一「新建」面板的「日程」类型）。 */
  const createOpen = ref(false)
  const createDay = ref<Day>(todayOf(new Date()))
  /** 编辑既有日程的悬浮表单。 */
  const editorOpen = ref(false)
  const editingEvent = ref<FixedEventDto | null>(null)

  /** 拖选后打开的任务选择对话框（可精确到分钟）。 */
  const blockPickerOpen = ref(false)
  const draftBlock = ref<{ startLocal: string; endLocal: string } | null>(null)
  const blockCandidates = ref<SchedulableItemDto[]>([])
  const candidatesLoading = ref(false)
  /** 点击块打开的小面板。 */
  const blockPanelOpen = ref(false)
  const panelBlock = ref<PlanBlockDto | null>(null)
  /** 日程详情：联建便签（列表/新建/解除）。 */
  const linkedNotes = ref<ItemDto[]>([])
  const linkedNotesLoading = ref(false)
  const linkedNotesSaving = ref(false)
  const linkedNotesError = ref<string | null>(null)
  const linkedNotesSavedToken = ref(0)
  /** 最近一次保存返回的冲突（只提示，不回滚；可收起）。 */
  const overlapNotice = ref<BlockOverlapDto[] | null>(null)
  /** 块标题 / 完成态依赖的事项快照（按需从 board 数据源加载）。 */
  const blockItems = ref<Record<string, ItemDto>>({})
  const blockStatusByDay = ref<Record<Day, Record<string, TaskStatus>>>({})

  const queryRange = computed(() => rangeFor(view.value, anchorDay.value))
  const periodText = computed(() => periodLabel(anchorDay.value, view.value))
  const weekDates = computed<Day[]>(() => (view.value === 'week' ? weekDays(anchorDay.value) : []))
  const monthDates = computed<Day[]>(() =>
    view.value === 'month' ? monthGrid(anchorDay.value).days : [],
  )
  const indexed = computed(() => indexCalendarRange(range.value))
  const blocks = computed<PlanBlockDto[]>(() => range.value?.blocks ?? [])
  /** 当前周视图的块段（跨日块同一 id 两天各一段）。 */
  const weekBlockSegments = computed(() =>
    blockSegmentsByDay(blocks.value, weekDates.value),
  )

  function eventsOf(day: Day): FixedEventDto[] {
    return indexed.value.eventsByDay.get(day) ?? []
  }

  function deadlinesOf(day: Day): DeadlineDto[] {
    return indexed.value.deadlinesByDay.get(day) ?? []
  }

  function blockSegmentsOf(day: Day) {
    return weekBlockSegments.value.get(day) ?? []
  }

  function blockTitle(itemId: string): string {
    return blockItems.value[itemId]?.title ?? '任务'
  }

  /** 块在“当天”的任务完成态（board.get 同日 statusOnDay，done 才划线）。 */
  function blockDone(day: Day, itemId: string): boolean {
    return blockStatusByDay.value[day]?.[itemId] === 'done'
  }

  function setSource(source: CalendarDataSource): void {
    dataSource = source
  }

  /** 测试注入：块标题/完成态与候选任务读取用的 board 数据源。 */
  function setBoardSource(source: BoardDataSource): void {
    boardSource = source
  }

  function mergeBlockItems(items: ItemDto[]): void {
    if (items.length === 0) return
    const next = { ...blockItems.value }
    for (const item of items) next[item.id] = item
    blockItems.value = next
  }

  /**
   * 块渲染所需的事项标题与按日完成态：
   * - 按块段所在日期读 `board.get`，拿 `statusOnDay`（与白板同一折叠口径）；
   * - 板上/框内没有的事项（例如历史日的任务）用 `item.detail` 补标题；
   * - 只影响装饰，失败不阻断日历渲染。
   */
  async function loadBlockMeta(): Promise<void> {
    const days = new Set<Day>()
    for (const block of blocks.value) {
      for (const segment of splitBlockByDay(block)) days.add(segment.day)
    }
    const itemIds = new Set(blocks.value.map((block) => block.itemId))
    const statuses: Record<Day, Record<string, TaskStatus>> = {}
    for (const day of days) {
      try {
        const boardData = await boardSource.getBoard(day)
        const items = Object.values(boardData.itemsById)
        mergeBlockItems(items)
        const dayStatus: Record<string, TaskStatus> = {}
        for (const item of items) {
          if (itemIds.has(item.id)) dayStatus[item.id] = item.statusOnDay
        }
        statuses[day] = dayStatus
      } catch {
        statuses[day] = {}
      }
    }
    for (const itemId of itemIds) {
      if (blockItems.value[itemId] !== undefined) continue
      try {
        const detail = await boardSource.detail(itemId)
        mergeBlockItems([detail.item])
      } catch {
        // 标题缺失时用占位文案，日历仍可用。
      }
    }
    blockStatusByDay.value = statuses
  }

  /** 拉取当前期间的整屏数据（闭区间原样传给数据层）。 */
  async function load(): Promise<void> {
    loading.value = true
    error.value = null
    try {
      range.value = await dataSource.range(queryRange.value)
      if (blocks.value.length > 0) await loadBlockMeta()
    } catch (caught) {
      error.value = mapCalendarError(caught)
    } finally {
      loading.value = false
    }
  }

  /**
   * 白板左侧「今日日程」：只查当天（startDay=endDay），不碰日历页 range；
   * 与日历页共用同一 CalendarDataSource，不新增 IPC。
   */
  let boardRequest = 0
  async function loadBoardDay(day: Day): Promise<void> {
    const request = ++boardRequest
    boardDay.value = day
    boardDayLoading.value = true
    boardDayError.value = null
    try {
      const next = await dataSource.range({ startDay: day, endDay: day })
      if (request === boardRequest) boardDayRange.value = next
    } catch (caught) {
      if (request !== boardRequest) return
      boardDayError.value = mapCalendarError(caught)
      boardDayRange.value = null
    } finally {
      if (request === boardRequest) boardDayLoading.value = false
    }
  }

  /** 拖选后在任务选择框里读取候选任务（全库未归档 task / child / repeat）。 */
  async function loadBlockCandidates(): Promise<void> {
    candidatesLoading.value = true
    try {
      blockCandidates.value = await dataSource.candidates()
    } catch (caught) {
      error.value = mapCalendarError(caught)
      blockCandidates.value = []
    } finally {
      candidatesLoading.value = false
    }
  }

  /** 默认周视图；用于「返回日历」或首次进入。 */
  let previousWeek: Day | undefined
  function setView(next: CalendarViewMode): void {
    if (view.value === next) return
    view.value = next
    if (next === 'month') {
      previousWeek = anchorDay.value
      anchorDay.value = startOfMonth(anchorDay.value)
    } else if (previousWeek && startOfMonth(previousWeek) === anchorDay.value) {
      anchorDay.value = previousWeek
    }
    void load()
  }

  function prevPeriod(): void {
    anchorDay.value = shiftPeriod(anchorDay.value, view.value, -1)
    void load()
  }

  function nextPeriod(): void {
    anchorDay.value = shiftPeriod(anchorDay.value, view.value, 1)
    void load()
  }

  /** 跳白板前把日历锚点留在该日，返回日历时仍停在原期间。 */
  function focusDay(day: Day): void {
    anchorDay.value = day
  }

  function openCreate(day?: Day): void {
    createDay.value = day ?? today.value
    createOpen.value = true
    error.value = null
  }

  function closeCreate(): void {
    createOpen.value = false
  }

  function openEditor(event: FixedEventDto): void {
    editingEvent.value = event
    editorOpen.value = true
    error.value = null
    linkedNotes.value = []
    linkedNotesError.value = null
    // 任何入口（白板左侧日程区 / 日历页）打开都先查联建便签：
    // 删除确认的「关联 N 个便签」提示不能依赖具体页面挂载的对话框 props。
    void loadLinkedNotes(event.id)
  }

  function closeEditor(): void {
    editorOpen.value = false
    editingEvent.value = null
    linkedNotes.value = []
    linkedNotesError.value = null
    linkedNotesLoading.value = false
  }

  /** 编辑日程时先查联建便签：列表 + 删除前数量核对都依赖它。 */
  async function loadLinkedNotes(eventId: string): Promise<void> {
    linkedNotesLoading.value = true
    linkedNotesError.value = null
    try {
      const result = await dataSource.linkedNotes({ eventId })
      if (editingEvent.value?.id === eventId) linkedNotes.value = result.notes
    } catch (caught) {
      linkedNotesError.value = mapCalendarError(caught)
    } finally {
      linkedNotesLoading.value = false
    }
  }

  /** 新建联建便签（收入便签框、不上板）；成功后刷新列表并通知表单收起。 */
  async function createLinkedNote(
    input: Omit<CreateLinkedNoteInput, 'eventId'>,
  ): Promise<boolean> {
    if (editingEvent.value === null) return false
    const eventId = editingEvent.value.id
    linkedNotesSaving.value = true
    linkedNotesError.value = null
    try {
      await dataSource.createLinkedNote({ ...input, eventId })
      await loadLinkedNotes(eventId)
      linkedNotesSavedToken.value += 1
      return true
    } catch (caught) {
      linkedNotesError.value = mapCalendarError(caught)
      return false
    } finally {
      linkedNotesSaving.value = false
    }
  }

  /** 解除联建：只解除关联，便签仍在便签框/板上。 */
  async function linkChoices(query: string) {
    return dataSource.linkCandidates({ query })
  }

  async function changeLink(itemId: string, add: boolean): Promise<boolean> {
    if (editingEvent.value === null) return false
    const eventId = editingEvent.value.id
    linkedNotesSaving.value = true
    linkedNotesError.value = null
    try {
      if (add) await dataSource.linkNote({eventId, itemId})
      else await dataSource.unlinkNote({ eventId, itemId })
      await loadLinkedNotes(eventId)
      return true
    } catch (caught) {
      linkedNotesError.value = mapCalendarError(caught)
      return false
    } finally {
      linkedNotesSaving.value = false
    }
  }

  /** 保存日程：新建无 id；改期/改时间带 id + expectedVersion。成功后重拉区间。 */
  async function recognizeCourses(request: import('../../shared/courses').CourseRequest) {
    if (!dataSource.recognizeCourses) throw new Error('请在桌面应用中使用 DeepSeek 课表识别')
    return dataSource.recognizeCourses(request)
  }

  async function importCourses(input: import('../../shared/courses').CourseImport) {
    if (!dataSource.importCourses) throw new Error('当前环境不支持课程导入')
    const result = await dataSource.importCourses(input)
    if (!input.rows.some(row => expandCourse(input.monday, row).some(slot =>
      slot.eventDay >= queryRange.value.startDay && slot.eventDay <= queryRange.value.endDay))) focusDay(result.firstDay)
    await load()
    return result
  }

  async function saveEvent(input: SaveEventInput): Promise<boolean> {
    saving.value = true
    error.value = null
    try {
      await dataSource.saveEvent(input)
      const isEdit = input.id !== undefined
      closeCreate()
      if (isEdit) closeEditor()
      await load()
      return true
    } catch (caught) {
      if (isBoardDataError(caught) && caught.code === 'STALE_VERSION') {
        const message = CALENDAR_STALE_MESSAGE
        error.value = message
        await load()
        if (createOpen.value || editorOpen.value) error.value = message
      } else {
        error.value = mapCalendarError(caught)
      }
      return false
    } finally {
      saving.value = false
    }
  }

  /** 新建重复日程：走 `series.createEvent`，成功后重拉当前区间（实例出现）。 */
  async function createEventSeries(input: CreateEventSeriesInput): Promise<boolean> {
    saving.value = true
    error.value = null
    try {
      await dataSource.createEventSeries(input)
      closeCreate()
      await load()
      return true
    } catch (caught) {
      error.value = mapCalendarError(caught)
      return false
    } finally {
      saving.value = false
    }
  }

  /** 跳过重复日程的这一次（series.skip）；成功后重拉区间，该次消失、其它日期不变。 */
  async function skipEventOccurrence(event: FixedEventDto): Promise<boolean> {
    if (event.seriesId === null) {
      error.value = '这不是重复日程，无法跳过单次'
      return false
    }
    saving.value = true
    error.value = null
    try {
      await dataSource.skipEventOccurrence({
        seriesId: event.seriesId,
        originDay: event.originDay,
      })
      closeEditor()
      await load()
      return true
    } catch (caught) {
      error.value = mapCalendarError(caught)
      return false
    } finally {
      saving.value = false
    }
  }

  /** 删除日程：成功后关闭编辑表单并重拉区间。 */
  async function deleteEvent(event: FixedEventDto): Promise<boolean> {
    saving.value = true
    error.value = null
    try {
      await dataSource.deleteEvent({ id: event.id, expectedVersion: event.version })
      closeEditor()
      await load()
      return true
    } catch (caught) {
      if (isBoardDataError(caught) && caught.code === 'STALE_VERSION') {
        const message = CALENDAR_STALE_MESSAGE
        error.value = message
        await load()
        if (editorOpen.value) error.value = message
      } else {
        error.value = mapCalendarError(caught)
      }
      return false
    } finally {
      saving.value = false
    }
  }

  /* ------------------------- 弹性时间块（波 2） ------------------------- */

  /** 拖选结束：记录选区并打开任务选择框（候选来自全库 `calendar.candidates()`）。 */
  function beginBlockCreation(startLocal: string, endLocal: string): void {
    draftBlock.value = { startLocal, endLocal }
    blockPickerOpen.value = true
    error.value = null
    void loadBlockCandidates()
  }

  function closeBlockPicker(): void {
    blockPickerOpen.value = false
    draftBlock.value = null
  }

  function openBlockPanel(block: PlanBlockDto): void {
    panelBlock.value = block
    blockPanelOpen.value = true
    error.value = null
  }

  function closeBlockPanel(): void {
    blockPanelOpen.value = false
    panelBlock.value = null
  }

  function dismissOverlap(): void {
    overlapNotice.value = null
  }

  /** 保存块（新建或修改）：**冲突不阻止保存**；overlaps 只用于提示与高亮。 */
  async function persistBlock(input: SaveBlockInput): Promise<boolean> {
    saving.value = true
    error.value = null
    try {
      const result = await dataSource.saveBlock(input)
      overlapNotice.value = result.overlaps.length > 0 ? result.overlaps : null
      closeBlockPicker()
      if (panelBlock.value !== null && panelBlock.value.id === result.block.id) {
        panelBlock.value = result.block
      }
      await load()
      return true
    } catch (caught) {
      if (isBoardDataError(caught) && caught.code === 'STALE_VERSION') {
        error.value = BLOCK_STALE_MESSAGE
        await load()
        if (blockPickerOpen.value || blockPanelOpen.value) error.value = BLOCK_STALE_MESSAGE
      } else {
        error.value = mapCalendarError(caught)
      }
      overlapNotice.value = null
      return false
    } finally {
      saving.value = false
    }
  }

  /** 拖选创建：panel 里可精确到分钟，不做吸附。 */
  async function createBlock(
    itemId: string,
    startLocal: string,
    endLocal: string,
  ): Promise<boolean> {
    return persistBlock({ itemId, startLocal, endLocal })
  }

  /** 整体移动 / 拖边：带 id + expectedVersion，一次提交。 */
  async function moveBlock(
    block: PlanBlockDto,
    startLocal: string,
    endLocal: string,
  ): Promise<boolean> {
    return persistBlock({
      id: block.id,
      itemId: block.itemId,
      startLocal,
      endLocal,
      expectedVersion: block.version,
    })
  }

  /** 删除整个块（跨日块的所有分段一起删；任务本身保留）。 */
  async function deleteBlock(block: PlanBlockDto): Promise<boolean> {
    saving.value = true
    error.value = null
    try {
      await dataSource.deleteBlock({ id: block.id, expectedVersion: block.version })
      closeBlockPanel()
      await load()
      return true
    } catch (caught) {
      if (isBoardDataError(caught) && caught.code === 'STALE_VERSION') {
        error.value = BLOCK_STALE_MESSAGE
        await load()
        if (blockPanelOpen.value) error.value = BLOCK_STALE_MESSAGE
      } else {
        error.value = mapCalendarError(caught)
      }
      return false
    } finally {
      saving.value = false
    }
  }

  return {
    view,
    anchorDay,
    today,
    range,
    boardDay,
    boardDayRange,
    boardDayLoading,
    boardDayError,
    loading,
    saving,
    error,
    createOpen,
    createDay,
    editorOpen,
    editingEvent,
    blockPickerOpen,
    draftBlock,
    blockCandidates,
    candidatesLoading,
    blockPanelOpen,
    panelBlock,
    linkedNotes,
    linkedNotesLoading,
    linkedNotesSaving,
    linkedNotesError,
    linkedNotesSavedToken,
    overlapNotice,
    blockItems,
    blockStatusByDay,
    blocks,
    weekBlockSegments,
    queryRange,
    periodText,
    weekDates,
    monthDates,
    setSource,
    setBoardSource,
    load,
    loadBoardDay,
    setView,
    prevPeriod,
    nextPeriod,
    focusDay,
    openCreate,
    closeCreate,
    openEditor,
    closeEditor,
    loadLinkedNotes,
    createLinkedNote,
    linkChoices,
    linkExistingNote: (id: string) => changeLink(id, true),
    unlinkLinkedNote: (id: string) => changeLink(id, false),
    recognizeCourses,
    importCourses,
    saveEvent,
    createEventSeries,
    skipEventOccurrence,
    deleteEvent,
    beginBlockCreation,
    closeBlockPicker,
    openBlockPanel,
    closeBlockPanel,
    dismissOverlap,
    persistBlock,
    createBlock,
    moveBlock,
    deleteBlock,
    eventsOf,
    deadlinesOf,
    blockSegmentsOf,
    blockTitle,
    blockDone,
  }
})
