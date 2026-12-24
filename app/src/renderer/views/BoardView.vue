<script setup lang="ts">
/**
 * 每日白板页面：完整板面 + 白板笔日期 + 卡片层 + 左下工具组 + 便签框 + 新建面板。
 *
 * 数据一律经 `data/index.ts` 注入的 `BoardDataSource`；本页不出现 IPC / `window.api`。
 * 板卡坐标是相对画布的比例，渲染时换算成百分比，因此窗口缩放不需要重算数据。
 */
import { useResourcesStore } from '../stores/resources'
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'

import type { BoardCardDto, Day, FixedEventDto, ItemDto, WorkLogInput, BookSummaryDto, UpdateContentInput, BoardItemDto, UpdateTaskRuleInput } from '../../shared/api'
import NoteContentDialog from '../components/NoteContentDialog.vue'
import { usePageStore } from '../stores/page'
import { skyAtMinute } from '../lib/landscape'
import { lunarPhase, shanghaiMidnight, shanghaiTime, solarWindow } from '../lib/shanghaiSky'
import BoardLandscape from '../components/BoardLandscape.vue'
import BoardBackgroundEditor from '../components/BoardBackgroundEditor.vue'
import BoardSchedule from '../components/BoardSchedule.vue'
import CreateNoteDialog from '../components/CreateNoteDialog.vue'
import DateNavigator from '../components/DateNavigator.vue'
import DocumentCard from '../components/DocumentCard.vue'
import DocumentDialog from '../components/DocumentDialog.vue'
import NoteTray from '../components/NoteTray.vue'
import StickyNoteCard from '../components/StickyNoteCard.vue'
import TaskMenu from '../components/TaskMenu.vue'
import TaskDetailPanel from '../components/TaskDetailPanel.vue'
import ToolDock from '../components/ToolDock.vue'
import { useCardDrag } from '../composables/useCardDrag'
import { boardDataSource, backgroundDataSource, decorDataSource } from '../data'
import { boardScheduleRows } from '../lib/boardSchedule'
import { todayOf } from '../../shared/date'
import { formatBoardDate } from '../lib/dateFormat'
import type { CreateNotePayload } from '../lib/taskNote'
import type { TaskActionTarget } from '../lib/taskStatus'
import { useBoardStore } from '../stores/board'
import { useBackgroundStore } from '../stores/background'
import { useCalendarStore } from '../stores/calendar'

interface Props {
  /** App 切页时传 true；单独挂载（测试/预览）默认按激活处理。 */
  active?: boolean
}

const props = withDefaults(defineProps<Props>(), { active: true })

const page = usePageStore()
const store = useBoardStore()
const calendar = useCalendarStore()
const {
  cards,
  showTray,
  createOpen,
  saving,
  lastError,
  loading,
  ready,
  dragState,
  canGoPrevious,
  canGoNext,
  currentDay,
  documentOpen,
  documentDetail,
  documentLoading,
  documentSaving,
  documentError,
  documentStale,
  documentHint,
  documentResetToken,
  documentReadonly,
  documentReadonlyReason,
} = storeToRefs(store)

const drag = useCardDrag()
const background = useBackgroundStore()
/** 白板空白处右键菜单：进入背景编辑。 */
const backgroundMenu = ref<{ x: number; y: number } | null>(null)
/** 文档卡：按下点与当前点距离，用于区分“拖动”和“点击打开全文窗”。 */
let docPress: { x: number; y: number } | null = null

onMounted(() => {
  background.setSource(backgroundDataSource)
  background.setDecorSource(decorDataSource)
  void store.init(boardDataSource)
})

const clock = ref(new Date())
const minute = computed(() => Math.floor(clock.value.getTime() / 60000))
const midnight = computed(() => shanghaiMidnight(minute.value))
const solar = computed(() => solarWindow(midnight.value))
const light = computed(() => skyAtMinute(minute.value, solar.value))
const moon = computed(() => lunarPhase(minute.value))
const clockLabel = computed(() => clock.value.toTimeString().slice(0, 5))
let clockTick: ReturnType<typeof setInterval>
function syncClock() {
  clock.value = new Date()
  if (store.today && todayOf(clock.value) !== store.today) void store.syncToday()
}
onMounted(() => {
  clockTick = setInterval(syncClock, 15000)
  window.addEventListener('focus', syncClock)
  document.addEventListener('visibilitychange', syncClock)
})
onUnmounted(() => {
  clearInterval(clockTick)
  window.removeEventListener('focus', syncClock)
  document.removeEventListener('visibilitychange', syncClock)
})

const dateLabel = computed(() => (currentDay.value === '' ? '' : formatBoardDate(currentDay.value)))
const dialogSaving = computed(() => saving.value || calendar.saving)
const dialogError = computed(() => lastError.value ?? calendar.error)
const feedbackText = computed(() => lastError.value ?? (saving.value ? '正在保存…' : ''))
const feedbackTone = computed(() => (lastError.value ? 'error' : 'info'))
const ghostItem = computed<ItemDto | null>(() => dragState.value?.item ?? null)

