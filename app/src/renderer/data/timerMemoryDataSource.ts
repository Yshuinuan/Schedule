/**
 * 浏览器预览/单测兜底：内存番茄钟。
 * 不跑真实 tick（计时真源在主进程），只保证界面可挂载、命令有快照可显示。
 */
import type { TimerListener, TimerSnapshotDto } from '../../shared/api'
import type { TimerDataSource } from './TimerDataSource'

export function createMemoryTimerDataSource(): TimerDataSource {
  let snapshot: TimerSnapshotDto = {
    phase: 'focus',
    state: 'idle',
    durationMs: 25 * 60 * 1000,
    remainingMs: 25 * 60 * 1000,
    focusMin: 25,
    restMin: 5,
    soundEnabled: true,
    animationEnabled: true,
    todayFocusMs: 0,
    serverNowMs: performance.now(),
  }
  const listeners = new Set<TimerListener>()

  function emit(next: TimerSnapshotDto): TimerSnapshotDto {
    snapshot = { ...next, serverNowMs: performance.now() }
    for (const listener of listeners) listener(snapshot)
    return snapshot
  }

  function durationOf(phase: TimerSnapshotDto['phase']): number {
    return (phase === 'focus' ? snapshot.focusMin : snapshot.restMin) * 60 * 1000
  }

  function resetTo(phase: TimerSnapshotDto['phase']): TimerSnapshotDto {
    const duration = durationOf(phase)
    return {
      ...snapshot,
      phase,
      state: 'idle',
      durationMs: duration,
      remainingMs: duration,
    }
  }

  return {
    async get() {
      return snapshot
    },
    async start() {
      const duration = durationOf(snapshot.phase)
      return emit({
        ...snapshot,
        state: 'running',
        durationMs: duration,
        remainingMs: snapshot.state === 'paused' ? snapshot.remainingMs : duration,
      })
    },
    async pause() {
      return emit({ ...snapshot, state: 'paused' })
    },
    async resume() {
      return emit({ ...snapshot, state: 'running' })
    },
    async stop() {
      return emit(resetTo('focus'))
    },
    async skip() {
      return emit(resetTo('focus'))
    },
    async setDurations(input) {
      return emit({ ...snapshot, focusMin: input.focusMin, restMin: input.restMin })
    },
    async setToggles(input) {
      return emit({
        ...snapshot,
        ...(input.soundEnabled === undefined ? {} : { soundEnabled: input.soundEnabled }),
        ...(input.animationEnabled === undefined
          ? {}
          : { animationEnabled: input.animationEnabled }),
      })
    },
    onChange(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
