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

import type { BoardCardDto, Day, ItemDto } from '../../shared/api'
import type { BoardDataSource } from '../data/BoardDataSource'
import { canStep, stepDay } from '../lib/dateNav'
import type { Point, RelativePosition, RelativeSize, PixelSize } from '../lib/geometry'
import { filterTrayItems } from '../lib/tray'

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

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  return String(error)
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
  /** 卡片引用的便签正文：来自 getBoard 的视图数据、框列表与新建/放置结果。 */
  const itemsById = ref<Record<string, ItemDto>>({})

  const trayList = computed(() => filterTrayItems(trayItems.value, cards.value))
  const showTray = computed(() => trayOpen.value && dragState.value?.kind !== 'tray')
  const isDragging = computed(() => dragState.value !== null)
  const canGoPrevious = computed(
    () => currentDay.value !== '' && today.value !== '' && canStep(currentDay.value, today.value, -1),
  )
  const canGoNext = computed(
    () => currentDay.value !== '' && today.value !== '' && canStep(currentDay.value, today.value, 1),
  )

  /** 板上卡片的正文（普通便签无标题，正文即内容）；缺项时页面画「正文缺失」错误态。 */
  function itemFor(itemId: string): ItemDto | null {
    return itemsById.value[itemId] ?? null
  }

  function rememberItems(items: ItemDto[]): void {
    if (items.length === 0) return
    const merged: Record<string, ItemDto> = { ...itemsById.value }
    for (const item of items) merged[item.id] = item
    itemsById.value = merged
  }

  async function loadDay(day: Day): Promise<void> {
    if (!dataSource) return
    const [snapshot, tray] = await Promise.all([dataSource.getBoard(day), dataSource.listTray(day)])
    // 快速连点三角时丢弃过期响应，避免 A 日的卡落到 B 日。
    if (currentDay.value !== day) return
    cards.value = sortCards(snapshot.cards)
    itemsById.value = { ...snapshot.itemsById }
    trayItems.value = tray
    rememberItems(tray)
  }

  async function refreshTray(): Promise<void> {
    if (!dataSource || currentDay.value === '') return
    const tray = await dataSource.listTray(currentDay.value)
    trayItems.value = tray
    rememberItems(tray)
  }

  /** 页面加载：取今日日期 → 并行取板快照与框列表。 */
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
      lastError.value = errorMessage(error)
    } finally {
      loading.value = false
      ready.value = true
    }
  }

  /** 昨日/今日/明日的三角切换；边界上不变化。 */
  async function switchDay(delta: -1 | 1): Promise<void> {
    if (!dataSource || today.value === '' || currentDay.value === '') return
    const next = stepDay(currentDay.value, today.value, delta)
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
      lastError.value = errorMessage(error)
      currentDay.value = previous
      try {
        await loadDay(previous)
      } catch (reloadError) {
        lastError.value = errorMessage(reloadError)
      }
    } finally {
      loading.value = false
    }
  }

  async function createPlainNote(bodyMd: string): Promise<boolean> {
    if (!dataSource) return false
    if (bodyMd.trim() === '') {
      lastError.value = '正文不能为空，填写内容后才能创建便签'
      return false
    }
    saving.value = true
    lastError.value = null
    try {
      const item = await dataSource.createPlainNote({ bodyMd })
      rememberItems([item])
      await refreshTray()
      return true
    } catch (error) {
      lastError.value = errorMessage(error)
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
        trayOpen.value = true
      }
      rememberItems([item])
      await refreshTray()
      return true
    } catch (error) {
      lastError.value = errorMessage(error)
      return false
    } finally {
      saving.value = false
    }
  }

  /** 板内拖动松手提交；失败时卡片保留原坐标（store 在拖动中没有改坐标）。 */
  async function moveCard(card: BoardCardDto, position: RelativePosition): Promise<boolean> {
    if (!dataSource) return false
    saving.value = true
    lastError.value = null
    try {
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
      lastError.value = errorMessage(error)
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
      await dataSource.remove({ day, itemId: card.itemId })
      if (currentDay.value === day) {
        cards.value = cards.value.filter((existing) => existing.id !== card.id)
      }
      await refreshTray()
      return true
    } catch (error) {
      lastError.value = errorMessage(error)
      return false
    } finally {
      saving.value = false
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
    trayList,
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
    itemFor,
    init,
    switchDay,
    createPlainNote,
    placeCard,
    moveCard,
    recycleCard,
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