const {
  boardDayRange,
  boardDayLoading,
  boardDayError,
} = storeToRefs(calendar)
const scheduleRows = computed(() => boardScheduleRows(boardDayRange.value, currentDay.value))

watch(
  [currentDay, () => props.active],
  ([day, active]) => {
    if (active && day !== '') {
      void calendar.loadBoardDay(day)
      void store.refreshResourceCounts()
      void background.loadDisplay(day)
    }
  },
  { immediate: true },
)

async function refreshBoardSchedule(): Promise<void> {
  if (currentDay.value !== '') await calendar.loadBoardDay(currentDay.value)
}

async function openLinkedEvent(itemId: string) {
  const event = await store.linkedEventFor(itemId)
  if (event) calendar.openEditor(event)
}

function onScheduleEvent(event: FixedEventDto): void {
  calendar.openEditor(event)
}

function onScheduleDeadline(itemId: string): void {
  onOpenDetail(itemId, "期限")
}

/* ------------------------- 详情：期限与任务端排期 ------------------------- */
const scheduleSaving = ref(false)
const scheduleError = ref<string | null>(null)
const scheduleSavedToken = ref(0)

async function onUpdateDeadline(dueDay: Day | null, dueTime?: string | null): Promise<void> {
  const ok = await store.updateDeadline(dueDay, undefined, dueTime)
  if (!ok) return
  await refreshBoardSchedule()
  await calendar.load()
}

async function onScheduleBlock(payload: { startLocal: string; endLocal: string }): Promise<void> {
  const item = store.detailItem
  if (item === null) return
  scheduleSaving.value = true
  scheduleError.value = null
  try {
    const ok = await calendar.createBlock(item.id, payload.startLocal, payload.endLocal)
    if (ok) {
      scheduleSavedToken.value += 1
      await store.refreshDetail()
      await refreshBoardSchedule()
      await calendar.load()
    } else {
      scheduleError.value = calendar.error ?? '安排失败，请重试'
    }
  } finally {
    scheduleSaving.value = false
  }
}

function cardStyle(card: BoardCardDto): Record<string, string> {
  if (isDraggingCard(card)) return ghostStyle.value
  const preview = resizePreview.value
  const w = preview !== null && preview.cardId === card.id ? preview.w : card.w
  const h = preview !== null && preview.cardId === card.id ? preview.h : card.h
  return {
    left: `${card.x * 100}%`,
    top: `${card.y * 100}%`,
    width: `${w * 100}%`,
    height: `${h * 100}%`,
  }
}

/* ------------------------- 卡片缩放（只改 w/h，坐标不动） ------------------------- */
interface ResizePreview {
  cardId: string
  w: number
  h: number
}

const resizePreview = ref<ResizePreview | null>(null)
let resizeState: {
  card: BoardCardDto
  startX: number
  startY: number
  startW: number
  startH: number
  boardWidth: number
  boardHeight: number
} | null = null

function clampSize(value: number, card: BoardCardDto, axis: 'w' | 'h'): number {
  const max = Math.max(0.08, 1 - (axis === 'w' ? card.x : card.y))
  return Math.min(Math.max(value, 0.08), max)
}

function onResizePointerDown(card: BoardCardDto, event: PointerEvent): void {
  event.preventDefault()
  event.stopPropagation()
  const canvas = document.querySelector<HTMLElement>('[data-board-canvas]')
  if (!canvas) return
  const rect = canvas.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return
  resizeState = {
    card,
    startX: event.clientX,
    startY: event.clientY,
    startW: card.w,
    startH: card.h,
    boardWidth: rect.width,
    boardHeight: rect.height,
  }
  resizePreview.value = { cardId: card.id, w: card.w, h: card.h }
  window.addEventListener('pointermove', onResizeMove)
  window.addEventListener('pointerup', onResizeUp, { once: true })
  window.addEventListener('pointercancel', onResizeCancel, { once: true })
}

function onResizeMove(event: PointerEvent): void {
  const state = resizeState
  if (state === null) return
  event.preventDefault()
  resizePreview.value = {
    cardId: state.card.id,
    w: clampSize(
      state.startW + (event.clientX - state.startX) / state.boardWidth,
      state.card,
      'w',
    ),
    h: clampSize(
      state.startH + (event.clientY - state.startY) / state.boardHeight,
      state.card,
      'h',
    ),
  }
}

function finishResize(): void {
  window.removeEventListener('pointermove', onResizeMove)
  window.removeEventListener('pointerup', onResizeUp)
  window.removeEventListener('pointercancel', onResizeCancel)
}

async function onResizeUp(): Promise<void> {
  const state = resizeState
  const preview = resizePreview.value
  finishResize()
  resizeState = null
  resizePreview.value = null
  if (state === null || preview === null) return
  // 服务端会夹紧；前端只用返回的 w/h 渲染，坐标始终沿用服务端快照。
  await store.resizeCard(state.card, { w: preview.w, h: preview.h })
}

function onResizeCancel(): void {
  finishResize()
  resizeState = null
  resizePreview.value = null
}

onUnmounted(() => {
  finishResize()
  window.removeEventListener('click', closeBackgroundMenu)
  window.removeEventListener('keydown', onBackgroundMenuKeydown)
})

