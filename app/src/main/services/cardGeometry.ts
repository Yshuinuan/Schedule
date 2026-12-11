/**
 * 白板卡片几何：相对坐标夹紧（阶段 1 从 boardService 抽出，供重复任务物化器复用）。
 *
 * 坐标是固定逻辑画布的相对值：x, y ∈ [0,1] 表示左上角，w, h > 0 表示相对宽高；
 * 超界值不报错，写入前夹紧（先定位、后按剩余空间收缩宽高），结果保留 6 位小数。
 */

/** 卡片最小相对宽高（约板面 2%）；小于该值按该值处理，避免不可见/零尺寸卡。 */
export const MIN_CARD_W = 0.02
export const MIN_CARD_H = 0.02

/** 相对坐标矩形。 */
export interface CardRect {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(Math.max(value, min), max)
}

function round6(value: number): number {
  return Math.round(value * 1e6) / 1e6
}

/**
 * 坐标夹紧：`x,y ∈ [0,1]`、`w,h > 0`、卡边不出板（x+w ≤ 1、y+h ≤ 1）。
 * 先定位到 `[0, 1-w]`，再确保宽高不超过剩余板面；结果保留 6 位小数。
 */
export function clampCardRect(rect: CardRect): CardRect {
  const w = round6(clamp(rect.w, MIN_CARD_W, 1))
  const h = round6(clamp(rect.h, MIN_CARD_H, 1))
  const x = round6(clamp(rect.x, 0, Math.max(0, 1 - w)))
  const y = round6(clamp(rect.y, 0, Math.max(0, 1 - h)))
  return { x, y, w, h }
}
