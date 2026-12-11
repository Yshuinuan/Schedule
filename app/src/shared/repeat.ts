import type { RepeatRuleDto } from './api'

/**
 * 重复规则标签（`SeriesDto.ruleLabel` 与 `BoardItemDto.repeatLabel` 的唯一来源）。
 *
 * 放在 shared 的理由：p1f 在数据层算实例标签、p2g 在新建面板预览，两边都用同一份纯函数，
 * 避免「预览显示的标签」和「板上实际标签」不一致。
 */

/** 星期短名：下标即 `weekdays` 的取值，**0 = 周日**、1 = 周一 … 6 = 周六。 */
const WEEKDAY_LABELS = ['日', '一', '二', '三', '四', '五', '六'] as const

/**
 * 标签显示顺序（D-018）：**周一 → 周日**，与新建面板的星期按钮顺序一致。
 * 注意：这只影响渲染文案；`weekdays` 的**存储与校验仍是数值升序**（0=周日在前），不要改。
 */
const DISPLAY_WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0] as const

/** 规则形状是否可解释（校验口径的最后一道兜底；非法规则统一显示「自定义」）。 */
function isFormattable(rule: RepeatRuleDto): boolean {
  if (!Number.isInteger(rule.intervalN) || rule.intervalN < 1) return false
  if (rule.untilDay !== null && rule.untilDay < rule.startDay) return false
  if (rule.frequency === 'daily') return rule.weekdays.length === 0
  if (rule.weekdays.length === 0) return false
  const unique = new Set(rule.weekdays)
  if (unique.size !== rule.weekdays.length) return false
  let previous = -1
  for (const weekday of rule.weekdays) {
    if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) return false
    if (weekday <= previous) return false // 必须严格升序（同时覆盖去重）
    previous = weekday
  }
  return true
}

/** 按显示顺序（周一→周日）重排 weekdays；不改变入参、不改变存储。 */
function weekdaysInDisplayOrder(rule: RepeatRuleDto): number[] {
  return DISPLAY_WEEKDAY_ORDER.filter((weekday) => rule.weekdays.includes(weekday))
}

/**
 * 规则标签：
 * - daily：`intervalN === 1` → 「每日」；否则 → 「每 N 天」；
 * - weekly：`intervalN === 1` → 「每周一、三」；`intervalN > 1` → 「每 2 周的周一、周三」；
 *   星期按**周一→周日**显示（D-018）：`weekdays: [0, 6]` → 「每周六、日」，不是「每周日、六」；
 * - 无法解释的规则（越界 / weekdays 为空或乱序 / untilDay < startDay）→ 「自定义」。
 */
export function formatRepeatRule(rule: RepeatRuleDto): string {
  if (!isFormattable(rule)) return '自定义'
  if (rule.frequency === 'daily') {
    return rule.intervalN === 1 ? '每日' : `每 ${rule.intervalN} 天`
  }
  const shortNames = weekdaysInDisplayOrder(rule).map((weekday) => WEEKDAY_LABELS[weekday])
  if (rule.intervalN === 1) return `每周${shortNames.join('、')}`
  return `每 ${rule.intervalN} 周的${shortNames.map((name) => `周${name}`).join('、')}`
}