/* ------------------------- 背景编辑入口 ------------------------- */
const backgroundMenuEl = ref<HTMLElement | null>(null)
async function onCanvasContextMenu(event: MouseEvent): Promise<void> {
  if (background.editOpen) return
  const target = event.target
  if (
    target instanceof Element &&
    target.closest(
      '.board__card-slot, .note-tray, [data-board-schedule-event], [data-board-schedule-deadline], button, input, textarea, select',
    ) !== null
  ) {
    return
  }
  event.preventDefault()
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  anchor.value = { x: Math.max(0, Math.min(.785, (event.clientX - rect.left) / rect.width)),
    y: Math.max(0, Math.min(.76, (event.clientY - rect.top) / rect.height)) }
  backgroundMenu.value = { x: event.clientX, y: event.clientY }
  await nextTick()
  const menu = backgroundMenuEl.value
  if (!menu || !backgroundMenu.value) return
  backgroundMenu.value = {
    x: Math.max(0, Math.min(window.innerWidth - menu.offsetWidth - 8, event.clientX)),
    y: Math.max(0, Math.min(window.innerHeight - menu.offsetHeight - 8, event.clientY)),
  }
}

const anchor = ref<{ x: number; y: number }>()
const initialType = ref<'plain' | 'task' | 'event'>()
function startCreate(kind?: 'plain' | 'task' | 'event') {
  initialType.value = kind
  if (!kind) anchor.value = undefined
  backgroundMenu.value = null
  store.openCreate()
}
async function importHere() {
  backgroundMenu.value = null
  const resources = useResourcesStore()
  await resources.importFiles()
  window.dispatchEvent(new CustomEvent('resource-import', { detail: resources.error || resources.notice || '已处理' }))
}
function openBackgroundEditor(): void {
  backgroundMenu.value = null
  if (currentDay.value === '') return
  void background.openEdit(currentDay.value, store.today)
}

function dismissOnBlank(): void {
  // 右键菜单由窗口的 click 监听关闭，不让同一次点击继续关闭下层面板。
  if (taskMenu.value) { taskMenu.value = undefined; return }
  if (backgroundMenu.value || store.dragState) return
  // 背景编辑时整块画布是操作区，空白点击用于取消选中，不能触发保存。
  if (background.editOpen) return
  if (store.detailOpen) {
    if (!store.detailSaving && !scheduleSaving.value) store.closeDetail()
  } else if (store.showTray && !store.saving && !store.bookSaving) {
    store.closeTray()
  }
}

defineExpose({ dismissOnBlank })

function closeBackgroundMenu(): void {
  backgroundMenu.value = null
}

function onBackgroundMenuKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') backgroundMenu.value = null
}

onMounted(() => {
  window.addEventListener('click', closeBackgroundMenu)
  window.addEventListener('keydown', onBackgroundMenuKeydown)
})

const ghostStyle = computed<Record<string, string>>(() => {
  const state = dragState.value
  const emptyStyle: Record<string, string> = {}
  if (!state) return emptyStyle
  const { width, height } = state.sizePx
  const { pointer, grab } = state
  // 指针平移始终即时生效，仅给进出便签框时的相对位移和缩放加过渡。
  const style: Record<string, string> = {
    width: `${width}px`,
    height: `${height}px`,
    translate: `${pointer.x - grab.x}px ${pointer.y - grab.y}px`,
  }
  if (state.overTray) {
    const scale = Math.min(0.36, 92 / width, 68 / height)
    // 以缩略图底边中点对准光标，给按钮全高 46px 和间隙 10px 留出空间。
    const x = grab.x - width * scale / 2
    const y = grab.y - height * scale - 56
    style.transform = `translate(${x}px, ${y}px) scale(${scale})`
  }
  return style
})

function isDraggingCard(card: BoardCardDto): boolean {
  const state = dragState.value
  return state !== null && state.kind === 'board' && state.card?.id === card.id
}

function onCardPointerDown(card: BoardCardDto, event: PointerEvent): void {
  if (card.docId !== null) docPress = { x: event.clientX, y: event.clientY }
  drag.startCardDrag(card, event)
}

function onDocumentCardClick(docId: string | null, event: MouseEvent): void {
  if (docId === null) return
  const press = docPress
  docPress = null
  if (press !== null && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 4) return
  void store.openDocument(docId)
}


function onTrayDragStart(item: ItemDto, event: PointerEvent): void {
  drag.startTrayDrag(item, event)
}

