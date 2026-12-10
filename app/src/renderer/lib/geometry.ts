/**
 * 白板坐标换算与夹紧（纯函数，无 DOM 依赖）。
 *
 * 约定（见 `src/shared/api.ts`）：卡片坐标 `x, y` 与宽高 `w, h` 都是相对白板画布的
 * `[0, 1]` 比例；`x, y` 指卡片左上角。卡片必须完整落在板内，即
 * `0 <= x <= 1 - w`、`0 <= y <= 1 - h`（w 或 h 超过 1 时贴 0）。
 */

export interface BoardSize {
  width: number
  height: number
}

export interface RectLike {
  left: number
  top: number
  width: number
  height: number
}

export interface Point {
  x: number
  y: number
}

export interface RelativePosition {
  x: number
  y: number
}

export interface RelativeSize {
  w: number
  h: number
}

export interface PixelSize {
  width: number
  height: number
}

/** 新建普通便签的默认纸面像素尺寸（视觉稿未给定值，P2 自定，见汇报 Q3）。 */
export const DEFAULT_CARD_WIDTH_PX = 240
export const DEFAULT_CARD_HEIGHT_PX = 168

function positive(value: number, fallback = 0): number {
  return Number.isFinite(value) && value > 0 ? value : fallback
}

/** 相对坐标 → 板内像素偏移（左上角）。 */
export function toPixels(position: RelativePosition, board: BoardSize): Point {
  return {
    x: position.x * positive(board.width),
    y: position.y * positive(board.height),
  }
}

/** 板内像素偏移（左上角）→ 相对坐标；不会夹紧，夹紧见 `clampRelativePosition`。 */
export function toRelative(pixels: Point, board: BoardSize): RelativePosition {
  return {
    x: pixels.x / positive(board.width, 1),
    y: pixels.y / positive(board.height, 1),
  }
}

/** 把相对尺寸换算成像素尺寸。 */
export function pixelSizeFromRelative(size: RelativeSize, board: BoardSize): PixelSize {
  return {
    width: size.w * positive(board.width),
    height: size.h * positive(board.height),
  }
}

/** 把像素尺寸换算成相对尺寸（默认新建卡片、放置落点使用）。 */
export function relativeSizeFromPixels(size: PixelSize, board: BoardSize): RelativeSize {
  return {
    w: positive(size.width) / positive(board.width, 1),
    h: positive(size.height) / positive(board.height, 1),
  }
}

/** 夹紧单个坐标到 [0, 1]。 */
export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0
  if (value < 0) return 0
  if (value > 1) return 1
  return value
}

/**
 * 夹紧卡片左上角，使它整张留在板内。
 * `size` 为相对宽高；w/h 大于 1（超板）时该轴贴 0，超出部分裁在板外。
 */
export function clampRelativePosition(position: RelativePosition, size: RelativeSize): RelativePosition {
  const maxX = Math.max(0, 1 - size.w)
  const maxY = Math.max(0, 1 - size.h)
  return {
    x: Math.min(Math.max(Number.isFinite(position.x) ? position.x : 0, 0), maxX),
    y: Math.min(Math.max(Number.isFinite(position.y) ? position.y : 0, 0), maxY),
  }
}

/**
 * 指针位置 + 抓取偏移 + 卡片像素尺寸 → 夹紧后的相对落点。
 *
 * `grab` 是指针相对卡片左上角的偏移（从框拖出时通常取卡片中心）。
 * 板尺寸非法时返回 null，调用方应视为「未落在板上」。
 */
export function dropRelativePosition(
  pointer: Point,
  grab: Point,
  sizePx: PixelSize,
  board: RectLike,
): RelativePosition | null {
  if (!(positive(board.width) > 0) || !(positive(board.height) > 0)) return null
  const left = pointer.x - grab.x - board.left
  const top = pointer.y - grab.y - board.top
  const relativeSize = relativeSizeFromPixels(sizePx, board)
  return clampRelativePosition(toRelative({ x: left, y: top }, board), relativeSize)
}

/** 点是否落在矩形内（用于判断落点是否在板面/便签框图标上）。 */
export function rectContains(rect: RectLike, point: Point): boolean {
  return (
    point.x >= rect.left &&
    point.x <= rect.left + rect.width &&
    point.y >= rect.top &&
    point.y <= rect.top + rect.height
  )
}
