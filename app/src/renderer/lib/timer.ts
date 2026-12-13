/** 计时字幕纯函数：只做显示格式化/插值，不切换状态、不累计。 */
import type { TimerPhase, TimerRunState, TimerSnapshotDto } from '../../shared/api'

export const TIMER_FOCUS_MIN = 1
export const TIMER_FOCUS_MAX = 180
export const TIMER_REST_MIN = 1
export const TIMER_REST_MAX = 60

/** 剩余毫秒 → `mm:ss`（向上取整，归零不为负）。 */
export function formatClock(remainingMs: number): string {
  const totalSeconds = Math.max(0, Math.ceil(remainingMs / 1000))
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

/**
 * 本地插值：运行中按 `snapshot.remainingMs - (now - snapshot.serverNowMs)`；
 * 暂停/待开始不随时间变化。结果夹在 0 以上。
 */
export function remainingMsAt(snapshot: TimerSnapshotDto, nowMs: number): number {
  if (snapshot.state !== 'running') return Math.max(0, snapshot.remainingMs)
  const elapsed = Math.max(0, nowMs - snapshot.serverNowMs)
  return Math.max(0, snapshot.remainingMs - elapsed)
}

/** 今日累计格式：「0 分钟」「18 分钟」「1 小时 5 分钟」「1 小时」。 */
export function formatFocusDuration(ms: number): string {
  const totalMinutes = Math.floor(Math.max(0, ms) / 60_000)
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  if (hours > 0) return minutes > 0 ? `${hours} 小时 ${minutes} 分钟` : `${hours} 小时`
  return `${minutes} 分钟`
}

/** 进度条比例（已过去 / 本阶段冻结时长），0–1。 */
export function progressRatio(snapshot: TimerSnapshotDto, remainingMs: number): number {
  if (!Number.isFinite(snapshot.durationMs) || snapshot.durationMs <= 0) return 0
  const elapsed = snapshot.durationMs - Math.max(0, remainingMs)
  return Math.min(1, Math.max(0, elapsed / snapshot.durationMs))
}

export function timerPhaseLabel(phase: TimerPhase): string {
  return phase === 'focus' ? '专注' : '短休息'
}

/** 状态说明，用于 aria-label / 悬停 title（专注普通态不在画面上加阶段文字）。 */
export function timerStatusLabel(phase: TimerPhase, state: TimerRunState): string {
  if (phase === 'focus') {
    if (state === 'idle') return '专注待开始'
    if (state === 'running') return '专注进行中'
    return '专注已暂停'
  }
  if (state === 'idle') return '短休息待开始'
  if (state === 'running') return '短休息进行中'
  return '短休息已暂停'
}

export type TimerPrimaryAction = 'start' | 'pause' | 'resume'

export function primaryAction(state: TimerRunState): TimerPrimaryAction {
  if (state === 'running') return 'pause'
  if (state === 'paused') return 'resume'
  return 'start'
}

/** 仅专注运行/暂停时可提前结束。 */
export function canEndFocus(phase: TimerPhase, state: TimerRunState): boolean {
  return phase === 'focus' && state !== 'idle'
}

/** 仅短休息可跳过（任意 run state）。 */
export function canSkipBreak(phase: TimerPhase): boolean {
  return phase === 'shortBreak'
}

/** 把输入解析成合法整数分钟；非法/越界返回 null。 */
export function parseDurationInput(
  raw: string,
  min: number,
  max: number,
): number | null {
  const trimmed = raw.trim()
  if (!/^\d+$/.test(trimmed)) return null
  const value = Number(trimmed)
  if (!Number.isInteger(value) || value < min || value > max) return null
  return value
}

export function clampDuration(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, Math.round(value)))
}