type MenuItem = ItemDto | BookSummaryDto
const editing = ref<MenuItem>()
const editingDates = ref(false)
async function saveDates(input: UpdateTaskRuleInput) {
  const error = await store.updateTaskRule(input)
  if (!error) {
    editing.value = undefined
    await Promise.all([refreshBoardSchedule(), calendar.load()])
  }
  return error
}
async function saveContent(input: UpdateContentInput) {
  const error = await store.updateContent(input)
  if (!error) {
    editing.value = undefined
    await Promise.all([refreshBoardSchedule(), calendar.load()])
  }
  return error
}
const taskMenu = ref<{ item: MenuItem; anchor: HTMLElement; point?: { x: number; y: number } }>()
const panelAnchor = ref<Record<string, string>>({})
function positionPanel(element?: HTMLElement) {
  const card = element?.closest('.board__card-slot')
  const canvas = card?.parentElement
  if (!card || !canvas) {
    panelAnchor.value = {}
    return
  }
  const r = card.getBoundingClientRect()
  const c = canvas.getBoundingClientRect()
  const x = r.right - c.left + 10
  panelAnchor.value = {
    '--panel-x': (x + 350 <= c.width ? x : r.left - c.left - 360) + 'px',
    '--panel-y': r.top - c.top + 'px',
  }
}
function showTaskMenu(item: MenuItem, event: MouseEvent) {
  if (item.archived || store.detailSaving || scheduleSaving.value) return
  if (store.bookReadonly && (event.currentTarget as HTMLElement)?.closest('.note-tray')) {
    void store.openDetail(item.id, { readonly: true })
    return
  }
  const trigger = event.currentTarget
  if (!(trigger instanceof HTMLElement)) return
  if (taskMenu.value?.anchor === trigger && event.type !== 'contextmenu') {
    taskMenu.value = undefined
    return
  }
  if (store.detailOpen) store.closeDetail()
  backgroundMenu.value = null
  taskMenu.value = {
    item, anchor: trigger,
    point: event.type === 'contextmenu' ? { x: event.clientX, y: event.clientY } : undefined,
  }
}
function pickTaskOption(mode: string) {
  const menu = taskMenu.value
  if (!menu) return
  taskMenu.value = undefined
  if (mode === '修改内容' || mode === '修改重复日期') {
    editingDates.value = mode === '修改重复日期'
    editing.value = { ...menu.item }
    return
  }
  onOpenDetail(menu.item.id, mode, menu.anchor)
}
watch([currentDay, () => props.active, createOpen, () => store.trayOpen], () => { taskMenu.value = undefined })
const { detailSection: section } = storeToRefs(store)
watch([() => store.detailItemId, section], ([id, mode]) => {
  if (id && mode === '关联资源') void store.loadResourceOptions()
})
watch(() => props.active, () => { panelAnchor.value = {} })
function selectSection(mode: string) {
  section.value = mode
}
function onOpenDetail(itemId: string, mode: string, trigger?: HTMLElement): void {
  taskMenu.value = undefined
  positionPanel(trigger)
  void store.openDetail(itemId, { section: mode })
}

async function onTransitionTask(target: TaskActionTarget): Promise<void> {
  const id = store.detailItemId
  if (await store.transitionTask(target)) {
    if (store.detailItemId === id) selectSection(target === 'done' ? '完成总结' : target === 'in_progress' ? '记录投入' : '状态')
    await refreshBoardSchedule()
  }
}

async function onRecordWork(input: WorkLogInput): Promise<void> {
  if (await store.recordWork(input) && store.detailItemId === input.itemId) store.closeDetail()
}

async function onSubmitCreate(payload: CreateNotePayload): Promise<void> {
  if ((('onBoard' in payload && payload.onBoard) || payload.kind === 'document') && store.currentDay !== store.today) {
    await store.openDay(store.today)
    if (store.currentDay !== store.today) return
  }
  const position = 'onBoard' in payload && payload.onBoard
    ? anchor.value ?? { x: .29 + (store.cards.length % 3) * .225, y: .12 + (Math.floor(store.cards.length / 3) % 3) * .26 }
    : undefined
  let created: boolean
  if (payload.kind === 'plain') created = await store.createPlainNote(payload.bodyMd, position)
  else if (payload.kind === 'task') created = await store.createTask(payload.input, position)
  else if (payload.kind === 'repeat') created = await store.createRepeat(payload.input)
  else if (payload.kind === 'event') {
    created = await calendar.saveEvent(payload.input)
  } else if (payload.kind === 'eventSeries') {
    created = await calendar.createEventSeries(payload.input)
  } else if (payload.kind === 'document') created = await store.createDocument(payload.title, payload.bodyMd)
  else created = await store.createBook(payload.input)
  // 失败时保留面板与已填内容，原因由对应 store 的错误就地显示。
  if (created) {
    initialType.value = undefined
    store.closeCreate()
    if (payload.kind !== 'plain' && payload.kind !== 'document') await refreshBoardSchedule()
  }
}

async function onSkipRepeat(): Promise<void> {
  if (await store.skipRepeatInstance()) await refreshBoardSchedule()
}

function onOpenBook(bookId: string): void {
  void store.openBook(bookId)
}

function onAddBookChild(title: string): void {
  void store.addBookChild(title)
}

async function onConfirmBook(confirmedRemaining: number): Promise<void> {
  if (await store.confirmBookDone(confirmedRemaining)) await refreshBoardSchedule()
}

function onOpenTrayDetail(item: ItemDto, event?: MouseEvent, mode?: string): void {
  if (event && !store.bookReadonly) return showTaskMenu(item, event)
  panelAnchor.value = {}
  void store.openDetail(item.id, { readonly: store.bookReadonly, section: mode })
}

