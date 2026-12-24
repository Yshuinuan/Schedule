/**
 * 白板拖放（Pointer Events）。
 *
 * 三条路径：
 * 1. 框 → 板：拖动时框自动收起（store.showTray 为 false）；松手落在板内才调用
 *    `place`，成功后方自动重新展开；Esc 或落点在板外 = 取消，不调用数据源。
 * 2. 板内拖动：拖动只更新 `store.dragState`（跟随指针的临时变换），松手时按最终
 *    落点调用一次 `move`；取消则卡片仍在原坐标。
 * 3. 板 → 左下便签框图标：松手时调用 `remove`，事项回到框末位。
 *
 * 测试（tests/renderer）通过 `options.geometry` 注入固定矩形，避免依赖 jsdom 布局。
 */
import { getCurrentScope, onScopeDispose, reactive } from 'vue'

import type { BoardCardDto, ItemDto } from '../../shared/api'
import {
  DEFAULT_CARD_HEIGHT_PX,
  DEFAULT_CARD_WIDTH_PX,
  dropRelativePosition,
  rectContains,
  relativeSizeFromPixels,
  type PixelSize,
  type Point,
  type RectLike,
  type RelativePosition,
} from '../lib/geometry'
import { useBoardStore } from '../stores/board'

/** 拖拽判定所需的屏幕矩形。 */
export interface DragGeometry {
  boardRect(): RectLike | null
  trayTargetRect(): RectLike | null
  /** 整个工具组区域；落在工具组（非便签框图标）上视为取消。 */
  dockRect(): RectLike | null
}

export interface UseCardDragOptions {
  geometry?: DragGeometry
}

export interface CardDrag {
  readonly returning: ReadonlySet<string>
  /** 从便签框条目开始拖出。 */
  startTrayDrag(item: ItemDto, event: PointerEvent): void
  /** 从板内卡片开始拖动。 */
  startCardDrag(card: BoardCardDto, event: PointerEvent): void
  /** Esc / pointercancel 等取消入口（不提交）。 */
  cancelDrag(): void
}

function defaultGeometry(): DragGeometry {
  return {
    boardRect: () => {
      const element = document.querySelector<HTMLElement>('[data-board-canvas]')
      return element ? element.getBoundingClientRect() : null
    },
    trayTargetRect: () => {
      const element = document.querySelector<HTMLElement>('[data-tray-drop-target]')
      return element ? element.getBoundingClientRect() : null
    },
    dockRect: () => {
      const element = document.querySelector<HTMLElement>('[data-board-dock]')
      return element ? element.getBoundingClientRect() : null
    },
  }
}

function pointerPoint(event: PointerEvent): Point {
  return { x: event.clientX, y: event.clientY }
}

