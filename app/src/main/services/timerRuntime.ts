import type { TimerSnapshotDto } from '../../shared/api'
import type { TimerService } from './timerService'

/**
 * 计时宿主运行时（不依赖 Electron，便于注入测试）：
 * - `start()` 起 500ms tick 定时器（结算 + 跨午夜拆分 + 检查点 + 节流推送由 service.onChanged 负责）；
 * - `suspend()` / `resume()` 对应系统挂起/恢复（睡眠不补算）；
 * - `settleAndStop()` 供 before-quit / session-end 共用；随后清掉定时器。
 */

export interface TimerRuntime {
  start(): void
  stop(): void
  isRunning(): boolean
  tick(): TimerSnapshotDto
  suspend(): TimerSnapshotDto
  resume(): TimerSnapshotDto
  settleAndStop(): TimerSnapshotDto
}

export interface TimerRuntimeDeps {
  readonly service: TimerService
  /** tick 周期（默认 500ms，契约允许 250ms–1s）。 */
  readonly tickIntervalMs?: number
  readonly setIntervalFn?: (handler: () => void, ms: number) => unknown
  readonly clearIntervalFn?: (handle: unknown) => void
}

export function createTimerRuntime({
  service,
  tickIntervalMs = 500,
  setIntervalFn = (handler, ms) => setInterval(handler, ms),
  clearIntervalFn = (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
}: TimerRuntimeDeps): TimerRuntime {
  let timer: unknown = null

  return {
    start() {
      if (timer !== null) return
      timer = setIntervalFn(() => {
        service.tick()
      }, tickIntervalMs)
    },

    stop() {
      if (timer === null) return
      clearIntervalFn(timer)
      timer = null
    },

    isRunning() {
      return timer !== null
    },

    tick() {
      return service.tick()
    },

    suspend() {
      return service.suspend()
    },

    resume() {
      return service.resumeFromSuspend()
    },

    settleAndStop() {
      const snapshot = service.settleAndStop()
      return snapshot
    },
  }
}