function onSwitchTrayTab(tab: 'notes' | 'archived'): void {
  void store.setTrayTab(tab)
}

function onOpenArchivedItem(itemId: string): void {
  void store.openArchivedItem(itemId)
}

function onOpenArchivedBook(bookId: string): void {
  void store.openArchivedBook(bookId)
}

async function onDocumentSave(payload: { title: string; bodyMd: string }): Promise<void> {
  await store.saveDocumentSnapshot(payload.title, payload.bodyMd)
}

async function onDocumentOverwrite(payload: { title: string; bodyMd: string }): Promise<void> {
  await store.overwriteDocument(payload.title, payload.bodyMd)
}

async function onDocumentDiscard(): Promise<void> {
  await store.discardDocumentChanges()
}

async function onDocumentArchive(): Promise<void> {
  await store.archiveDocument()
}

async function onRestoreArchivedItem(): Promise<void> {
  if (await store.restoreArchivedItem()) await refreshBoardSchedule()
}

async function onDeleteTrayItem(item: ItemDto): Promise<void> {
  if (await store.deleteTrayItem(item)) await refreshBoardSchedule()
}

async function onDeleteArchivedItem(): Promise<void> {
  if (await store.deleteArchivedItem()) await refreshBoardSchedule()
}

async function onRestoreArchivedBook(): Promise<void> {
  if (await store.restoreArchivedBook()) await refreshBoardSchedule()
}

async function onDeleteArchivedBook(): Promise<void> {
  if (await store.deleteArchivedBook()) await refreshBoardSchedule()
}

function onPrev(): void {
  void store.switchDay(-1)
}

function onNext(): void {
  void store.switchDay(1)
}
</script>

