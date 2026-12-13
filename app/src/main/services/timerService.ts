import type { Day, TimerDurationsInput, TimerPhase, TimerRunState, TimerSnapshotDto, TimerTogglesInput } from '../../shared/api'
import { throwAppError } from '../../shared/validation'

/**
 * 番茄钟计时服务（阶段 5，主进程唯一真源）。
 *
 * **五条铁律**（见 shared/api TimerSnapshotDto 注释）：
 * 1. 只有专注实际运行时长进入 `todayFocusMs`；暂停/待开始/短休息都不计；
 * 2. 阶段切换后等待手动开始（自然结束或 stop 都回 idle）；
 * 3. `setDurations` 只影响下一次开始；运行中/暂停中的 `durationMs` 是开始那一刻冻结的值；
 * 4. 跨午夜按实际本地日期拆分（用注入的 `TimerLocalDay`，不用 UTC），跨日归零；
 * 5. 睡眠/退出不补算：suspend/settle 结算到此刻并停表；重开回 `focus/idle`。
 *
 * 计时**只用注入的单调时钟**（生产为 `performance.now()`），绝不用墙钟差值；
 * 墙上日期只用于判断「哪一天」与定位本地午夜对应的单调时刻。
 *
 * 检查点写**绝对毫秒**：当日累计 = 已落库 + 本阶段已运行；重复写同一检查点幂等。
 */

const MS_PER_MINUTE = 60_000
const FOCUS_MIN_MIN = 1
const FOCUS_MIN_MAX = 180
const REST_MIN_MIN = 1
const REST_MIN_MAX = 60

/** 单调时钟（生产用 performance.now；测试注入可控实现）。 */
export interface MonotonicClock {
  nowMs(): number
}

/** 本地日期与午夜单调时刻（跨午夜拆分用；日期判定口径与 shared/date 一致）。 */
export interface TimerLocalDay {
  today(): Day
  /** 本地某日 00:00 对应的**单调时钟毫秒**（用于把跨午夜的那段精确拆到两天）。 */
  startOfDayMonotonicMs(day: Day): number
}

export interface TimerSettings {
  focusMin: number
  restMin: number
  soundEnabled: boolean
  animationEnabled: boolean
}

/** 持久化回调（真实实现走 SQLite；测试用内存替身）。 */
export interface TimerPersistence {
  loadSettings(): TimerSettings
  saveSettings(settings: TimerSettings): void
  loadDayFocusMs(day: Day): number
  /** 写某日**绝对**累计毫秒（覆盖式，重复写同一检查点不累加）。 */
  saveDayFocusMs(day: Day, focusMs: number): void
}

export type TimerChangeReason = 'command' | 'tick'
export type TimerChangeListener = (snapshot: TimerSnapshotDto, reason: TimerChangeReason) => void

export interface TimerServiceDeps {
  readonly monotonic: MonotonicClock
  readonly localDay: TimerLocalDay
  readonly persistence: TimerPersistence
  /** 状态变化/节流 tick 的推送回调（host 层负责 throttle）。 */
  readonly onChanged?: TimerChangeListener
}

/** 计时服务接口（IPC handler 与宿主接线共用）。 */
export interface TimerService {
  get(): TimerSnapshotDto
  start(): TimerSnapshotDto
  pause(): TimerSnapshotDto
  resume(): TimerSnapshotDto
  stop(): TimerSnapshotDto
  skip(): TimerSnapshotDto
  setDurations(input: TimerDurationsInput): TimerSnapshotDto
  setToggles(input: TimerTogglesInput): TimerSnapshotDto
  /** 定时推进（宿主每 250ms–1s 调用）；tick 时做结算、跨午夜拆分与检查点。 */
  tick(): TimerSnapshotDto
  /** 系统挂起：结算到此刻并停表（回专注待开始）。 */
  suspend(): TimerSnapshotDto
  /** 系统恢复：回到专注待开始，不补算睡眠时长。 */
  resumeFromSuspend(): TimerSnapshotDto
  /** 应用退出：停表 + 结算 + 落库（before-quit / session-end 共用）。 */
  settleAndStop(): TimerSnapshotDto
}

/** 时长设置校验（1–180 / 1–60，整数）。 */
export function validateTimerDurations(input: TimerDurationsInput): TimerDurationsInput {
  const focusMin = input?.focusMin
  const restMin = input?.restMin
  if (
    typeof focusMin !== 'number' ||
    !Number.isInteger(focusMin) ||
    focusMin < FOCUS_MIN_MIN ||
    focusMin > FOCUS_MIN_MAX
  ) {
    throwAppError('INVALID_INPUT', `专注时长必须是 ${FOCUS_MIN_MIN}–${FOCUS_MIN_MAX} 分钟的整数`, false)
  }
  if (
    typeof restMin !== 'number' ||
    !Number.isInteger(restMin) ||
    restMin < REST_MIN_MIN ||
    restMin > REST_MIN_MAX
  ) {
    throwAppError('INVALID_INPUT', `休息时长必须是 ${REST_MIN_MIN}–${REST_MIN_MAX} 分钟的整数`, false)
  }
  return { focusMin, restMin }
}