export function useCardDrag(options: UseCardDragOptions = {}): CardDrag {
  const store = useBoardStore()
  const geometry = options.geometry ?? defaultGeometry()
  // 松手后先隐藏原卡，避免等待写入时闪回白板。写入失败则原位恢复。
  const returning = reactive(new Set<string>())

  let active = false
  let dragItem: ItemDto | null = null
  let dragCard: BoardCardDto | null = null
  let startPointer: Point | null = null
  let cleanup: (() => void) | null = null

  /** 位移阈值：小于它的按下-抬起视为单击，不产生写操作（避免误点把框内便签放到板角）。 */
  const MOVE_THRESHOLD_PX = 4

  function hasMoved(pointer: Point): boolean {
    if (!startPointer) return false
    return Math.hypot(pointer.x - startPointer.x, pointer.y - startPointer.y) > MOVE_THRESHOLD_PX
  }

  function resolveDrop(
    pointer: Point,
    grab: Point,
    sizePx: PixelSize,
  ): { drop: RelativePosition | null; overTray: boolean; overDock: boolean } {
    const boardRect = geometry.boardRect()
    const drop =
      boardRect && boardRect.width > 0 && boardRect.height > 0 && rectContains(boardRect, pointer)
        ? dropRelativePosition(pointer, grab, sizePx, boardRect)
        : null
    const trayRect = geometry.trayTargetRect()
    const overTray = trayRect ? rectContains(trayRect, pointer) : false
    const dockRect = geometry.dockRect()
    const overDock = dockRect ? rectContains(dockRect, pointer) : false
    return { drop, overTray, overDock }
  }

  function onPointerMove(event: PointerEvent): void {
    const state = store.dragState
    if (!state) return
    const pointer = pointerPoint(event)
    const { drop, overTray, overDock } = resolveDrop(pointer, state.grab, state.sizePx)
    store.updateDrag({ pointer, drop, overTray, overDock })
  }

  function detach(): void {
    cleanup?.()
    cleanup = null
    active = false
  }

  function onPointerUp(event: PointerEvent): void {
    const state = store.dragState
    if (!state) {
      detach()
      return
    }
    const pointer = pointerPoint(event)
    const { drop, overTray, overDock } = resolveDrop(pointer, state.grab, state.sizePx)
    const moved = hasMoved(pointer)
    const card = dragCard
    const item = dragItem
    detach()
    store.endDrag()
    dragItem = null
    dragCard = null
    startPointer = null

    // 0. 单击（未达到位移阈值）不写数据；落在工具组上但不是便签框图标也视为取消。
    if (!moved) return
    if (overDock && !overTray) return
    // 1. 拖到左下便签框图标：收纳（只有板上的卡片可以收纳；框内拖回图标 = 取消）。
    if (overTray) {
      if (state.kind === 'board' && card) {
        returning.add(card.id)
        void store.recycleCard(card).finally(() => returning.delete(card.id))
      }
      return
    }
    // 2. 从框拖出：落在板内即放置，成功后方自动重新展开。
    if (state.kind === 'tray' && drop && item) {
      const boardRect = geometry.boardRect()
      if (!boardRect) return
      const size = relativeSizeFromPixels(state.sizePx, boardRect)
      if (size.w > 0 && size.h > 0) void store.placeCard(item, drop, size)
      return
    }
    // 3. 板内移动：松手一次性提交最终坐标。
    if (state.kind === 'board' && drop && card) {
      void store.moveCard(card, drop)
      return
    }
    // 其余情况（板外、控件外）视为取消：不调用数据源，框/卡片保持原状。
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (event.key !== 'Escape') return
    event.preventDefault()
    cancelDrag()
  }

  function onPointerCancel(): void {
    cancelDrag()
  }

  function attach(): void {
    if (active) return
    active = true
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onPointerUp)
    window.addEventListener('pointercancel', onPointerCancel)
    window.addEventListener('keydown', onKeyDown)
    cleanup = () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', onPointerCancel)
      window.removeEventListener('keydown', onKeyDown)
    }
  }

  function cancelDrag(): void {
    if (!active) return
    detach()
    dragItem = null
    dragCard = null
    startPointer = null
    store.endDrag()
  }

  function startTrayDrag(item: ItemDto, event: PointerEvent): void {
    if (active || event.button !== 0) return
    const boardRect = geometry.boardRect()
    if (!boardRect) return
    event.preventDefault()
    const sizePx: PixelSize = {
      width: DEFAULT_CARD_WIDTH_PX,
      height: DEFAULT_CARD_HEIGHT_PX,
    }
    const grab: Point = { x: sizePx.width / 2, y: sizePx.height / 2 }
    const pointer = pointerPoint(event)
    const { drop, overTray, overDock } = resolveDrop(pointer, grab, sizePx)
    dragItem = item
    dragCard = null
    startPointer = pointer
    store.beginDrag({
      kind: 'tray',
      item,
      card: null,
      sizePx,
      pointer,
      grab,
      drop,
      overTray,
      overDock,
    })
    attach()
  }

  function startCardDrag(card: BoardCardDto, event: PointerEvent): void {
    if (active || event.button !== 0) return
    const boardRect = geometry.boardRect()
    if (!boardRect) return
    event.preventDefault()
    const sizePx: PixelSize = {
      width: card.w * boardRect.width,
      height: card.h * boardRect.height,
    }
    let left = boardRect.left + card.x * boardRect.width
    let top = boardRect.top + card.y * boardRect.height
    const target = event.currentTarget
    if (target instanceof HTMLElement) {
      const rect = target.getBoundingClientRect()
      if (rect.width > 0 && rect.height > 0) {
        left = rect.left
        top = rect.top
      }
    }
    const pointer = pointerPoint(event)
    const grab: Point = { x: pointer.x - left, y: pointer.y - top }
    const { drop, overTray, overDock } = resolveDrop(pointer, grab, sizePx)
    // 文档卡没有事项，但有 docId；拖动/移动走同一 board.move 命令。
    dragItem = card.itemId === null ? null : store.itemFor(card.itemId)
    dragCard = card
    startPointer = pointer
    store.beginDrag({
      kind: 'board',
      item: dragItem,
      card,
      sizePx,
      pointer,
      grab,
      drop,
      overTray,
      overDock,
    })
    attach()
  }

  if (getCurrentScope()) {
    onScopeDispose(() => {
      cancelDrag()
    })
  }

  return { startTrayDrag, startCardDrag, cancelDrag, returning }
}