<template>
  <main class="board-page">
    <section class="board" aria-label="每日白板">
      <header class="board__header">
        <p class="board__brand mast-title">日程白板<span aria-hidden="true">DAILY BOARD</span></p>
        <DateNavigator
          :label="dateLabel"
          :can-prev="canGoPrevious"
          :can-next="canGoNext"
          @prev="onPrev"
          @next="onNext"
        />
        <div class="board__header-tail" tabindex="0" aria-describedby="sky-report">
          <time aria-label="本地时间" :datetime="clockLabel">
            <span aria-hidden="true" class="clock-bars">
              <i v-for="bar in 24" :key="bar" :class="{ filled: bar <= clock.getHours(), now: bar === clock.getHours() + 1 }"></i>
            </span>{{ clockLabel }}
          </time>
          <div id="sky-report" class="sky-report" role="tooltip">
            <div class="sky-report__location">上海 <span>UTC+8</span></div>
            <div class="sky-report__sun">
              <span>日出 <b>{{ shanghaiTime(solar.sunrise) }}</b></span>
              <span>日落 <b>{{ shanghaiTime(solar.sunset) }}</b></span>
            </div>
            <div class="sky-report__moon">
              <svg width="29" height="29" viewBox="-84 -84 168 168" aria-hidden="true">
                <circle r="82" fill="#4d647e" stroke="#92a4b7" stroke-width="3"/>
                <path :d="moon.path" fill="#e9f6ff"/>
              </svg>
              {{ moon.name }}
              <span>照亮 {{ (moon.fraction * 100).toFixed(1) }}%</span>
            </div>
          </div>
        </div>
      </header>

      <div class="board__canvas" data-board-canvas @contextmenu="onCanvasContextMenu">
        <BoardLandscape
          v-if="currentDay && !page.plainBoard && !background.editOpen"
          :day="currentDay"
          :light="light"
          :moon-path="moon.path"
        />
        <BoardSchedule
          :key="currentDay"
          :inert="background.editOpen"
          :is-today="currentDay === todayOf(clock)"
          :time="clockLabel"
          :rows="scheduleRows"
          :loading="boardDayLoading"
          :error="boardDayError"
          @open-event="onScheduleEvent"
          @open-deadline="onScheduleDeadline"
          @open-plan="onOpenDetail($event, '安排到日历')"
        />

        <BoardBackgroundEditor :day="currentDay" :active="active" />
        <button v-if="ready && !cards.length && !background.editOpen && !background.zones.length && !background.decorEntries.length"
          class="board__empty" type="button" data-create-first @click="startCreate()">
          <svg width="36" height="36" viewBox="0 0 36 36" aria-hidden="true" fill="none" stroke="currentColor">
            <path d="M2 10V2h8m16 0h8v8M2 26v8h8m16 0h8v-8"/>
            <path d="M10 18h16m-8-8v16" stroke-width="2"/>
          </svg>
          新建便签
        </button>

        <div
          v-for="card in cards"
          :key="card.id"
          v-show="!drag.returning.has(card.id)"
          class="board__card-slot"
          :inert="background.editOpen"
          :class="{ 'is-dragging-source': isDraggingCard(card) }"
          :style="cardStyle(card)"
          @pointerdown="onCardPointerDown(card, $event)"
        >
          <StickyNoteCard
            v-if="card.itemId !== null"
            :item="store.itemFor(card.itemId)"
            :resource-count="store.resourceCountFor(card.itemId)"
            :resource-names="store.resourceLabels[card.itemId]"
            :minutes="store.workByItem[card.itemId]?.actualMin"
            :day-minutes="store.workByItem[card.itemId]?.dayMin"
            :entries="store.workByItem[card.itemId]?.workLogCount"
            @action="(mode, trigger) => onOpenDetail(card.itemId!, mode, trigger)"
            :board-day="currentDay"
            mode="board"
            @open-detail="showTaskMenu"
            @open-linked="openLinkedEvent"
          />
          <DocumentCard
            v-else
            :document="card.docId === null ? null : store.documentFor(card.docId)"
            mode="board"
            @click="onDocumentCardClick(card.docId, $event)"
          />
          <span
            class="board__resize-handle"
            data-resize-handle
            :data-resize-card-id="card.id"
            role="button"
            aria-label="调整卡片大小"
            @pointerdown="onResizePointerDown(card, $event)"
            @click.stop
          ></span>
        </div>

        <NoteTray
          :entries="store.trayEntries"
          :visible="showTray"
          :tab="store.trayTab"
          :archived="store.archived"
          :archived-loading="store.archivedLoading"
          :archived-error="store.archivedError"
          :book-open="store.bookOpen"
          :book-readonly="store.bookReadonly"
          :book-detail="store.bookDetail"
          :book-children="store.bookChildren"
          :book-loading="store.bookLoading"
          :book-saving="store.bookSaving"
          :book-error="store.bookError"
          :saving="store.saving"
          :day="store.currentDay"
          @delete-item="onDeleteTrayItem"
          @open-linked="openLinkedEvent"
          @start-drag="onTrayDragStart"
          @open-detail="onOpenTrayDetail"
          @book-menu="showTaskMenu"
          @close="store.closeTray()"
          @switch-tab="onSwitchTrayTab"
          @open-book="onOpenBook"
          @open-archived-item="onOpenArchivedItem"
          @open-archived-book="onOpenArchivedBook"
          @restore-book="onRestoreArchivedBook"
          @delete-book="onDeleteArchivedBook"
          @close-book="store.closeBook()"
          @add-child="onAddBookChild"
          @confirm-book="onConfirmBook"
        />

        <TaskDetailPanel
          v-if="store.detailOpen"
          :key="store.detailItemId"
          :style="store.detailReadonly ? {} : panelAnchor"
          :section="section"
          :choices="store.availableResources"
          :choices-loading="store.resourceOptionsLoading"
          @retry-resources="store.loadDetailResources(store.detailItemId); store.loadResourceOptions()"
          @pick="selectSection"
          @link="store.linkResource"
          @priority="store.updateDeadline(store.detailItem?.dueDay ?? null, $event)"
          :loading="store.detailLoading"
          :saving="store.detailSaving"
          :error="store.detailError"
          :item="store.detailItem"
          :detail="store.detail"
          :default-day="store.detailDefaultDay"
          :board-day="currentDay"
          :today="store.today"
          :actions="store.detailActions"
          :hint="store.detailHint"
          :series-id="store.detailSeriesId"
          :readonly="store.detailReadonly"
          :resources="store.detailResources"
          :resources-loading="store.detailResourcesLoading"
          :resources-error="store.detailResourcesError"
          :resources-message="store.detailResourceMessage"
          :schedule-saving="scheduleSaving"
          :schedule-error="scheduleError"
          :schedule-saved-token="scheduleSavedToken"
          @close="store.closeDetail()"
          @transition="onTransitionTask"
          @record="onRecordWork"
          @skip="onSkipRepeat"
          @restore="onRestoreArchivedItem"
          @delete="onDeleteArchivedItem"
          @unlink-resource="store.unlinkDetailResource"
          @open-resource="store.openDetailResource"
          @update-deadline="onUpdateDeadline"
          @schedule-block="onScheduleBlock"
        />
      </div>

      <button v-if="!background.editOpen" class="board-wall" data-background-edit type="button" @click="openBackgroundEditor">
        <svg width="19" height="19" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
          <path d="M2 3h16v14H2zM2 14l5-5 4 4 2-2 5 5"/><circle cx="13" cy="7" r="1.25"/>
        </svg>背景
      </button>
      <ToolDock
        :tray-count="store.trayEntries.length"
        :tray-active="store.trayOpen"
        :tray-highlight="dragState?.overTray === true"
        @create="startCreate()"
        @toggle-tray="store.toggleTray()"
      />

      <p
        v-if="feedbackText !== ''"
        class="board__feedback"
        :class="`board__feedback--${feedbackTone}`"
        role="status"
        aria-live="polite"
      >
        {{ feedbackText }}
      </p>
      <p v-if="loading" class="board__loading" role="status">正在读取…</p>

      <CreateNoteDialog
        v-if="createOpen"
        :initial-type="initialType"
        :place-here="!!initialType"
        :saving="dialogSaving"
        :board-day="store.today"
        :error="dialogError"
        @cancel="store.closeCreate(); initialType = undefined"
        @submit="onSubmitCreate"
      />

      <div v-if="dragState?.kind === 'tray' && ghostItem" class="board__drag-layer" inert aria-hidden="true">
        <div class="board__ghost" :style="ghostStyle">
          <StickyNoteCard :item="ghostItem" mode="board" :board-day="currentDay"
            :resource-count="store.resourceCountFor(ghostItem.id)" :resource-names="store.resourceLabels[ghostItem.id]"
            :entries="store.workByItem[ghostItem.id]?.workLogCount" :minutes="store.workByItem[ghostItem.id]?.actualMin"
            :day-minutes="store.workByItem[ghostItem.id]?.dayMin" />
        </div>
      </div>

      <DocumentDialog
        v-if="documentOpen && documentDetail !== null"
        :document="documentDetail.doc"
        :revisions="documentDetail.revisions"
        :readonly="documentReadonly"
        :readonly-reason="documentReadonlyReason"
        :saving="documentSaving"
        :error="documentError"
        :stale="documentStale"
        :hint="documentHint"
        :reset-token="documentResetToken"
        @close="store.closeDocument()"
        @save="onDocumentSave"
        @overwrite="onDocumentOverwrite"
        @discard="onDocumentDiscard"
        @archive="onDocumentArchive"
      />

      <NoteContentDialog v-if="editing" :item="editing" :save="saveContent"
        :series="editingDates ? (editing as BoardItemDto).repeatSeries : undefined" :save-dates="saveDates" @close="editing = undefined" />
      <TaskMenu v-if="taskMenu" :key="taskMenu.item.id" v-bind="taskMenu"
        :resources="store.resourceCountFor(taskMenu.item.id)"
        :entries="store.workByItem[taskMenu.item.id]?.workLogCount ?? 0"
        @pick="pickTaskOption" @close="taskMenu = undefined" />

      <div
        v-if="backgroundMenu !== null"
        ref="backgroundMenuEl"
        class="board__context-menu"
        data-board-context-menu
        :style="{ left: `${backgroundMenu.x}px`, top: `${backgroundMenu.y}px` }"
      >
        <button class="board__context-item" @click="startCreate('plain')">在此新建便签</button>
        <button class="board__context-item" @click="startCreate('task')">在此新建任务</button>
        <button class="board__context-item" @click="startCreate('event')">新建日程</button>
        <button class="board__context-item board__context-import" @click="importHere">导入资源</button>
        <button class="board__context-item board__context-decor" data-context-decor
          @click="background.setTab('decor'); openBackgroundEditor()">编辑背景装饰</button>
      </div>

      <div v-if="documentOpen && documentLoading" class="board__doc-loading" data-doc-loading>
        正在读取文档…
      </div>
    </section>
  </main>