function validateTimerToggles(input: TimerTogglesInput): TimerTogglesInput {
  const result: TimerTogglesInput = {}
  if (input?.soundEnabled !== undefined) {
    if (typeof input.soundEnabled !== 'boolean') {
      throwAppError('INVALID_INPUT', '声音开关必须是布尔值', false)
    }
    result.soundEnabled = input.soundEnabled
  }
  if (input?.animationEnabled !== undefined) {
    if (typeof input.animationEnabled !== 'boolean') {
      throwAppError('INVALID_INPUT', '动画开关必须是布尔值', false)
    }
    result.animationEnabled = input.animationEnabled
  }
  return result
}

function durationOf(phase: TimerPhase, settings: TimerSettings): number {
  return (phase === 'focus' ? settings.focusMin : settings.restMin) * MS_PER_MINUTE
}

export function createTimerService({
  monotonic,
  localDay,
  persistence,
  onChanged,
}: TimerServiceDeps): TimerService {
  let settings: TimerSettings = persistence.loadSettings()
  let phase: TimerPhase = 'focus'
  let state: TimerRunState = 'idle'
  let durationMs = durationOf(phase, settings)
  /** 当前阶段累计**实际运行**毫秒（暂停段不计；自然结束时封顶为 durationMs）。 */
  let phaseRunMs = 0
  /** 已落库的每日绝对累计（懒加载；只作为检查点基准）。 */
  const persistedFocusByDay = new Map<Day, number>()
  /** 本阶段专注运行中尚未落库的按日累计（flush 后清空）。 */
  const unflushedFocusByDay = new Map<Day, number>()
  /** 运行中：上次结算到的单调时刻与那一天（用于跨午夜拆分）。 */
  let accruedUntilMono = 0
  let accruedUntilDay: Day = localDay.today()

  function persistedFor(day: Day): number {
    const cached = persistedFocusByDay.get(day)
    if (cached !== undefined) return cached
    const loaded = persistence.loadDayFocusMs(day)
    persistedFocusByDay.set(day, loaded)
    return loaded
  }

  function todayFocusMs(): number {
    const day = localDay.today()
    return persistedFor(day) + (unflushedFocusByDay.get(day) ?? 0)
  }

  function addRun(day: Day, deltaMs: number): void {
    if (deltaMs <= 0) return
    phaseRunMs += deltaMs
    if (phase === 'focus') {
      unflushedFocusByDay.set(day, (unflushedFocusByDay.get(day) ?? 0) + deltaMs)
    }
  }

  /**
   * 把从上次结算点到 nowMono 的实际运行时长记到「实际发生的本地日期」上。
   * 若跨过午夜：用注入的 `startOfDayMonotonicMs(today)` 精确定位午夜，拆到前一天与新一天。
   */
  function accrue(nowMono: number): void {
    if (state !== 'running') return
    const rawDelta = nowMono - accruedUntilMono
    if (rawDelta <= 0) {
      accruedUntilMono = Math.max(accruedUntilMono, nowMono)
      return
    }
    // 自然结束封顶：实际运行不超过本阶段冻结时长（多余的 tick 间隔不计）。
    const capacity = Math.max(0, durationMs - phaseRunMs)
    const delta = Math.min(rawDelta, capacity)
    if (delta <= 0) {
      accruedUntilMono = nowMono
      return
    }

    const today = localDay.today()
    if (today === accruedUntilDay) {
      addRun(today, delta)
    } else {
      const midnightMono = localDay.startOfDayMonotonicMs(today)
      const split = Math.min(Math.max(midnightMono, accruedUntilMono), accruedUntilMono + delta)
      const before = Math.max(0, split - accruedUntilMono)
      const after = Math.max(0, accruedUntilMono + delta - split)
      if (before > 0) addRun(accruedUntilDay, before)
      if (after > 0) addRun(today, after)
    }
    accruedUntilMono = nowMono
    accruedUntilDay = today
  }

  /** 落检查点：把未落库的专注累计以「已落库 + 本阶段已运行」的绝对值写入；重复调用幂等。 */
  function flushFocusCheckpoint(): void {
    if (unflushedFocusByDay.size === 0) return
    for (const [day, runMs] of unflushedFocusByDay) {
      // performance.now() 可能是小数毫秒；落库统一取整，避免累加出小数。
      const nextAbsolute = Math.round(persistedFor(day) + runMs)
      persistence.saveDayFocusMs(day, nextAbsolute)
      persistedFocusByDay.set(day, nextAbsolute)
    }
    unflushedFocusByDay.clear()
  }

  function snapshot(): TimerSnapshotDto {
    const remainingMs =
      state === 'idle'
        ? durationMs
        : Math.max(0, Math.round(durationMs - phaseRunMs))
    return {
      phase,
      state,
      durationMs,
      remainingMs,
      focusMin: settings.focusMin,
      restMin: settings.restMin,
      soundEnabled: settings.soundEnabled,
      animationEnabled: settings.animationEnabled,
      todayFocusMs: Math.round(todayFocusMs()),
      serverNowMs: monotonic.nowMs(),
    }
  }

  function emit(reason: TimerChangeReason): TimerSnapshotDto {
    const current = snapshot()
    onChanged?.(current, reason)
    return current
  }

  /** 进入某阶段的「待开始」：冻结时长取当前设置值，清空本阶段运行量。 */
  function resetToIdle(nextPhase: TimerPhase): void {
    phase = nextPhase
    state = 'idle'
    phaseRunMs = 0
    durationMs = durationOf(phase, settings)
    accruedUntilMono = monotonic.nowMs()
    accruedUntilDay = localDay.today()
  }

  /** 运行到自然结束（专注 → 短休息 idle；短休息 → 专注 idle）；不自动开始。 */
  function finishPhase(): void {
    if (phase === 'focus') {
      flushFocusCheckpoint()
      resetToIdle('shortBreak')
    } else {
      resetToIdle('focus')
    }
  }

  /**
   * 命令前先把运行量结算到 now，并处理「刚好自然结束」。
   * @returns 是否发生了自然结束
   */
  function refreshBeforeCommand(): boolean {
    if (state !== 'running') return false
    accrue(monotonic.nowMs())
    if (phaseRunMs >= durationMs) {
      finishPhase()
      return true
    }
    return false
  }

  function tick(): TimerSnapshotDto {
    if (state === 'running') {
      accrue(monotonic.nowMs())
      if (phaseRunMs >= durationMs) {
        finishPhase()
        flushFocusCheckpoint()
        return emit('tick')
      }
      // 运行中每个 tick 落一次检查点（绝对毫秒，幂等）。
      flushFocusCheckpoint()
      return emit('tick')
    }
    return snapshot()
  }

  return {
    get() {
      // 读快照前先结算到此刻，剩余量/今日累计才是最新（不额外推送）。
      refreshBeforeCommand()
      return snapshot()
    },

    start() {
      refreshBeforeCommand()
      if (state !== 'idle') {
        throwAppError('INVALID_INPUT', '当前阶段已经开始，不能重复开始', false)
      }
      // 开始那一刻冻结时长（铁律 3）。
      durationMs = durationOf(phase, settings)
      phaseRunMs = 0
      state = 'running'
      accruedUntilMono = monotonic.nowMs()
      accruedUntilDay = localDay.today()
      return emit('command')
    },

    pause() {
      refreshBeforeCommand()
      if (state !== 'running') {
        throwAppError('INVALID_INPUT', '只有运行中的计时可以暂停', false)
      }
      accrue(monotonic.nowMs())
      state = 'paused'
      flushFocusCheckpoint()
      return emit('command')
    },

    resume() {
      if (state !== 'paused') {
        throwAppError('INVALID_INPUT', '只有已暂停的计时可以继续', false)
      }
      state = 'running'
      accruedUntilMono = monotonic.nowMs()
      accruedUntilDay = localDay.today()
      return emit('command')
    },

    stop() {
      refreshBeforeCommand()
      if (phase !== 'focus' || (state !== 'running' && state !== 'paused')) {
        throwAppError('INVALID_INPUT', '只有专注阶段运行中/暂停时才能提前结束', false)
      }
      if (state === 'running') accrue(monotonic.nowMs())
      // stop 只计实际运行（暂停段从未计入 phaseRunMs），落检查点后回「专注待开始」。
      flushFocusCheckpoint()
      resetToIdle('focus')
      return emit('command')
    },

    skip() {
      if (phase !== 'shortBreak') {
        throwAppError('INVALID_INPUT', '只有短休息阶段可以跳过；专注阶段请用结束', false)
      }
      if (state === 'running') accrue(monotonic.nowMs())
      resetToIdle('focus')
      return emit('command')
    },

    setDurations(input) {
      refreshBeforeCommand()
      const next = validateTimerDurations(input)
      settings = { ...settings, ...next }
      persistence.saveSettings(settings)
      // 铁律 3：只影响下一次开始；idle 时显示值同步为新的本阶段时长。
      if (state === 'idle') {
        durationMs = durationOf(phase, settings)
      }
      return emit('command')
    },

    setToggles(input) {
      refreshBeforeCommand()
      const toggles = validateTimerToggles(input)
      settings = { ...settings, ...toggles }
      persistence.saveSettings(settings)
      return emit('command')
    },

    tick,

    suspend() {
      // 睡眠不累计：结算到挂起这一刻，然后回「专注待开始」。
      if (state === 'running') accrue(monotonic.nowMs())
      flushFocusCheckpoint()
      resetToIdle('focus')
      return emit('command')
    },

    resumeFromSuspend() {
      // 恢复后回专注待开始，不补算睡眠期间（也未开始，故无累计）。
      resetToIdle('focus')
      return emit('command')
    },

    settleAndStop() {
      // before-quit / session-end 与 suspend 同一结算函数。
      if (state === 'running') accrue(monotonic.nowMs())
      flushFocusCheckpoint()
      resetToIdle('focus')
      return emit('command')
    },
  }
}
