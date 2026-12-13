import type { ZoneInput } from '../../shared/api'
import { throwAppError } from '../../shared/validation'

/**
 * 分区几何与入参归一化（D1）：
 * - 名称 trim 后 1–50；颜色支持 `#RGB` / `#RRGGBB` / 简单命名色（字母）；
 * - x/y/w/h 必须有限；w/h>0；夹紧到板内 `x+w<=1`、`y+h<=1`（保留 6 位小数，与卡片同精度）。
 */

export const MAX_ZONE_NAME_LENGTH = 50
const COLOR_HEX_PATTERN = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/
const COLOR_NAMED_PATTERN = /^[a-zA-Z]{1,20}$/

function round6(value: number): number {
  return Math.round(value * 1e6) / 1e6
}

function requireFinite(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throwAppError('INVALID_INPUT', `分区${label}必须是有限数字`, false)
  }
  return value
}

export function normalizeZoneInput(raw: ZoneInput): ZoneInput {
  const name = typeof raw.name === 'string' ? raw.name.trim() : ''
  if (name.length === 0) {
    throwAppError('INVALID_INPUT', '分区名称不能为空', false)
  }
  if (name.length > MAX_ZONE_NAME_LENGTH) {
    throwAppError('INVALID_INPUT', `分区名称不能超过 ${MAX_ZONE_NAME_LENGTH} 个字符`, false)
  }

  const color = typeof raw.color === 'string' ? raw.color.trim() : ''
  if (!COLOR_HEX_PATTERN.test(color) && !COLOR_NAMED_PATTERN.test(color)) {
    throwAppError('INVALID_INPUT', '分区颜色格式不合法（支持 #RGB/#RRGGBB 或命名色）', false)
  }

  const requestedW = requireFinite(raw.w, '宽度')
  const requestedH = requireFinite(raw.h, '高度')
  if (requestedW <= 0 || requestedH <= 0) {
    throwAppError('INVALID_INPUT', '分区宽高必须大于 0', false)
  }
  const x = requireFinite(raw.x, '横坐标')
  const y = requireFinite(raw.y, '纵坐标')

  const w = round6(Math.min(requestedW, 1))
  const h = round6(Math.min(requestedH, 1))
  return {
    name,
    color,
    x: round6(Math.min(Math.max(x, 0), 1 - w)),
    y: round6(Math.min(Math.max(y, 0), 1 - h)),
    w,
    h,
  }
}