</template>

<style scoped>
.board-page {
  height: 100%;
  padding: var(--board-inset);
  background: var(--color-board-bg);
}

.board {
  position: relative;
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
  border: 1px solid var(--color-line-soft);
  border-radius: 6px;
  background: linear-gradient(120deg, #e6eff04d, transparent 33%, #fff6 62%, transparent 84%), var(--color-board-bg);
}

.board__header {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  gap: var(--space-group);
}

.board__header-tail {
  position: relative;
  justify-self: end;
  -webkit-app-region: no-drag;
}
.board__header-tail time {
  display: flex;
  align-items: center;
  gap: 12px;
  font: 600 21px/1 var(--font-mono);
  font-variant-numeric: tabular-nums;
  color: var(--display-ink);
}
.sky-report {
  position: absolute;
  z-index: 50;
  top: calc(100% + 12px);
  right: 0;
  display: none;
  width: 240px;
  padding: 14px 16px;
  background: #fcfdfc;
  border: 1px solid #19232529;
  border-top: 3px solid #20262a;
  box-shadow: 0 6px 20px #16243220;
  font-size: 13px;
  color: #20262a;
  pointer-events: none;
}
.board__header-tail:is(:hover, :focus-visible) .sky-report { display: block; }
.sky-report__location, .sky-report__sun, .sky-report__moon {
  display: flex;
  align-items: center;
  gap: 9px;
}
.sky-report__location { font-weight: 700; }
.sky-report__location::before {
  content: '';
  width: 5px;
  height: 13px;
  transform: skew(-15deg);
  background: var(--signal);
}
.sky-report__location span, .sky-report__moon span {
  margin-left: auto;
  font: 12px var(--font-mono);
  color: #4a5963;
}
.sky-report__sun { justify-content: space-between; margin: 14px 0; }
.sky-report__sun b { font: 700 16px var(--font-mono); }
.sky-report__moon { border-top: 1px solid #19232520; padding-top: 11px; }
.clock-bars {
  display: flex;
  align-items: center;
  height: 20px;
  gap: 2px;
}
.clock-bars i { width: 2px; height: 10px; background: #c9cfd0; }
.clock-bars i:nth-child(6n + 1) { height: 16px; }
.clock-bars .filled { background: currentColor; }
.clock-bars .now { height: 18px; background: #e9b000; }
@media (max-width: 1170px) { .clock-bars { display: none; } }

/* 日历入口：白板右上角（产品/视觉未指定入口，P2j 自定的最小页面切换落点）。 */
/* 文档全文窗加载态：只占一行提示，不改变板面布局。 */
.board__doc-loading {
  position: absolute;
  top: 50%;
  left: 50%;
  z-index: 46;
  padding: 8px 14px;
  border: 1px solid var(--color-glass-border);
  border-radius: var(--radius-panel);
  background: var(--color-glass-fill);
  box-shadow: var(--shadow-panel);
  color: var(--color-muted);
  font-size: var(--text-aux);
  transform: translate(-50%, -50%);
}

.board__canvas {
  margin-bottom: var(--dock-clearance);
  position: relative;
  flex: 1;
  min-height: 0;
}

.board__empty {
  position: absolute;
  top: 33%;
  left: 50%;
  display: grid;
  justify-items: center;
  gap: 10px;
  padding: 16px;
  background: transparent;
  border: 0;
  font-weight: 600;
  color: #647075;
  cursor: pointer;
  transform: translate(-50%, -50%);
}
.board__empty:hover { color: var(--color-ink); }
.board__empty:hover svg { background: var(--signal); }

.board__card-slot {
  position: absolute;
  z-index: 5;
  cursor: grab;
  touch-action: none;
  user-select: none;
}

.board__card-slot:active {
  cursor: grabbing;
}

.board__card-slot.is-dragging-source {
  position: fixed;
  top: 0;
  left: 0;
  z-index: 60;
  cursor: grabbing;
}

.board__resize-handle {
  position: absolute;
  right: 2px;
  bottom: 2px;
  z-index: 6;
  width: 12px;
  height: 12px;
  border: 1px solid var(--color-paper-white);
  border-radius: 2px;
  background: var(--color-accent);
  cursor: nwse-resize;
  opacity: 0;
  transition: opacity 0.12s ease;
  touch-action: none;
}

.board__card-slot:hover .board__resize-handle,
.board__resize-handle:focus-visible {
  opacity: 0.78;
}

.board__context-menu {
  position: fixed;
  z-index: 70;
  width: 180px;
  padding: 5px;
  border: 1px solid #24313838;
  border-top: 3px solid #222629;
  border-radius: 2px;
  background: var(--color-paper-white);
  box-shadow: var(--shadow-dialog);
}

.board__context-item {
  width: 100%;
  min-height: 35px;
  padding: 4px 10px;
  border: none;
  border-radius: 1px;
  background: transparent;
  color: var(--color-ink);
  font-family: var(--font-sans);
  font-size: var(--text-aux);
  text-align: left;
  cursor: pointer;
}

.board__context-item::before { content:'+'; font: bold 15px var(--font-mono); margin-right:10px; }
.board__context-import::before { content:'↗'; }
.board__context-decor { border-top: 1px solid #24313824; margin-top: 4px; }
.board__context-decor::before { content:'✎'; }
.board__context-item:hover { background:#202427; color:white; }
.board__context-item:hover::before {
  color:var(--signal);
}

.board__feedback {  position: absolute;
  bottom: 20px;
  left: 50%;
  z-index: 45;
  max-width: min(720px, calc(100% - 48px));
  margin: 0;
  padding: 5px 12px;
  border: 1px solid var(--color-glass-border);
  border-radius: 8px;
  background: var(--color-glass-fill);
  box-shadow: var(--shadow-panel);
  color: var(--color-ink);
  font-size: var(--text-aux);
  line-height: 1.7;
  pointer-events: none;
  text-align: center;
  transform: translateX(-50%);
}

.board__feedback--error {
  border-color: rgba(150, 63, 56, 0.4);
  background: rgba(255, 247, 246, 0.94);
  color: var(--color-error);
}

.board__loading {
  position: absolute;
  top: 14px;
  right: 22px;
  z-index: 45;
  margin: 0;
  color: var(--color-muted);
  font-size: var(--text-aux);
  pointer-events: none;
}

.board__drag-layer {
  position: fixed;
  inset: 0;
  z-index: 60;
  pointer-events: none;
}

.board__ghost {
  position: absolute;
  top: 0;
  left: 0;
}

.board__card-slot.is-dragging-source,
.board__ghost {
  transform-origin: top left;
  will-change: translate, transform;
}

@media (prefers-reduced-motion: no-preference) {
  .board__card-slot.is-dragging-source,
  .board__ghost {
    transition: transform 155ms cubic-bezier(.2, .8, .25, 1);
  }
}
.board-wall {
  position:fixed; bottom:var(--space-group); right:calc(var(--edge) + var(--dock-width, 240px) + 8px);
  z-index:40; display:flex; align-items:center; gap:7px; height:46px; padding:0 14px;
  border:1px solid #1f282c30; border-radius:3px; background:#ffffffeb; cursor:pointer;
  font-size:14px; font-weight:600; box-shadow:0 2px 1px #19202708,0 5px 14px -7px #19202742;
}
.board-wall:hover { border-color:#222629; transform:translateY(-2px); }
@media (max-width:1120px) { .board-wall { height:42px; padding:0 10px; } }
</style>
